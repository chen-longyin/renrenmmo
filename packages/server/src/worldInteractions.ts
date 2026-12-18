import {
  CORE_VEIN_ID, MINING_MS, WORK_STANCE_RANGE, MINES, miningReward, mineWorldKey,
  CAMP_HEAL_FRACTION,
  CHESTS,
  CHEST_OPEN_MS,
  CHEST_EXCLUSIVE_MS,
  CHEST_LOOT_LIFETIME_MS,
  INTERACTION_RANGE,
  PVP_DISCONNECT_MS,
  REGEN_DELAY_MS,
  chestRewards,
  bagTotals,
  takeFromBag,
  payRuneRoll,
  rollRuneCandidates,
  runeRollProblem,
  RUNE_RECIPES,
} from '@mmo/shared';
import type {
  ChestState,
  InteractionState,
  InteractionError,
  WorldObject,
  EnhanceProblem,
  ServerMsg,
} from '@mmo/shared';
import type { Player } from './entity';
import type { LootStack, LootTransfer } from './pvpLoot';

const CORE_WARNING_MS = 60_000;

export interface InteractionHost {
  worldKey: string;
  seed?: number;
  mining?(p: Player, object: WorldObject | null, startedAt?: number): void;
  blocked?(p: Player): boolean;
  objects: readonly WorldObject[];
  reachable(p: Player, object: WorldObject): boolean;
  notice?(text: string): void;
  broadcast(message: ServerMsg): void;
  transfer(p: Player, change: LootTransfer, now: number, done: (id: string, at: number) => void): void;
  drops(stacks: LootStack[], id: string, at: number): void;
  rest(p: Player, object: WorldObject | null): void;
  chestOpened?(p: Player): void;
}
interface Action {
  p: Player;
  object: WorldObject;
  state: InteractionState;
  nextHeal: number;
}
/** 场景物的同步状态机。所有落库工作都经宿主的事务队列完成。 */
export class WorldInteractions {
  readonly sharedMines = new Map<string, ChestState>();
  readonly chests = new Map<string, ChestState>();
  private readonly actions = new Map<number, Action>();
  private readonly objects: Map<string, WorldObject>;
  private warnedCoreGeneration = -1;
  private nextOfferId = 1;
  constructor(
    private readonly host: InteractionHost,
    private readonly random: () => number = Math.random,
    /** 抽符文候选专用，不复用掉落和宝箱的随机序列。 */
    private readonly affixRandom: () => number = Math.random,
    private readonly miningRandom: () => number = Math.random,
  ) {
    for (const object of host.objects) if (object.mine && MINES[object.mine].shared)
      this.sharedMines.set(object.id, this.fresh(object.id));
    this.objects = new Map(host.objects.map((o) => [o.id, o]));
    for (const object of host.objects)
      if (object.kind === 'chest')
        this.chests.set(object.id, { id: object.id, phase: 'ready', generation: 0, until: 0 });
  }
  private fresh(id: string): ChestState { return { id, phase: 'ready', generation: 0, until: 0 }; }
  restoreSharedMines(states: ChestState[], now: number, notify = false): void {
    for (const state of states) {
      if (!this.sharedMines.has(state.id)) continue;
      const current: ChestState = { ...state, phase: state.until > now ? 'cooldown' : 'ready' };
      // 重启恢复已进入最后一分钟的矿脉时，提醒时刻已过，避免再次全服广播。
      if (state.id === CORE_VEIN_ID && current.phase === 'cooldown' && current.until - now < CORE_WARNING_MS)
        this.warnedCoreGeneration = current.generation;
      this.sharedMines.set(state.id, current);
      if (notify) this.host.broadcast({ t: 'mines', states: [{ ...current }] });
    }
  }
  private publishMine(p: Player, state: ChestState): void {
    const message: ServerMsg = { t: 'mines', states: [{ ...state }] };
    if (this.sharedMines.has(state.id)) this.host.broadcast(message);
    else p.conn.send(message);
  }
  private miningProblem(p: Player, now: number): InteractionError | null {
    if (now - p.lastCombatAt < REGEN_DELAY_MS || now - p.lastPvpAt < PVP_DISCONNECT_MS) return 'combat';
    if (p.motion || p.mageCast || p.profession.sequence || p.firearm.reloadUntil !== null ||
        p.queued || p.pathJobSeq !== null || this.host.blocked?.(p)) return 'busy';
    return null;
  }
  private startMining(p: Player, object: WorldObject, now: number): boolean {
    const kind = object.mine!;
    const issue = this.miningProblem(p, now);
    if (issue) return this.error(p, issue);
    if (MINES[kind].steel && p.publishedPickaxe !== 'steel') return this.error(p, 'pickaxe');
    const map = MINES[kind].shared ? this.sharedMines : p.mines;
    const state = map.get(object.id) ?? this.fresh(object.id);
    if (state.phase === 'cooldown' && state.until <= now) state.phase = 'ready';
    if (state.phase !== 'ready') return this.error(p, state.phase === 'cooldown' ? 'depleted' : 'busy');
    // 预留最大奖励所需空间，避免用满包来试探宝石随机结果。
    if (!miningReward(p.bag, kind, true)) return this.error(p, 'bagFull');
    state.phase = 'opening';
    state.until = now + MINING_MS;
    map.set(object.id, state);
    this.publishMine(p, state);
    this.host.mining?.(p, object, now);
    const progress: InteractionState = { objectId: object.id, phase: 'mining', until: state.until };
    this.actions.set(p.id, { p, object, state: progress, nextHeal: 0 });
    p.conn.send({ t: 'interaction', state: { ...progress } });
    return true;
  }
  private mine(action: Action, now: number): void {
    const { p, object, state } = action;
    const kind = object.mine!, config = MINES[kind];
    const node = (MINES[kind].shared ? this.sharedMines : p.mines).get(object.id)!;
    if (this.miningProblem(p, now) || node.phase !== 'opening') return this.cancel(p);
    if (now < state.until) return;
    if (!miningReward(p.bag, kind, true)) {
      this.cancel(p); this.error(p, 'bagFull'); return;
    }
    p.bag = miningReward(p.bag, kind, config.chance > 0 && this.miningRandom() < config.chance)!;
    this.host.mining?.(p, null);
    state.phase = node.phase = 'settling';
    state.until = node.until = 0;
    this.publishMine(p, node);
    p.conn.send({ t: 'interaction', state: { ...state } });
    // 和宝箱共用条件更新和幂等交易，产物直接进背包，避免个人矿产生公开掉落。
    this.host.transfer(p, { kind: 'chest', worldKey: mineWorldKey(this.host.seed ?? 0,
      MINES[kind].shared ? 0 : p.characterId), objectId: node.id, generation: node.generation,
      stacks: [], cooldownMs: config.cooldown }, now, (_id, at) => {
      node.generation++;
      node.phase = 'cooldown';
      node.until = at + config.cooldown;
      this.actions.delete(p.id);
      this.publishMine(p, node);
      p.conn.send({ t: 'interaction', state: null });
    });
  }
  restore(states: readonly ChestState[], now: number): void {
    for (const state of states)
      if (this.chests.has(state.id))
        this.chests.set(state.id, { ...state, phase: state.until > now ? 'cooldown' : 'ready' });
  }
  abort(playerId: number): void {
    this.actions.delete(playerId);
  }
  busy(playerId: number): boolean { return this.actions.has(playerId); }
  refresh(states: readonly ChestState[], now: number): void {
    this.restore(states, now);
    for (const s of states) {
      const current = this.chests.get(s.id);
      if (current) this.publish(current);
    }
  }
  welcome(p: Player): void {
    if (!this.objects.size) return;
    p.conn.send({ t: 'mines', pickaxe: p.publishedPickaxe, states: [...this.sharedMines.values(), ...p.mines.values()].map(s => ({ ...s })) });
    p.conn.send({ t: 'chests', states: [...this.chests.values()].map((s) => ({ ...s })) });
    p.conn.send({ t: 'interaction', state: this.actions.get(p.id)?.state ?? null });
    // 重连回到同一个实体时，把还没选的候选补发给玩家。
    this.sendOffer(p);
  }
  private sendOffer(p: Player): void {
    const offer = p.runeOffer;
    p.conn.send({ t: 'runeOffer', offerId: offer?.id ?? 0, recipe: offer?.recipe ?? '', candidates: offer?.candidates ?? [] });
  }
  private error(p: Player, reason: InteractionError): false {
    p.conn.send({ t: 'interactionError', reason });
    return false;
  }
  private valid(p: Player, object: WorldObject): InteractionError | null {
    if (p.dead || p.disconnectedUntil !== null) return 'dead';
    if (p.lootWrites || p.moving || p.path || p.pendingTarget || p.targetId) return 'busy';
    if (
      Math.hypot(p.x - object.at.x, p.z - object.at.z) > (object.mine ? WORK_STANCE_RANGE : INTERACTION_RANGE) ||
      !this.host.reachable(p, object)
    )
      return 'distance';
    return null;
  }
  start(p: Player, id: string, now: number): boolean {
    const object = this.objects.get(id);
    if (!object || object.kind === 'forge') return this.error(p, 'invalid');
    const problem = this.valid(p, object);
    if (problem) return this.error(p, problem);
    if (this.actions.has(p.id)) return this.error(p, 'busy');
    if (object.kind === 'mine') return this.startMining(p, object, now);
    if (object.kind === 'chest') {
      const chest = this.chests.get(id)!;
      if (chest.phase !== 'ready') return this.error(p, 'busy');
      const key = CHESTS[object.chest!].key;
      if (key && !(bagTotals(p.bag)[key] ?? 0)) return this.error(p, 'key');
      chest.phase = 'opening';
      chest.until = now + CHEST_OPEN_MS;
      this.publish(chest);
    } else if (now - p.lastCombatAt < REGEN_DELAY_MS) return this.error(p, 'combat');
    const state: InteractionState = {
      objectId: id,
      phase: object.kind === 'chest' ? 'opening' : 'resting',
      until: object.kind === 'chest' ? now + CHEST_OPEN_MS : 0,
    };
    this.actions.set(p.id, { p, object, state, nextHeal: now + 1000 });
    if (state.phase === 'resting') this.host.rest(p, object);
    p.conn.send({ t: 'interaction', state: { ...state } });
    return true;
  }
  cancel(p: Player): void {
    const action = this.actions.get(p.id);
    if (!action || action.state.phase === 'settling') return;
    this.actions.delete(p.id);
    if (action.state.phase === 'resting') this.host.rest(p, null);
    if (action.state.phase === 'mining') {
      const node = (MINES[action.object.mine!].shared ? this.sharedMines : p.mines).get(action.object.id)!;
      node.phase = 'ready'; node.until = 0;
      this.host.mining?.(p, null);
      this.publishMine(p, node);
    }
    const chest = this.chests.get(action.object.id);
    if (chest?.phase === 'opening') {
      chest.phase = 'ready';
      chest.until = 0;
      this.publish(chest);
    }
    p.conn.send({ t: 'interaction', state: null });
  }
  /**
   * 刻符文：付一次材料换三个候选符文，距离、阵营与忙碌校验与打造共用。
   * 候选先在内存里定下来，材料落库确认后才发给玩家；重新刻会作废上一轮候选，材料不退。
   */
  rollRunes(p: Player, id: string, recipe: string, now: number): boolean {
    const object = this.objects.get(id);
    if (!object || object.kind !== 'forge') return this.error(p, 'invalid');
    const problem = this.valid(p, object);
    if (problem) return this.error(p, problem);
    if (object.faction !== p.faction) return this.error(p, 'faction');
    if (this.actions.has(p.id)) return this.error(p, 'busy');
    const cost = runeRollProblem(p.bag, p.level, recipe);
    if (cost) {
      p.conn.send({ t: 'runeError', reason: cost });
      return false;
    }
    const paid = payRuneRoll(p.bag, recipe);
    if (!paid) {
      p.conn.send({ t: 'runeError', reason: 'materials' });
      return false;
    }
    p.bag = paid;
    const offer = {
      id: this.nextOfferId++,
      recipe,
      candidates: rollRuneCandidates(RUNE_RECIPES.find((entry) => entry.id === recipe)!, this.affixRandom),
    };
    p.runeOffer = offer;
    const state: InteractionState = { objectId: id, phase: 'settling', until: 0 };
    this.actions.set(p.id, { p, object, state, nextHeal: 0 });
    p.conn.send({ t: 'interaction', state });
    this.host.transfer(p, { kind: 'inventory' }, now, () => {
      this.actions.delete(p.id);
      p.conn.send({ t: 'interaction', state: null });
      p.conn.send({ t: 'runeOffer', offerId: offer.id, recipe: offer.recipe, candidates: offer.candidates });
    });
    return true;
  }

