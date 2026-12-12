export const MONSTER_KINDS = [
  'wolf', 'slime', 'mushroom', 'bull', 'ghost', 'skullGhost', 'demon', 'ancientDragon',
] as const;
export type MonsterKind = (typeof MONSTER_KINDS)[number];
export type RegularMonsterKind = Exclude<MonsterKind, 'ancientDragon'>;

export interface MonsterDefinition {
  readonly name: string;
  readonly minLevel: number;
  readonly maxLevel: number;
  /** 旧地图的配额决定原始等级比例和驻点顺序。 */
  readonly baseCount: number;
  /** 标准地图的野外配额，村外新手怪和精锐单独计算。 */
  readonly count: number;
  readonly hpMultiplier: number;
  readonly damageMultiplier: number;
  readonly speed: number;
  readonly separationRadius: number;
  readonly combatRadius: number;
}

export const HIGH_LEVEL_MONSTER_MULTIPLIER = 4;

function population(minLevel: number, maxLevel: number, baseCount: number) {
  const count = minLevel >= 10 ? baseCount * HIGH_LEVEL_MONSTER_MULTIPLIER : baseCount;
  return { minLevel, maxLevel, baseCount, count };
}

export const MONSTERS: Readonly<Record<RegularMonsterKind, MonsterDefinition>> = {
  wolf: { name: '灰脊狼', ...population(1, 3, 24), hpMultiplier: 0.9, damageMultiplier: 0.9, speed: 3.5, separationRadius: 0.45, combatRadius: 0 },
  slime: { name: '沼泽软泥', ...population(4, 6, 18), hpMultiplier: 1.15, damageMultiplier: 0.85, speed: 2.8, separationRadius: 0.45, combatRadius: 0 },
  mushroom: { name: '孢子菇怪', ...population(7, 9, 16), hpMultiplier: 1, damageMultiplier: 1, speed: 3, separationRadius: 0.45, combatRadius: 0 },
  bull: { name: '荒原蛮牛', ...population(10, 12, 16), hpMultiplier: 1.35, damageMultiplier: 1.1, speed: 3.2, separationRadius: 0.7, combatRadius: 0.25 },
  ghost: { name: '游荡幽魂', ...population(13, 15, 16), hpMultiplier: 0.85, damageMultiplier: 1.2, speed: 3.8, separationRadius: 0.5, combatRadius: 0 },
  skullGhost: { name: '骷髅幽魂', ...population(16, 18, 18), hpMultiplier: 1.1, damageMultiplier: 1.15, speed: 3.5, separationRadius: 0.55, combatRadius: 0.1 },
  demon: { name: '裂隙恶魔', ...population(19, 20, 12), hpMultiplier: 1.3, damageMultiplier: 1.25, speed: 3.6, separationRadius: 0.65, combatRadius: 0.2 },
};

