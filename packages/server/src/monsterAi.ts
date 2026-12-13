import { frostSpeedFactor } from '@mmo/shared';
import {
  MONSTER_AMBIENT, AMBIENT_PATH_BUDGET, AMBIENT_PATH_EXPANSIONS, AMBIENT_PATH_TIMEOUT, AMBIENT_CANDIDATES, mulberry32,
  addThreat, chooseThreatTarget, THREAT_ENABLED, THREAT_INITIAL, validThreatIds,
  ATTACK_RANGE,
  MAX_MONSTER_PATHFINDS_PER_TICK,
  MONSTER_CORPSE_MS,
  MONSTER_LEASH_RADIUS,
  MONSTER_LOSE_RADIUS,
  MONSTER_THINK_MS,
  setPath,
  stepMover,
  TICK_MS,
  TICK_RATE,
} from '@mmo/shared';
import type { Pathfinder, Point } from '@mmo/shared';
import type { Character, Monster, Player } from './entity';
import { MonsterSeparation } from './separation';
import { MonsterRespawns } from './monsterRespawns';
import { clearThreat, forgetThreat } from './threat';

/** 同一只怪物两次追击寻路的最小间隔。 */
const REPATH_MS = 300;
/** 目标离当前追击路径的终点超过这个距离时，重新寻路。 */
const REPATH_DISTANCE = 1;
/** 追击寻路的展开上限。目标都在附近，用不着搜很远。 */
const CHASE_PATH_EXPANSIONS = 1500;
/** 回到离出生位置这么近就算到家。 */
const HOME_DISTANCE = 0.6;
const DT = 1 / TICK_RATE;
const THINK_TICKS = Math.max(1, Math.round(MONSTER_THINK_MS / TICK_MS));

/** 怪物 AI 需要世界提供的能力。 */
export interface AiHost {
  readonly pathfinder: Pathfinder;
  /** 怪物视野（所在格和周围 8 格）里活着的玩家。返回的数组在下一次调用时会被复用。 */
  playersNear(m: Monster): readonly Player[];
  findPlayer(id: number): Player | undefined;
  inSafeZone(x: number, z: number): boolean;
  dealDamage(attacker: Character, target: Character, amount: number, now: number): void;
  /** 怪物的位置变了，更新 AOI 并通知视野变化。 */
  moved(m: Monster): void;
  /** 把怪物移出 AOI，周围的玩家收到 leave。 */
  hide(m: Monster): void;
  /** 把怪物放进 AOI，周围的玩家收到 enter。 */
  show(m: Monster): void;
  /** 在候选位置检查实际玩家和怪物占用，不能使用限额后的观察者名单。 */
  canRespawn(m: Monster, point: Point): boolean;
  /** 怪物的攻击目标变了，通知能看到它的连接；previousId 是换之前的那个。 */
  targetChanged(m: Monster, previousId: number): void;
}

/**
 * 怪物的行为：闲逛、巡逻、发现玩家、追击、攻击、脱战回家、死亡和重生。
 * 全部是同步计算，每个 tick 由世界调用一次 update。
 */
export class MonsterAi {
  /** 累计的怪物寻路次数。 */
  pathfinds = 0;
  private pathBudget = 0;
  private readonly separation = new MonsterSeparation();
  private readonly respawns: MonsterRespawns;

  private readonly ambient = new WeakMap<Monster, { random: () => number; next: number; started: number; points: Point[]; index: number }>();
  private cursor = 0;
  constructor(private readonly host: AiHost, private readonly seed = 0) {
    this.respawns = new MonsterRespawns(seed);
  }

  private activity(m: Monster, now: number) {
    let state = this.ambient.get(m);
    if (!state) {
      const random = mulberry32(this.seed ^ Math.imul(m.id, 0x9e3779b9) ^ Math.imul(Math.floor(m.homeX * 100), 31) ^ Math.floor(m.homeZ * 100));
      state = { random, next: now + 1000 + random() * 4000, started: now, points: [], index: 0 };
      this.ambient.set(m, state);
    }
    return state;
  }

  private rest(m: Monster, now: number): void {
    if (m.monsterKind === 'ancientDragon') return;
    const state = this.activity(m, now), config = MONSTER_AMBIENT[m.monsterKind];
    m.ai = 'idle'; m.path = null; m.moving = false;
    state.next = now + config.pause[0] + state.random() * (config.pause[1] - config.pause[0]);
  }

