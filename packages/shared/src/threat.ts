/**
 * 仇恨：怪物按仇恨选目标。奖励贡献和抽签独立计算。
 * 这里只有常量和纯函数，服务器的世界与怪物 AI、客户端的仇恨条共用同一份。
 * 数值只在本文件改；改完要同步 docs/THREAT_SYSTEM_PLAN.md 和 README。
 */
import type { AffixMap } from './items';

/** 总开关。关闭后停用战斗仇恨和嘲讽，不改变奖励贡献。 */
export const THREAT_ENABLED = true;
/** 每点实际扣血产生的仇恨。 */
export const THREAT_PER_DAMAGE = 1;
/** 坚守期间造成的伤害。 */
export const THREAT_MULTIPLIER_GUARD = 1.3;
/** 震退造成的伤害。 */
export const THREAT_MULTIPLIER_KNOCKBACK = 1.5;
/** 奥术爆破造成的伤害。 */
export const THREAT_MULTIPLIER_BLAST = 0.8;
/** 治疗正被这只怪攻击的人。 */
export const HEAL_THREAT_RATIO_ATTACKED = 0.6;
/** 治疗其他人。 */
export const HEAL_THREAT_RATIO_OTHER = 0.2;
/** 「正被这只怪攻击」的判定窗口。 */
export const THREAT_ATTACKED_MS = 3000;
/** 这么久没有新仇恨才开始衰减。 */
export const THREAT_DECAY_DELAY_MS = 8000;
/** 每秒衰减比例。 */
export const THREAT_DECAY_RATE = 0.05;
/** 切换目标要求候选仇恨达到当前目标的这个倍率。 */
export const THREAT_SWITCH_MARGIN = 1.1;
/** 切换目标要求候选仇恨至少多出这么多。 */
export const THREAT_SWITCH_FLAT = 5;
/** 两次切换的最小间隔。 */
export const THREAT_SWITCH_MIN_MS = 1500;
/** 索敌命中时写入的初始仇恨。 */
export const THREAT_INITIAL = 1;
/** 单条仇恨上限。 */
export const THREAT_MAX = 1e9;
/** 施法时按中心距离判定，生效后遵循普通追击范围。 */
export const TAUNT_RANGE = 12;
/** 嘲讽后的仇恨至少是当前最高的这个倍率。 */
export const TAUNT_MARGIN = 1.1;
/** 嘲讽的保底加成。 */
export const TAUNT_FLAT = 50;
/** 嘲讽强制目标的时间。 */
export const TAUNT_MS = 3000;
/** 嘲讽冷却。 */
export const TAUNT_COOLDOWN_MS = 12000;
/** 仇恨符文三档的加成。 */
export const THREAT_RUNE_VALUES: readonly [number, number, number] = [0.1, 0.2, 0.3];
/** 仇恨符文汇总上限。 */
export const THREAT_RUNE_CAP = 0.5;
/** 队友仇恨记给队友的比例；0 为关。 */
export const PARTY_THREAT_SHARE = 0;
/** 群体联动开关，默认关。 */
export const THREAT_LINK_ENABLED = false;
/** 群体联动半径。 */
export const THREAT_LINK_RADIUS = 10;
/** 群体联动复制比例。 */
export const THREAT_LINK_RATIO = 0.3;
/** threatState 里最多带几条仇恨排名。 */
export const THREAT_STATE_TOP = 3;

/** 仇恨表里的一条：累计仇恨和最近一次产生仇恨的时刻。 */
export interface ThreatEntry { threat: number; lastAt: number }
/** 怪物身上的仇恨表，键是玩家 id。只存在内存，不落库、不进快照。 */
export type ThreatTable = Map<number, ThreatEntry>;

/** 往仇恨表里记一笔；开关关闭或数额无效时什么都不做。 */
export function addThreat(table: ThreatTable, playerId: number, amount: number, now: number): void {
  if (!THREAT_ENABLED || !(amount > 0)) return;
  // 条目里的 threat 是没衰减过的原值；新仇恨必须从此刻的有效值往上加，否则已经衰减掉的部分会借这一笔复活。
  const previous = table.get(playerId);
  const base = previous ? decayThreat(previous, now) : 0;
  table.set(playerId, { threat: Math.min(THREAT_MAX, base + amount), lastAt: now });
}

/**
 * 惰性结算衰减，返回此刻的有效仇恨。
 * 不改原条目，也不改 lastAt，所以同一个时刻反复读取不会重复扣。
 */
export function decayThreat(entry: ThreatEntry, now: number): number {
  const idle = now - entry.lastAt - THREAT_DECAY_DELAY_MS;
  return idle > 0 ? entry.threat * Math.pow(1 - THREAT_DECAY_RATE, idle / 1000) : entry.threat;
}

/** 表里仍然有效的玩家 id；有效与否由调用方按在场、存活、不在安全区判断。 */
export function validThreatIds(table: ThreatTable, isValid: (playerId: number) => boolean): number[] {
  const ids: number[] = [];
  for (const id of table.keys()) if (isValid(id)) ids.push(id);
  return ids;
}

/** 先按整数百分数相乘，避免 100 × 1.1 + 5 得到 115.00000000000001。 */
export function threatThreshold(held: number): number {
  return held * Math.round(THREAT_SWITCH_MARGIN * 100) / 100 + THREAT_SWITCH_FLAT;
}

/**
 * 按仇恨选目标，返回 0 表示没有有效条目。
 * 当前目标仍有效时，候选要达到「当前 × 1.1 + 5」并且距上次切换满 1.5 秒才会换；
 * 当前目标失效时直接换成仇恨最高者，平局取实体编号小者。
 */
export function chooseThreatTarget(table: ThreatTable, validIds: readonly number[], now: number,
  currentId: number, lastSwitchAt: number): number {
  let bestId = 0, bestThreat = -1, currentThreat = 0, currentValid = false;
  for (const id of validIds) {
    const entry = table.get(id);
    if (!entry) continue;
    const threat = decayThreat(entry, now);
    if (threat > bestThreat || (threat === bestThreat && id < bestId)) { bestId = id; bestThreat = threat; }
    if (id === currentId) { currentThreat = threat; currentValid = true; }
  }
  if (!bestId || bestId === currentId) return bestId;
  if (!currentValid) return bestId;
  if (now - lastSwitchAt < THREAT_SWITCH_MIN_MS) return currentId;
  return bestThreat >= threatThreshold(currentThreat) ? bestId : currentId;
}

/** 仇恨符文加成：各装备位的仇恨符文之和，夹到上限。不进战斗属性。 */
export function threatRuneBonus(affixes: AffixMap): number {
  let sum = 0;
  for (const list of Object.values(affixes)) for (const affix of list ?? []) {
    if (affix.kind === 'threat') sum += THREAT_RUNE_VALUES[affix.tier - 1]!;
  }
  return Math.min(THREAT_RUNE_CAP, sum);
}
