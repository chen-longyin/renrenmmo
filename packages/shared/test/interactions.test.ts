import { describe, expect, it } from 'vitest';
import { BAG_SIZE, ITEMS } from '../src/items';
import { CHESTS, chestRewards } from '../src/interactions';
import { enhanceChance, enhanceCost, prepareEnhance } from '../src/enhance';
import type { Bag } from '../src/bag';

describe('营地交互规则', () => {
  it('三档宝箱奖励范围与钥匙概率边界正确', () => {
    for (const kind of ['supply', 'iron', 'treasure'] as const) {
      const low = chestRewards(kind, () => 0);
      const high = chestRewards(kind, () => 0.999999);
      expect(low[0].count).toBe({ supply: 10, iron: 30, treasure: 80 }[kind]);
      expect(high[0].count).toBe({ supply: 20, iron: 50, treasure: 120 }[kind]);
      expect(high.some((r) => r.item === 'iron_key' || r.item === 'gold_key')).toBe(false);
      expect(CHESTS[kind].cooldownMs).toBeGreaterThan(0);
    }
    expect(chestRewards('supply', () => 0.25).some((r) => r.item === 'iron_key')).toBe(false);
    expect(chestRewards('iron', () => 0.2).some((r) => r.item === 'gold_key')).toBe(false);
    expect(chestRewards('treasure', () => 0).filter((r) => ITEMS[r.item].series)).toHaveLength(2);
    expect(chestRewards('treasure', () => 0.999999).filter((r) => ITEMS[r.item].series)).toHaveLength(1);
  });
});

describe('铁匠强化', () => {
  const bag = (): Bag => ({ gold: 1000, slots: [{ item: 'blade_1', count: 1 }, { item: 'whetstone', count: 2 }] });

  it('成功率逐级递减，+9 到 +10 为 10%，成本只收金币', () => {
    expect(enhanceChance(1)).toBe(1);
    expect(enhanceChance(10)).toBe(.10);
    expect(enhanceCost('blade_1', 1)).toBe(2);
    expect(enhanceCost('blade_2', 10)).toBe(60);
  });

  it('成功提升一级并扣金币，其他格子和材料不变', () => {
    const before = bag();
    const result = prepareEnhance(before, 0, 'blade_1', 1, () => 0);
    expect(typeof result).not.toBe('string');
    if (typeof result === 'string') return;
    expect(result.success).toBe(true);
    expect(result.bag.slots[0]).toEqual({ item: 'blade_1', count: 1, enhance: 1 });
    expect(result.bag.slots[1]).toEqual({ item: 'whetstone', count: 2 });
    expect(result.bag.gold).toBe(998);
    expect(before).toEqual(bag());
  });

  it('失败按 50% 降一级或保持，不破碎', () => {
    const start: Bag = { gold: 1000, slots: [{ item: 'blade_1', count: 1, enhance: 2 }] };
    let downRolls = 0;
    const down = prepareEnhance(start, 0, 'blade_1', 3, () => (downRolls++ === 0 ? .999 : .1));
    let rolls = 0;
    const keep = prepareEnhance(start, 0, 'blade_1', 3, () => (rolls++ === 0 ? .999 : .9));
    if (typeof down === 'string' || typeof keep === 'string') throw new Error('强化应当可以失败');
    expect(down.success).toBe(false);
    expect(down.bag.slots[0]).toEqual({ item: 'blade_1', count: 1, enhance: 1 });
    expect(keep.downgraded).toBe(false);
  });

  it('只能逐级强化，满级、金币不足和原格不符都拒绝且不扣物', () => {
    const start = bag();
    expect(prepareEnhance(start, 0, 'blade_1', 2, () => 0)).toBe('target');
    expect(prepareEnhance({ ...start, gold: 1 }, 0, 'blade_1', 1, () => 0)).toBe('gold');
    expect(prepareEnhance(start, 1, 'blade_1', 1, () => 0)).toBe('item');
    expect(prepareEnhance({ ...start, slots: [{ item: 'blade_1', count: 1, enhance: 10 }] }, 0, 'blade_1', 10, () => 0)).toBe('max');
    expect(prepareEnhance(start, BAG_SIZE, 'blade_1', 1, () => 0)).toBe('invalid');
    expect(start).toEqual(bag());
  });
});