export const REGULAR_MONSTER_KINDS = Object.keys(MONSTERS) as RegularMonsterKind[];
export const WILD_MONSTER_COUNT = REGULAR_MONSTER_KINDS.reduce((sum, kind) => sum + MONSTERS[kind].count, 0);
export const ELITE_MONSTER_COUNT = 20 * HIGH_LEVEL_MONSTER_MULTIPLIER;
export const STARTER_MONSTERS = [
  { kind: 'wolf', perVillage: 18, minRadius: 22, preferredRadius: 48, maxRadius: 56 },
  { kind: 'slime', perVillage: 12, minRadius: 42, preferredRadius: 68, maxRadius: 76 },
] as const;
export const STARTER_MONSTERS_PER_VILLAGE = STARTER_MONSTERS.reduce((sum, entry) => sum + entry.perVillage, 0);
export function monsterPopulation(villages: number): number {
  return WILD_MONSTER_COUNT + STARTER_MONSTERS_PER_VILLAGE * villages + (villages === 2 ? ELITE_MONSTER_COUNT : 0);
}
export const MONSTER_SPAWN_SPACING = 8;
export const MONSTER_SPAWN_SAFE_MARGIN = 6;
export const MONSTER_SPAWN_OBJECT_MARGIN = 2;
export const MONSTER_HABITAT_RADIUS = 46;
export const STARTER_HIGH_LEVEL_MARGIN = 12;
export const STARTER_SECTOR_OFFSET = 6;
export const STARTER_DISTANCE_BAND = 8;
export const MONSTER_CONTRIBUTION_WINDOW_MS = 60_000;
export const MONSTER_QUEST_CREDIT_RATIO = 0.2;
export const ANCIENT_DRAGON = {
  name: '远古巨龙', level: 20, lastLevel: 30,
  /** 固定钟点刷新：每天 0、4、8、12、16、20 点整各一只，到点移除旧龙。 */
  spawnIntervalMs: 4 * 60 * 60_000,
  /** 刷新前这么久在全图预告一次，避免打断进行中的战斗。 */
  warnMs: 5 * 60_000,
  /** 世界难度取在线玩家等级前几名的平均。 */
  worldDifficultyPlayers: 5,
  attackIntervalMs: 1_600,
  combatRadius: 1.8, aggroRadius: 18, skillIntervalMs: 10_000,
  /** 狂暴只提高伤害，持续交战时不回血。 */
  enrageMs: 6 * 60_000, enrageMultiplier: 2,
  /** 仇恨范围内连续这么久没有有效目标，才回满血并清空本场贡献。 */
  resetMs: 30_000,
  breath: { warningMs: 1_200, range: 12, halfAngle: Math.PI / 6 },
  slam: { warningMs: 1_500, radius: 4 },
  reward: {
    contributionRatio: 0.01, xp: 250, goldMin: 100, goldMax: 160, sigils: 6,
    embers: 1, privateDropMs: 120_000,
    /** 达标者每人一份的锻造材料，缓解精铁矿等材料的瓶颈。 */
    materials: [{ item: 'refined_iron', count: 2 }, { item: 'rift_crystal', count: 3 }, { item: 'guard_bone', count: 3 }],
  },
} as const;

export function isMonsterKind(value: unknown): value is MonsterKind {
  return typeof value === 'string' && MONSTER_KINDS.some((kind) => kind === value);
}

export function monsterMaxHp(kind: RegularMonsterKind, level: number): number {
  return Math.max(1, Math.round((54 + 13 * level) * MONSTERS[kind].hpMultiplier));
}

export function monsterDamage(kind: RegularMonsterKind, level: number): number {
  return Math.max(1, Math.round((7.8 + 1.1 * level) * MONSTERS[kind].damageMultiplier));
}

export function monsterXp(level: number): number {
  const lv = Math.min(30, Math.floor(level));
  return lv <= 5 ? 3 : lv <= 7 ? 4 : lv <= 9 ? 5 : lv - 4;
}

export const XP_SCALE = 1000;

/** 贡献、等级差和组队加成全部算完再取千分之一，避免多人蹭伤害每次保底 1 点。 */
export function monsterXpMilli(level: number, elite: boolean, playerLevel: number,
  contribution = 1, partyBonus = 0): number {
  const base = monsterXp(Math.min(level, playerLevel + 2));
  const gap = playerLevel - level;
  const scale = gap >= 7 ? 100 : gap >= 4 ? 500 : XP_SCALE;
  return Math.round(base * scale * (elite ? 1.5 : 1) * (playerLevel <= 4 ? 2 : 1)
    * Math.max(0, Math.min(1, contribution)) * (1 + partyBonus));
}

export type BossSkill = 'breath' | 'slam';
export interface BossCast {
  skill: BossSkill;
  x: number;
  z: number;
  yaw: number;
  resolvesAt: number;
}

export type BossStatus = { level: number; defeats: number } & (
  /** enrageAt 是本场首次交战时确定的狂暴时刻，未开战时省略。 */
  | { phase: 'alive'; enrageAt?: number }
  | { phase: 'settling' }
  | { phase: 'cooldown'; nextSpawnAt: number }
);

/** 世界难度：在线玩家等级前几名的平均，夹到巨龙的等级区间；没有玩家时取最低等级。 */
export function dragonLevelFor(levels: readonly number[]): number {
  const ranked = levels.filter((level) => Number.isFinite(level)).sort((a, b) => b - a)
    .slice(0, ANCIENT_DRAGON.worldDifficultyPlayers);
  if (!ranked.length) return ANCIENT_DRAGON.level;
  const average = ranked.reduce((sum, level) => sum + level, 0) / ranked.length;
  return Math.max(ANCIENT_DRAGON.level, Math.min(ANCIENT_DRAGON.lastLevel, Math.round(average)));
}

