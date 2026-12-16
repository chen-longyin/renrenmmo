import { ANCIENT_DRAGON, DRAGON_LEGENDARIES, dragonLegendaryPercent, dragonStats,
  pickDamageOwner, CONTRIBUTION_ELIGIBLE_RATIO } from '@mmo/shared';
import { BattleContributions } from './contributions';
import type { Affix, BossStatus, ItemId } from '@mmo/shared';
import type { LootStack } from './pvpLoot';
import type { MilitaryEvent, Participant } from './military';

const RARE_EQUIPMENT = [
  ['blade_5', 'axe_5', 'hammer_5', 'mage_staff_5', 'knight_blade_5', 'knight_hammer_5', 'bow_5'],
  ['blade_6', 'axe_6', 'hammer_6', 'mage_staff_6', 'knight_blade_6', 'knight_hammer_6', 'bow_6'],
] as const satisfies readonly (readonly ItemId[])[];

/** 一次随机数决定品质和该品质中的装备，领奖、断线补领都沿用本次结果。 */
function rollEquipment(level: number, roll: number): ItemId {
  const legendaryChance = dragonLegendaryPercent(level) / 100;
  const rareChance = 1 - legendaryChance;
  if (roll < rareChance) {
    const pool = RARE_EQUIPMENT[level < 25 ? 0 : 1];
    return pool[Math.floor(roll / rareChance * pool.length)]!;
  }
  const pick = Math.floor((roll - rareChance) / legendaryChance * DRAGON_LEGENDARIES.length);
  return DRAGON_LEGENDARIES[Math.min(pick, DRAGON_LEGENDARIES.length - 1)]!;
}

export interface DragonCycle {
  defeats: number;
  /** 上一次击败的墙钟时间；从未被击败过则为 null。 */
  defeatedAt: number | null;
}

export interface DragonReward {
  worldKey: string;
  encounter: number;
  characterId: number;
  xp: number;
  gold: number;
  sigils: number;
  embers: number;
  /** 达标者每人一份的锻造材料。 */
  items: readonly { item: ItemId; count: number }[];
  story: boolean;
  /** 改成落地分配之前留在凭据里的装备，按老规则直接进背包；新场次不再写。 */
  equipment?: ItemId | null;
  equipmentAffixes?: readonly Affix[];
}

export interface DragonBattle {
  worldKey: string;
  encounter: number;
  /** 击败时的墙钟时间，必须随本场凭据固定，不能用数据库确认时间代替。 */
  defeatedAt: number;
  rewards: DragonReward[];
  military?: MilitaryEvent[];
  /** 本场掉落的装备：结算确认后落地，按队伍模式分配，不进任何人的背包。 */
  equipment: ItemId;
  equipmentAffixes: readonly Affix[];
  /** 冻结的达标者或兜底人，用来抽归属人。 */
  candidates: { characterId: number; damage: number; score: number }[];
  /** 有效贡献者。法师专属掉落只读最近 60 秒命中过的角色的累计伤害。 */
  contributors: { characterId: number; damage: number; score: number }[];
  /** 结算时抽出的归属人；全员拾取时为 null，由世界按队伍模式写入。 */
  ownerCharacterId: number | null;
  /** 世界在提交前冻结的落地装备；与场次和个人凭据一起原子落库。 */
  drop: LootStack | null;
  /** 同一场次冻结的法师专属掉落；与普通装备一起原子落库。 */
  mageDrop: LootStack | null;
}

export function dragonDropKey(battle: Pick<DragonBattle, 'worldKey' | 'encounter'>): string {
  return `dragon:${battle.worldKey}:${battle.encounter}`;
}

export function dragonMageDropKey(battle: Pick<DragonBattle, 'worldKey' | 'encounter'>): string {
  return `${dragonDropKey(battle)}:mage`;
}

export function dragonWorldKey(seed: number): string {
  return `ancientDragon:${seed}`;
}

/** 本场战斗随进程结束；击败次数、冷却和已抽出的个人凭据由存档恢复。 */
export class DragonChallenge {
  private defeats = 0;
  readonly contributions = new BattleContributions();
  private readonly unpaid = new Map<number, Set<DragonReward>>();
  status: BossStatus = { level: ANCIENT_DRAGON.level, defeats: 0, phase: 'alive' };

  constructor(readonly worldKey: string) {}

  restore(cycle: DragonCycle): void {
    this.defeats = cycle.defeats;
    this.status = { level: ANCIENT_DRAGON.level, defeats: cycle.defeats, phase: 'alive' };
  }

  /** 每次刷新按世界难度定级，整场战斗不再变级。 */
  awaken(level: number): void {
    this.contributions.clear();
    this.status = { level, defeats: this.defeats, phase: 'alive' };
  }

