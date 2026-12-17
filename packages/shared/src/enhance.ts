import {
  ENHANCE_DOWNGRADE_CHANCE,
  ENHANCE_EARLY_MAX,
  ENHANCE_GOLD_PER_TIER,
  ENHANCE_MAX,
  ENHANCE_SUCCESS_BY_TARGET,
} from './constants';
import { BAG_SIZE, ITEMS, sanitizeEnhance } from './items';
import type { EnhanceMap, Equipment, EquipSlot, ItemId } from './items';
import { takeFromBag, cloneSlots } from './bag';
import type { Bag } from './bag';

export type { EnhanceMap };
export { sanitizeEnhance };

export const ENHANCE_ERRORS = {
  invalid: '强化请求无效。',
  item: '这件物品不能强化。',
  ingots: '锻铁锭不足。',
  max: '已经强化到 +10 了。',
  target: '只能逐级强化，请先完成下一级。',
  gold: '金币不足。',
  range: '请到本村铁匠身边强化。',
  combat: '战斗中不能强化，请先脱战并站定。',
  busy: '上一笔操作还在确认，请稍候。',
} as const;
export type EnhanceProblem = keyof typeof ENHANCE_ERRORS;

/** 只保留当前实际穿戴部位上的强化等级。 */
export function readEnhanceMap(value: unknown, gear: Equipment): EnhanceMap {
  const map: EnhanceMap = {};
  if (!value || typeof value !== 'object') return map;
  for (const slot of Object.keys(gear) as EquipSlot[]) {
    if (!gear[slot]) continue;
    const level = sanitizeEnhance((value as Record<string, unknown>)[slot]);
    if (level) map[slot] = level;
  }
  return map;
}

export function enhanceChance(target: number): number {
  return Number.isSafeInteger(target) && target >= 1 && target <= ENHANCE_MAX
    ? ENHANCE_SUCCESS_BY_TARGET[target - 1]!
    : 0;
}

/** 失败时固定 50% 降 1 级、50% 保持；+0 不会再降。 */
export function enhanceFailDownChance(target: number): number {
  const chance = enhanceChance(target);
  if (!chance || chance >= 1) return 0;
  return (1 - chance) * ENHANCE_DOWNGRADE_CHANCE;
}

export function enhanceKeepChance(target: number): number {
  const chance = enhanceChance(target);
  if (!chance || chance >= 1) return 0;
  return (1 - chance) * (1 - ENHANCE_DOWNGRADE_CHANCE);
}

export function enhanceCost(item: ItemId, target: number): number {
  if (!Number.isSafeInteger(target) || target < 1 || target > ENHANCE_MAX) return 0;
  const def = ITEMS[item];
  const tier = def?.set && def.set !== 'scavenger' ? 6 : def?.tier ?? 1;
  return ENHANCE_GOLD_PER_TIER[target <= ENHANCE_EARLY_MAX ? 0 : 1] * Math.max(1, tier) * target;
}

export function enhanceName(name: string, level: number): string {
  return level > 0 ? `${name} +${Math.min(ENHANCE_MAX, level)}` : name;
}

export function itemLabel(item: ItemId, level = 0): string {
  return enhanceName(ITEMS[item]?.name ?? item, level);
}

export const INGOT_COSTS = [1, 2, 3, 5, 7, 14, 24, 44, 120, 420] as const;
export function ingotCost(item: ItemId, target: number): number {
  const base = INGOT_COSTS[target - 1];
  return ITEMS[item].weapon && base ? Math.ceil(base * ITEMS[item].tier / 7) : 0;
}
export interface EnhanceRoll {
  ingots?: number;
  bag: Bag;
  from: number;
  to: number;
  success: boolean;
  downgraded: boolean;
  gold: number;
}

/**
 * 在背包副本上完成整笔强化。随机顺序固定为「成功率 → 失败降级」，
 * 数据库重试时沿用已经算好的结果。距离、职业、战斗状态由世界层再校验。
 */
export function prepareEnhance(
  bag: Bag,
  index: number,
  expected: ItemId,
  target: number,
  random: () => number = Math.random,
  mode: 'gold' | 'ingot' = 'gold',
): EnhanceRoll | EnhanceProblem {
  if (!Number.isSafeInteger(index) || index < 0 || index >= BAG_SIZE) return 'invalid';
  const stack = bag.slots[index];
  if (!stack || stack.item !== expected || stack.count !== 1) return 'item';
  if (!ITEMS[expected]?.slot) return 'item';
  const from = sanitizeEnhance(stack.enhance);
  if (from >= ENHANCE_MAX) return 'max';
  if (!Number.isSafeInteger(target) || target !== from + 1 || target > ENHANCE_MAX) return 'target';
  if (mode === 'ingot') {
    const ingots = ingotCost(expected, target);
    if (!ingots) return 'item';
    const next = { ...bag, slots: cloneSlots(bag.slots) };
    if (!takeFromBag(next, 'forge_ingot', ingots)) return 'ingots';
    next.slots[index]!.enhance = target;
    return { bag: next, from, to: target, success: true, downgraded: false, gold: 0, ingots };
  }
  const gold = enhanceCost(expected, target);
  if (bag.gold < gold) return 'gold';
  const success = enhanceChance(target) >= 1 || random() < enhanceChance(target);
  const downgraded = !success && target > 1 && random() < ENHANCE_DOWNGRADE_CHANCE;
  const to = success ? target : downgraded ? Math.max(0, from - 1) : from;
  const slots = cloneSlots(bag.slots);
  const next = {
    item: stack.item, ...(stack.gem && { gem: stack.gem }),
    count: 1,
    ...(stack.affixes?.length ? { affixes: [...stack.affixes] } : {}),
    ...(to > 0 ? { enhance: to } : {}),
  };
  slots[index] = next;
  return { bag: { ...bag, gold: bag.gold - gold, slots }, from, to, success, downgraded, gold };
}