  /** 强化只需要站在铁匠旁；打造已删除。返回 null 表示可以开始。 */
  forgeProblem(p: Player, id: string, now: number): EnhanceProblem | null {
    const object = this.objects.get(id);
    if (!object || object.kind !== 'forge' || object.faction !== p.faction) return 'invalid';
    if (now - p.lastCombatAt < REGEN_DELAY_MS || now - p.lastPvpAt < PVP_DISCONNECT_MS) return 'combat';
    if (p.motion || p.mageCast || p.firearm.reloadUntil !== null || p.queued || p.pathJobSeq !== null) return 'busy';
    const problem = this.valid(p, object);
    if (problem === 'distance') return 'range';
    if (problem === 'dead' || problem === 'busy') return 'combat';
    if (problem) return 'invalid';
    if (this.actions.has(p.id)) return 'busy';
    return null;
  }

  tick(now: number): void {
    const core = this.sharedMines.get(CORE_VEIN_ID);
    if (core?.phase === 'cooldown' && core.until > now && core.until - now <= CORE_WARNING_MS &&
        core.generation !== this.warnedCoreGeneration) {
      this.warnedCoreGeneration = core.generation;
      this.host.notice?.('铁心洲中央的富集精铁矿脉将在一分钟内刷新。');
    }
    for (const node of this.sharedMines.values()) if (node.phase === 'cooldown' && now >= node.until) {
      node.phase = 'ready';
      this.host.broadcast({ t: 'mines', states: [{ ...node }] });
    }
    for (const chest of this.chests.values())
      if (chest.phase === 'cooldown' && now >= chest.until) {
        chest.phase = 'ready';
        this.publish(chest);
      }
    for (const action of this.actions.values()) {
      const { p, object, state } = action;
      if (state.phase === 'settling') continue;
      if (this.valid(p, object)) {
        this.cancel(p);
        continue;
      }
      if (state.phase === 'mining') { this.mine(action, now); continue; }
      if (state.phase === 'resting') {
        if (now - p.lastCombatAt < REGEN_DELAY_MS || p.hp >= p.maxHp) {
          this.cancel(p);
          continue;
        }
        if (now >= action.nextHeal) {
          p.hp = Math.min(p.maxHp, p.hp + Math.max(1, Math.floor(p.maxHp * CAMP_HEAL_FRACTION)));
          action.nextHeal = now + 1000;
        }
        if (p.hp >= p.maxHp) this.cancel(p);
        continue;
      }
      if (now < state.until) continue;
      const chest = this.chests.get(object.id)!,
        config = CHESTS[object.chest!];
      if (config.key && !takeFromBag(p.bag, config.key, 1)) {
        this.cancel(p);
        this.error(p, 'key');
        continue;
      }
      const stacks: LootStack[] = chestRewards(object.chest!, this.random).map((r, i) => {
        return {
          ...r,
          ownerId: p.characterId,
          x: object.at.x + Math.sin(i * 2.4) * 0.35,
          z: object.at.z + Math.cos(i * 2.4) * 0.35,
          exclusiveMs: CHEST_EXCLUSIVE_MS,
          lifetimeMs: CHEST_LOOT_LIFETIME_MS,
        };
      });
      state.phase = 'settling';
      state.until = 0;
      chest.phase = 'settling';
      chest.until = 0;
      this.publish(chest);
      p.conn.send({ t: 'interaction', state: { ...state } });
      this.host.transfer(
        p,
        {
          kind: 'chest',
          worldKey: this.host.worldKey,
          objectId: object.id,
          generation: chest.generation,
          cooldownMs: config.cooldownMs,
          stacks,
        },
        now,
        (id, at) => {
          chest.generation++;
          chest.phase = 'cooldown';
          chest.until = at + config.cooldownMs;
          this.actions.delete(p.id);
          this.publish(chest);
          this.host.drops(stacks, id, at);
          this.host.chestOpened?.(p);
          p.conn.send({ t: 'interaction', state: null });
        },
      );
    }
  }
  private publish(chest: ChestState): void {
    this.host.broadcast({ t: 'chests', states: [{ ...chest }] });
  }
}