/** 固定钟点刷新：返回不早于 now 的下一个刷新整点（服务器本地时区的 0/4/8/12/16/20 点）。 */
export function nextDragonSpawnAt(now: number): number {
  const hours = ANCIENT_DRAGON.spawnIntervalMs / 3_600_000;
  const at = new Date(now);
  at.setHours(Math.floor(at.getHours() / hours) * hours + hours, 0, 0, 0);
  return at.getTime();
}

/** 当前窗口的起点：最近一个已经过去的刷新整点。 */
export function dragonWindowStart(now: number): number {
  const hours = ANCIENT_DRAGON.spawnIntervalMs / 3_600_000;
  const at = new Date(now);
  at.setHours(Math.floor(at.getHours() / hours) * hours, 0, 0, 0);
  return at.getTime();
}

/** 每场只抽一件装备。这里的百分比是品质概率，独立于个人的贡献抽奖权重。 */
export function dragonLegendaryPercent(level: number): number {
  if (level >= ANCIENT_DRAGON.lastLevel) return 100;
  return level >= 25 ? 10 + (level - 25) * 5 : 0;
}

/**
 * 20–30 级各档的生命与伤害，按 4–5 名该等级标准装备玩家可在狂暴前击杀校准。
 * 25 级和 30 级对应玩家换装的档位，所以生命在这两级上一个台阶。
 */
export const DRAGON_LEVEL_STATS = [
  { maxHp: 78_000, damage: 40, breath: 55, slam: 60 },
  { maxHp: 79_000, damage: 41, breath: 56, slam: 61 },
  { maxHp: 80_000, damage: 42, breath: 57, slam: 62 },
  { maxHp: 81_000, damage: 43, breath: 58, slam: 63 },
  { maxHp: 82_000, damage: 44, breath: 59, slam: 64 },
  { maxHp: 96_000, damage: 45, breath: 60, slam: 65 },
  { maxHp: 97_000, damage: 46, breath: 61, slam: 66 },
  { maxHp: 98_000, damage: 47, breath: 62, slam: 67 },
  { maxHp: 99_000, damage: 48, breath: 63, slam: 68 },
  { maxHp: 100_000, damage: 49, breath: 64, slam: 69 },
  { maxHp: 110_000, damage: 50, breath: 65, slam: 70 },
] as const;

export function dragonStats(level: number) {
  const step = Math.round(level) - ANCIENT_DRAGON.level;
  const index = Math.max(0, Math.min(DRAGON_LEVEL_STATS.length - 1, step));
  const { maxHp, damage, breath, slam } = DRAGON_LEVEL_STATS[index]!;
  return {
    maxHp, damage, breath, slam,
    xp: ANCIENT_DRAGON.reward.xp + index * 20,
    goldMin: ANCIENT_DRAGON.reward.goldMin + step * 10,
    goldMax: ANCIENT_DRAGON.reward.goldMax + step * 10,
  };
}

/** 日常活动使用独立配置，追击速度和战斗规则保持独立。 */
export const MONSTER_AMBIENT: Record<RegularMonsterKind, { mode: 'wander' | 'patrol'; radius: number; speed: number; pause: readonly [number, number] }> = {
  wolf: { mode: 'wander', radius: 6, speed: .65, pause: [2000, 5000] },
  slime: { mode: 'wander', radius: 3, speed: .6, pause: [3000, 6000] },
  mushroom: { mode: 'wander', radius: 3, speed: .6, pause: [4000, 7000] },
  bull: { mode: 'wander', radius: 4, speed: .6, pause: [4000, 8000] },
  ghost: { mode: 'wander', radius: 6, speed: .65, pause: [2000, 4000] },
  skullGhost: { mode: 'patrol', radius: 6, speed: .65, pause: [1000, 3000] },
  demon: { mode: 'patrol', radius: 5, speed: .6, pause: [2000, 4000] },
};
export const AMBIENT_PATH_BUDGET = 2;
export const AMBIENT_PATH_EXPANSIONS = 500;
export const AMBIENT_PATH_TIMEOUT = 15_000;
export const AMBIENT_CANDIDATES = 6;