  /** 同一场只有一个狂暴时间，供伤害结算、首次广播和重连共用。 */
  engage(now: number): boolean {
    if (this.status.phase !== 'alive' || this.status.enrageAt !== undefined) return false;
    this.status = { ...this.status, enrageAt: now + ANCIENT_DRAGON.enrageMs };
    return true;
  }

  /** 返回首领栏是否需要同步。单纯路过、没有开战时无需广播。 */
  reset(): boolean {
    this.contributions.clear();
    if (this.status.phase !== 'alive' || this.status.enrageAt === undefined) return false;
    this.status = { level: this.status.level, defeats: this.defeats, phase: 'alive' };
    return true;
  }

  /** 本窗口已经被击败：等到下一个刷新钟点。 */
  sleep(nextSpawnAt: number): void {
    this.status = { level: this.status.level, defeats: this.defeats, phase: 'cooldown', nextSpawnAt };
  }

  hit(characterId: number, amount: number, now: number, story: boolean): void {
    this.contributions.hit(characterId, amount, now, { story });
  }

  leave(characterId: number, story: boolean, player?: Participant): void {
    this.contributions.leave(characterId, story, player);
  }

  /** 达标、额外材料和装备候选均在击杀瞬间冻结，重试只读本次结果。 */
  finish(now: number, random: () => number, currentStory: (characterId: number) => boolean | undefined,
    defeatedAt: number, award?: (id: number, departed?: Participant) => MilitaryEvent[]): DragonBattle {
    const { level } = this.status;
    const stats = dragonStats(level);
    const { active, total } = this.contributions.freeze(stats.maxHp, now);
    const entries = [...active.values()];
    const damage = entries.filter(entry => entry.recentHit);
    if (!damage.length) throw new Error('巨龙击败时缺少有效贡献');
    const eligible = entries.filter(entry =>
      (entry.recentHit && entry.damage >= stats.maxHp * ANCIENT_DRAGON.reward.contributionRatio) ||
      entry.score >= total * CONTRIBUTION_ELIGIBLE_RATIO);
    // 无人达标时只抽一名装备候选，不生成个人领奖凭据。
    const fallback = eligible.length ? null : pickDamageOwner(damage.map(entry =>
      ({ characterId: entry.characterId, damage: entry.damage, canEquip: true })), random());
    const candidates = eligible.length ? eligible : [active.get(fallback!)!];
    const equipment = rollEquipment(level, random());
    // 新掉落不带词条：词条只来自符文。旧场次留在库里的词条照常发放。
    const equipmentAffixes: readonly Affix[] = [];
    const encounter = this.defeats + 1;
    const rewards: DragonReward[] = eligible.map(entry => ({
      worldKey: this.worldKey, encounter, characterId: entry.characterId,
      xp: stats.xp,
      gold: stats.goldMin + Math.floor(random() * (stats.goldMax - stats.goldMin + 1)),
      sigils: ANCIENT_DRAGON.reward.sigils,
      embers: ANCIENT_DRAGON.reward.embers,
      items: ANCIENT_DRAGON.reward.materials,
      story: currentStory(entry.characterId) ?? entry.story,
    }));
    // 同分时永久角色编号小者优先，重连不改变先后。
    if (eligible.length) {
      let best = 0;
      for (let i = 1; i < eligible.length; i++) {
        const a = eligible[i]!, b = eligible[best]!;
        if (a.score > b.score || (a.score === b.score && a.characterId < b.characterId)) best = i;
      }
      rewards[best]!.embers++;
    }
    const military = award ? eligible.flatMap(entry => award(entry.characterId, entry.departed)) : [];
    this.contributions.clear();
    this.status = { level, defeats: this.defeats, phase: 'settling' };
    return { worldKey: this.worldKey, encounter, defeatedAt, rewards, equipment, equipmentAffixes,
      ...(military.length && { military }),
      candidates: candidates.map(entry => ({ characterId: entry.characterId, damage: entry.damage, score: entry.score })),
      contributors: entries.map(entry => ({ characterId: entry.characterId, damage: entry.recentHit ? entry.damage : 0, score: entry.score })),
      ownerCharacterId: null, drop: null, mageDrop: null };
  }

  confirm(encounter: number, nextSpawnAt: number): void {
    this.defeats = encounter;
    this.status = { level: this.status.level, defeats: encounter, phase: 'cooldown', nextSpawnAt };
  }

  remember(rewards: readonly DragonReward[]): void {
    for (const reward of rewards) {
      const saved = this.unpaid.get(reward.characterId) ?? new Set<DragonReward>();
      saved.add(reward);
      this.unpaid.set(reward.characterId, saved);
    }
  }

  pending(characterId: number): readonly DragonReward[] {
    return [...(this.unpaid.get(characterId) ?? [])];
  }

  claimed(reward: DragonReward): void {
    const saved = this.unpaid.get(reward.characterId);
    saved?.delete(reward);
    if (!saved?.size) this.unpaid.delete(reward.characterId);
  }
}
