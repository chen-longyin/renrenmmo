/**
 * 组队掉落的分配模式与归属人抽签。
 *
 * 精锐、试炼场怪物的全部掉落堆和巨龙装备一律落地，区别只在落地之后谁能捡：
 * 随机分配抽一名归属人独占一小段时间，到点自动变成全员拾取；全员拾取不抽归属人。
 * 两个抽签函数都是纯函数，随机数由调用方按固定顺序提供。
 */
export type LootMode = 'random' | 'free';
export const LOOT_MODES: readonly LootMode[] = ['random', 'free'];
/** 随机分配的归属人独占窗口。 */
export const LOOT_RESERVE_MS = 10_000;

export interface LootCandidate {
  characterId: number;
  /** 能不能装备本次掉落里的装备。 */
  canEquip: boolean;
  /** 本场贡献伤害，只在无队伍时用来加权。 */
  damage: number;
}

/** 等概率抽归属人：优先 canEquip，全员不能装备时退回全体。roll ∈ [0,1)。 */
export function pickRandomOwner(candidates: readonly LootCandidate[], roll: number): number | null {
  if (!candidates.length) return null;
  const able = candidates.filter(candidate => candidate.canEquip);
  const pool = able.length ? able : candidates;
  return pool[Math.min(pool.length - 1, Math.floor(roll * pool.length))]!.characterId;
}

/** 伤害加权抽归属人（巨龙无人达标时用）；权重边界属于下一位，全部为 0 时返回最后一位。 */
export function pickDamageOwner(candidates: readonly LootCandidate[], roll: number): number | null {
  if (!candidates.length) return null;
  let left = roll * candidates.reduce((sum, candidate) => sum + candidate.damage, 0);
  for (const candidate of candidates) {
    if (left < candidate.damage) return candidate.characterId;
    left -= candidate.damage;
  }
  return candidates[candidates.length - 1]!.characterId;
}

/** 单人承伤贡献最多相当于怪物最大生命的 10%。 */
export const TANK_CREDIT_CAP = 0.1;
/** 贡献占比达到这个比例也算达标。 */
export const CONTRIBUTION_ELIGIBLE_RATIO = 0.05;
/** 无队伍归属人的伤害权重。 */
export const LOOT_BLEND_DAMAGE = 0.7;
/** 无队伍归属人的贡献权重。 */
export const LOOT_BLEND_SCORE = 0.3;
/** 归属人抽签的候选：达标者、能不能装备本次掉落、本场伤害和本场贡献。 */
export type ScoredLootCandidate = LootCandidate & { score: number };

/**
 * 无队伍时抽归属人：伤害和贡献各占一份权重，只读一次随机数。
 * 优先在能装备本次掉落的候选里抽；伤害和贡献都为 0 时退化为等概率。
 */
export function pickBlendOwner(candidates: readonly ScoredLootCandidate[], random: () => number): number | null {
  if (!candidates.length) return null;
  const able = candidates.filter(candidate => candidate.canEquip);
  const pool = able.length ? able : candidates;
  const damage = pool.reduce((sum, candidate) => sum + Math.max(0, candidate.damage), 0);
  const score = pool.reduce((sum, candidate) => sum + Math.max(0, candidate.score), 0);
  const weights = pool.map(candidate =>
    (damage > 0 ? LOOT_BLEND_DAMAGE * Math.max(0, candidate.damage) / damage : 0) +
    (score > 0 ? LOOT_BLEND_SCORE * Math.max(0, candidate.score) / score : 0));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0)) return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!.characterId;
  let left = random() * total;
  for (let i = 0; i < pool.length; i++) {
    if (left < weights[i]!) return pool[i]!.characterId;
    left -= weights[i]!;
  }
  return pool[pool.length - 1]!.characterId;
}

/** 一支队伍的贡献总和。 */
export interface PartyScore { partyId: number; score: number }

/** 归属队伍：队伍贡献总和最高者，平局取队伍编号小者；没有候选队伍时返回 null。 */
export function lootOwnerParty(parties: readonly PartyScore[]): number | null {
  let best: PartyScore | null = null;
  for (const party of parties) {
    if (!best || party.score > best.score || (party.score === best.score && party.partyId < best.partyId)) best = party;
  }
  return best?.partyId ?? null;
}