  /** 战斗和回家处理完后，才使用剩余额度；轮转起点避免饿死队尾。 */
  private updateAmbient(monsters: readonly Monster[], now: number): void {
    let budget = Math.min(AMBIENT_PATH_BUDGET, this.pathBudget);
    for (let offset = 0; offset < monsters.length; offset++) {
      const i = (this.cursor + offset) % monsters.length, m = monsters[i];
      if (m.motion || m.dead || !m.inWorld || m.relicGuard || m.monsterKind === 'ancientDragon' || m.ai !== 'idle') continue;
      const observed = this.host.playersNear(m).length > 0;
      // 无人时要走到精确驻点再休眠；停在闲逛终点或驻点附近都可能永久挡住重生候选格。
      if (!observed && m.x === m.homeX && m.z === m.homeZ) continue;
      const state = this.activity(m, now), config = MONSTER_AMBIENT[m.monsterKind];
      if (now < state.next) continue;
      if (budget <= 0) { this.cursor = i; return; }
      // 沿用日常路线的速度、寻路额度和可受击状态，避免引入脱战返回的立即回满血。
      let target: Point | undefined = observed ? undefined : { x: m.homeX, z: m.homeZ };
      if (observed && config.mode === 'patrol' && state.points.length >= 2 && !(state.points.length === 2 && state.index % 2 === 0)) target = state.points[state.index % state.points.length];
      for (let attempt = 0; !target && attempt < AMBIENT_CANDIDATES; attempt++) {
        const angle = state.random() * Math.PI * 2, radius = Math.sqrt(state.random()) * config.radius;
        const candidate = { x: m.homeX + Math.cos(angle) * radius, z: m.homeZ + Math.sin(angle) * radius };
        if (distance(m.x, m.z, candidate.x, candidate.z) >= 1 && this.host.pathfinder.lineOfSight(candidate.x, candidate.z, candidate.x, candidate.z)) target = candidate;
      }
      state.next = now + 2000 + state.random() * 2000;
      if (!target) {
        if (observed && config.mode === 'patrol' && state.points.length === 2) { state.points.push(...state.points); state.index = 0; }
        continue;
      }
      budget--; this.pathBudget--; this.pathfinds++;
      const path = this.host.pathfinder.findPath(m.x, m.z, target.x, target.z, AMBIENT_PATH_EXPANSIONS);
      if (!path || path.some(p => distance(p.x, p.z, m.homeX, m.homeZ) > config.radius)) {
        if (observed && config.mode === 'patrol' && state.points.length === 2) { state.points.push(...state.points); state.index = 0; }
        continue;
      }
      if (observed && config.mode === 'patrol' && state.points.length < 2) {
        state.points = [target, { x: m.homeX, z: m.homeZ }]; state.index = 0;
      }
      else if (observed && config.mode === 'patrol' && state.points.length === 2 && state.index % 2 === 0) {
        state.points.push(target, { x: m.homeX, z: m.homeZ }); state.index = 2;
      }
      if (observed) state.index++;
      state.started = now; m.ai = config.mode; setPath(m, path);
    }
    this.cursor = monsters.length ? (this.cursor + 1) % monsters.length : 0;
  }

  update(monsters: readonly Monster[], now: number): void {
    this.pathBudget = MAX_MONSTER_PATHFINDS_PER_TICK;
    for (const m of monsters) {
      if (m.dead) {
        this.updateDead(m, now);
        continue;
      }
      if (m.motion || m.monsterKind === 'ancientDragon') continue;
      if (m.tauntBy !== null) {
        if (!this.chaseable(m, m.tauntBy)) forgetThreat(m, m.tauntBy);
        else if (now >= m.tauntUntil) {
          m.tauntBy = null;
          m.tauntUntil = 0;
          m.nextThinkAt = 0;
        }
      }
      if (now >= m.nextThinkAt) {
        // 第一次决策之后按 id 错开，不让所有怪物挤在同一个 tick 做决策。
        const stagger = m.nextThinkAt < 0 ? (m.id % THINK_TICKS) * TICK_MS : 0;
        m.nextThinkAt = now + MONSTER_THINK_MS + stagger;
        this.think(m, now);
      }
      if (m.ai === 'chase') this.fight(m, now);
      if (m.path) {
        const ambient = m.ai === 'wander' || m.ai === 'patrol';
        const scale = ambient ? MONSTER_AMBIENT[m.monsterKind].speed : 1;
        m.moving = stepMover(m, m.moveSpeed * scale * frostSpeedFactor(false, m.frostUntil, now) * DT);
        this.host.moved(m);
        if (m.ai === 'chase' && this.host.inSafeZone(m.x, m.z)) this.startReturn(m);
      } else {
        m.moving = false;
      }
      if ((m.ai === 'wander' || m.ai === 'patrol') && (!m.path || now - this.activity(m, now).started >= AMBIENT_PATH_TIMEOUT)) this.rest(m, now);
      if (m.ai === 'return' && !m.path && distance(m.x, m.z, m.homeX, m.homeZ) < HOME_DISTANCE) this.arriveHome(m, now);
    }
    this.respawns.update(monsters, now, (m, point) => this.host.canRespawn(m, point),
      (m, point, at) => this.respawn(m, point, at));
    // 所有怪物都走完这一步之后，再把挤在一起的推开。
    this.updateAmbient(monsters, now);
    this.separation.update(monsters, this.host);
  }

