/**
 * 装备词条：随机生成、存档读取与战斗结算用的纯规则。
 * 这里不依赖物品表，物品相关的包装（readAffixes）在 items.ts 里，符文规则在 runes.ts 里。
 */
import { THREAT_RUNE_VALUES } from './threat';

export type AffixKind = 'critRate' | 'critDamage' | 'lifesteal' | 'thorns' | 'threat';
export interface Affix {
  readonly kind: AffixKind;
  readonly tier: 1 | 2 | 3;
}

export const AFFIX_KINDS: readonly AffixKind[] = ['critRate', 'critDamage', 'lifesteal', 'thorns', 'threat'];
export const RUNE_KIND_NAMES: Readonly<Record<AffixKind, string>> = {
  critRate: '锋锐', critDamage: '裂伤', lifesteal: '汲血', thorns: '棘甲', threat: '威慑',
};
/** 每种词条三个档位的数值。 */
export const AFFIX_VALUES: Readonly<Record<AffixKind, readonly [number, number, number]>> = {
  critRate: [0.02, 0.04, 0.06],
  critDamage: [0.1, 0.2, 0.3],
  lifesteal: [0.02, 0.03, 0.04],
  thorns: [0.03, 0.05, 0.07],
  threat: THREAT_RUNE_VALUES,
};
/** 汇总后的安全上限；现有装备量下到不了，只防极端叠加。仇恨不进战斗属性，上限在 threat.ts。 */
export const AFFIX_CAPS = { critRate: 0.5, critDamage: 2.5, lifesteal: 0.15, thorns: 0.3 } as const;
/** 全员自带的基础暴击。 */
export const BASE_CRIT_RATE = 0.05;
export const BASE_CRIT_DAMAGE = 1.5;
export const MAX_AFFIXES = 2;
/** 吸血单次回复不超过自身最大生命的这个比例。 */
export const LIFESTEAL_CAP_PER_HIT = 0.04;
/** 反甲单次反弹不超过自身最大生命的这个比例。 */
export const THORNS_CAP_PER_HIT = 0.05;
/** 反甲让攻击者破甲的时长。比破甲打击的 6 秒短，避免被动常驻破甲。 */
export const THORNS_ARMOR_BREAK_MS = 2_000;
/** PvP 中吸血与反甲减半。 */
export const PVP_AFFIX_FACTOR = 0.5;

export function affixValue(affix: Affix): number {
  return AFFIX_VALUES[affix.kind][affix.tier - 1]!;
}

export function sameAffixes(left: readonly Affix[] | undefined, right: readonly Affix[] | undefined): boolean {
  const a = left ?? [], b = right ?? [];
  return a.length === b.length && a.every((affix, i) => affix.kind === b[i]!.kind && affix.tier === b[i]!.tier);
}

/** 读存档或协议里的词条：非法种类、非法档位、重复与超量一律丢弃，档位夹到 maxTier。 */
export function readAffixList(value: unknown, maxTier: 1 | 2 | 3, maxCount = MAX_AFFIXES): Affix[] {
  if (!Array.isArray(value)) return [];
  const affixes: Affix[] = [];
  for (const entry of value.slice(0, Math.max(1, maxCount))) {
    const { kind, tier } = (entry ?? {}) as { kind?: unknown; tier?: unknown };
    if (!AFFIX_KINDS.includes(kind as AffixKind)) continue;
    if (tier !== 1 && tier !== 2 && tier !== 3) continue;
    if (affixes.some((affix) => affix.kind === kind)) continue;
    affixes.push({ kind: kind as AffixKind, tier: Math.min(tier, maxTier) as 1 | 2 | 3 });
  }
  return affixes;
}

/** 吸血回复量：实际造成伤害 × 比例，PvP 减半，单次不超过自身最大生命的 4%。 */
export function lifestealHeal(dealt: number, rate: number, maxHp: number, pvp: boolean): number {
  if (dealt <= 0 || rate <= 0) return 0;
  const heal = dealt * rate * (pvp ? PVP_AFFIX_FACTOR : 1);
  return Math.max(0, Math.min(Math.round(heal), Math.floor(maxHp * LIFESTEAL_CAP_PER_HIT)));
}

/** 反甲反弹量：减伤前伤害 × 比例，坚守翻倍，PvP 减半，单次不超过自身最大生命的 5%。 */
export function thornsDamage(raw: number, rate: number, maxHp: number, guard: boolean, pvp: boolean): number {
  if (raw <= 0 || rate <= 0) return 0;
  const reflect = raw * rate * (guard ? 2 : 1) * (pvp ? PVP_AFFIX_FACTOR : 1);
  return Math.max(0, Math.min(Math.round(reflect), Math.floor(maxHp * THORNS_CAP_PER_HIT)));
}