  /** 返家途中也能被重新拉入战斗；追击仍受出生点边界约束。 */
  onDamaged(m: Monster, attacker: Player, now: number): void {
    if (m.dead || (m.ai !== 'idle' && m.ai !== 'wander' && m.ai !== 'patrol' && m.ai !== 'return') ||
      (m.ai === 'return' && distance(m.x, m.z, m.homeX, m.homeZ) > MONSTER_LEASH_RADIUS)) return;
    // 表里没有有效目标时（闲逛、巡逻、返家）才直接咬住攻击者；已经在追击时换不换由仇恨表决定。
    m.path = null; m.moving = false; m.nextPathAt = 0;
    m.ai = 'chase';
    this.setTarget(m, attacker.id, now);
    m.nextThinkAt = 0;
  }

  onDeath(m: Monster, now: number): void {
    this.ambient.delete(m);
    m.ai = 'idle';
    if (m.targetId) { const previous = m.targetId; m.targetId = 0; this.host.targetChanged(m, previous); }
    m.path = null;
    m.moving = false;
    m.hideAt = now + MONSTER_CORPSE_MS;
    clearThreat(m);
    this.respawns.onDeath(m, now);
  }

  /** 换目标：通知视野内的玩家，并让下一次追击重新寻路。 */
  private setTarget(m: Monster, targetId: number, now: number): void {
    if (m.targetId === targetId) return;
    const previous = m.targetId;
    m.targetId = targetId;
    m.threatSwitchAt = now;
    m.path = null;
    m.nextPathAt = 0;
    this.host.targetChanged(m, previous);
  }

  private think(m: Monster, now: number): void {
    // 嘲讽能把还在返家的怪拉回来；其余时候只有停留、闲逛和巡逻状态才索敌。
    const taunt = this.tauntTarget(m, now);
    if ((taunt && m.ai !== 'chase') || m.ai === 'idle' || m.ai === 'wander' || m.ai === 'patrol') {
      const target = taunt ?? this.findTarget(m);
      if (!target) return;
      m.ai = 'chase';
      m.path = null; m.moving = false; m.nextPathAt = 0;
      this.setTarget(m, target.id, now);
      // 索敌命中时写入初始仇恨；嘲讽拉过来的目标已经有仇恨，不能再叠加。
      if (!m.threat.has(target.id)) addThreat(m.threat, target.id, THREAT_INITIAL, now);
    }
    if (m.ai === 'chase') this.thinkChase(m, now);
    else if (m.ai === 'return' && !m.path) this.pathHome(m);
  }

  private findTarget(m: Monster): Player | null {
    let best: Player | null = null;
    let bestDistance = Infinity;
    for (const p of this.host.playersNear(m)) {
      if (p.disconnectedUntil !== null) continue;
      const d = distance(m.x, m.z, p.x, p.z);
      if (d <= bestDistance && d <= m.aggroRadius && !this.host.inSafeZone(p.x, p.z)) {
        best = p;
        bestDistance = d;
      }
    }
    return best;
  }

  private thinkChase(m: Monster, now: number): void {
    if (distance(m.x, m.z, m.homeX, m.homeZ) > MONSTER_LEASH_RADIUS) {
      this.startReturn(m);
      return;
    }
    const target = THREAT_ENABLED ? this.threatTarget(m, now) : this.heldTarget(m);
    if (!target) {
      this.startReturn(m);
      return;
    }
    if (this.closeEnough(m, target)) return;
    const needPath = !m.path || distance(target.x, target.z, m.chaseX, m.chaseZ) > REPATH_DISTANCE;
    if (!needPath || now < m.nextPathAt) return;
    if (this.pathBudget === 0) {
      // 这个 tick 的寻路次数用完了：下个 tick 马上再试，不用等到下一次决策。
      m.nextThinkAt = now;
      return;
    }
    this.pathBudget--;
    this.pathfinds++;
    m.nextPathAt = now + REPATH_MS;
    const path = this.host.pathfinder.findPath(m.x, m.z, target.x, target.z, CHASE_PATH_EXPANSIONS);
    if (!path) {
      // 走不到目标那里（比如绕路太远），放弃。
      this.startReturn(m);
      return;
    }
    setPath(m, path);
    m.chaseX = target.x;
    m.chaseZ = target.z;
  }

  /** 开关关闭时的旧规则：一直追当前目标，目标失效就放弃。 */
  private heldTarget(m: Monster): Player | null {
    const target = this.host.findPlayer(m.targetId);
    return target && !target.dead && target.disconnectedUntil === null && !this.host.inSafeZone(target.x, target.z) &&
      distance(m.x, m.z, target.x, target.z) <= MONSTER_LOSE_RADIUS ? target : null;
  }

  /** 嘲讽期间强制目标；否则按仇恨表选，候选必须在场、存活、不在安全区且没有跑出追击范围。 */
  private threatTarget(m: Monster, now: number): Player | null {
    const taunt = this.tauntTarget(m, now);
    if (taunt) {
      this.setTarget(m, taunt.id, now);
      return taunt;
    }
    const id = chooseThreatTarget(m.threat, validThreatIds(m.threat, playerId => this.chaseable(m, playerId)),
      now, m.targetId, m.threatSwitchAt);
    const target = id ? this.host.findPlayer(id) : undefined;
    if (!target) return null;
    this.setTarget(m, id, now);
    return target;
  }

  private chaseable(m: Monster, playerId: number): boolean {
    const p = this.host.findPlayer(playerId);
    return !!p && !p.dead && p.disconnectedUntil === null && !this.host.inSafeZone(p.x, p.z) &&
      distance(m.x, m.z, p.x, p.z) <= MONSTER_LOSE_RADIUS;
  }

  private tauntTarget(m: Monster, now: number): Player | null {
    if (m.tauntBy === null || m.tauntUntil <= now) return null;
    return this.host.findPlayer(m.tauntBy) ?? null;
  }

  /** 每个 tick 都检查：贴近目标就站住，够得着就打。 */
  private fight(m: Monster, now: number): void {
    const target = this.host.findPlayer(m.targetId);
    if (!target || target.dead || target.disconnectedUntil !== null || this.host.inSafeZone(target.x, target.z)) return;
    if (distance(m.x, m.z, target.x, target.z) > ATTACK_RANGE + m.combatRadius) return;
    if (!this.host.pathfinder.lineOfSight(m.x, m.z, target.x, target.z)) return;
    if (this.closeEnough(m, target)) m.path = null;
    if (now < m.nextAttackAt) return;
    m.nextAttackAt = now + m.attackIntervalMs;
    this.host.dealDamage(m, target, m.attackDamage, now);
  }

  private closeEnough(m: Monster, target: Player): boolean {
    return (
      distance(m.x, m.z, target.x, target.z) <= m.stopDistance &&
      this.host.pathfinder.lineOfSight(m.x, m.z, target.x, target.z)
    );
  }

  /** 放弃追击时回满血，清除旧战斗贡献和仇恨；边界内返家时可重新交战。 */
  private startReturn(m: Monster): void {
    m.ai = 'return';
    if (m.targetId) { const previous = m.targetId; m.targetId = 0; this.host.targetChanged(m, previous); }
    m.hp = m.maxHp;
    // 重新拉入战斗算新的一轮；上一轮的伤害不能跨回血继续领取击杀奖励。
    m.contributions.clear();
    m.rewards?.clear();
    clearThreat(m);
    m.path = null;
    this.pathHome(m);
  }

  private pathHome(m: Monster): void {
    if (distance(m.x, m.z, m.homeX, m.homeZ) < HOME_DISTANCE) return;
    if (this.pathBudget === 0) {
      // 这个 tick 的寻路次数用完了：先站着，下个 tick 再试。
      m.nextThinkAt = 0;
      return;
    }
    this.pathBudget--;
    this.pathfinds++;
    const path = this.host.pathfinder.findPath(m.x, m.z, m.homeX, m.homeZ);
    if (path) {
      setPath(m, path);
      return;
    }
    // 找不到回家的路（理论上不会发生）：直接放回出生位置，不让它卡在外面。
    this.host.hide(m);
    m.x = m.homeX;
    m.z = m.homeZ;
    this.host.show(m);
  }

  private arriveHome(m: Monster, now: number): void {
    this.rest(m, now);
    m.ai = 'idle';
    m.hp = m.maxHp;
    m.moving = false;
  }

  private updateDead(m: Monster, now: number): void {
    if (m.inWorld && now >= m.hideAt) this.host.hide(m);
  }

  private respawn(m: Monster, point: Point, now: number): void {
    if (m.inWorld) this.host.hide(m);
    m.x = m.homeX = point.x;
    m.z = m.homeZ = point.z;
    m.hp = m.maxHp;
    m.dead = false;
    m.respawnAt = 0;
    m.ai = 'idle';
    m.targetId = 0;
    m.path = null;
    m.pathIndex = 0;
    m.moving = false;
    m.nextThinkAt = now + MONSTER_THINK_MS;
    m.nextPathAt = 0;
    m.nextAttackAt = 0;
    m.chaseX = point.x;
    m.chaseZ = point.z;
    m.contributions.clear();
    m.rewards?.clear();
    clearThreat(m);
    this.host.show(m);
  }
}

function distance(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}
