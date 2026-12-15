import { describe, expect, it } from 'vitest';
import {
  AFFIX_CAPS, affixValue, BASE_CRIT_DAMAGE, BASE_CRIT_RATE, combatStats, equipFromBag, lifestealHeal,
  MAX_AFFIXES, putInBag, readAffixes, readBag, sameAffixes, sortBag, takeStackFromBag, thornsDamage,
  unequipToBag,
} from '../src';
import type { Affix, AffixMap, Bag, Equipment } from '../src';

describe('词条读取', () => {
  it('读取时丢弃非法种类、非法档位、重复与超量，并按品质夹档', () => {
    expect(readAffixes(undefined, 'blade_5')).toEqual([]);
    expect(readAffixes('critRate', 'blade_5')).toEqual([]);
    expect(readAffixes([{ kind: 'nope', tier: 1 }], 'blade_5')).toEqual([]);
    expect(readAffixes([{ kind: 'critRate', tier: 4 }], 'blade_5')).toEqual([]);
    expect(readAffixes([{ kind: 'critRate', tier: 3 }, { kind: 'critRate', tier: 1 }], 'blade_5'))
      .toEqual([{ kind: 'critRate', tier: 3 }]);
    expect(readAffixes([
      { kind: 'critRate', tier: 1 }, { kind: 'critDamage', tier: 1 }, { kind: 'thorns', tier: 1 },
    ], 'blade_5')).toHaveLength(MAX_AFFIXES);
    // 普通装备最多 1 档：存档里越界的档位按上限夹住。
    expect(readAffixes([{ kind: 'critRate', tier: 3 }], 'blade_1')).toEqual([{ kind: 'critRate', tier: 1 }]);
    expect(readAffixes([{ kind: 'critRate', tier: 1 }], 'potion')).toEqual([]);
  });

  it('词条数值与比较', () => {
    expect(affixValue({ kind: 'critRate', tier: 2 })).toBe(0.04);
    expect(affixValue({ kind: 'thorns', tier: 3 })).toBe(0.07);
    expect(sameAffixes([{ kind: 'thorns', tier: 1 }], [{ kind: 'thorns', tier: 1 }])).toBe(true);
    expect(sameAffixes([{ kind: 'thorns', tier: 1 }], [{ kind: 'thorns', tier: 2 }])).toBe(false);
    expect(sameAffixes(undefined, [])).toBe(true);
  });
});

describe('战斗属性聚合', () => {
  it('全员自带 5% 暴击与 150% 暴击伤害，词条叠加后按上限夹取', () => {
    expect(combatStats({})).toMatchObject({
      critRate: BASE_CRIT_RATE, critDamage: BASE_CRIT_DAMAGE, lifesteal: 0, thorns: 0,
    });
    const affixes: AffixMap = {
      mainHand: [{ kind: 'critRate', tier: 3 }, { kind: 'lifesteal', tier: 2 }],
      chest: [{ kind: 'critDamage', tier: 3 }, { kind: 'thorns', tier: 3 }],
    };
    expect(combatStats({ mainHand: 'blade_5', chest: 'plate_chest_2' }, affixes)).toMatchObject({
      critRate: 0.11, critDamage: 1.8, lifesteal: 0.03, thorns: 0.07,
    });
    const stacked: AffixMap = {};
    for (const slot of ['head', 'chest', 'hands', 'legs', 'feet', 'offHand', 'mainHand'] as const) {
      stacked[slot] = [{ kind: 'critRate', tier: 3 }, { kind: 'thorns', tier: 3 }];
    }
    const capped = combatStats({
      head: 'plate_head_2', chest: 'plate_chest_2', hands: 'plate_hands_2', legs: 'plate_legs_2',
      feet: 'plate_feet_2', offHand: 'shield_2', mainHand: 'blade_5',
    }, stacked);
    // 七个槽位各一条三档：暴击率 0.47 还没到上限，反甲 0.49 被夹到 0.3。
    expect(capped.critRate).toBe(0.47);
    expect(capped.thorns).toBe(AFFIX_CAPS.thorns);
  });

  it('没有装备的槽位不带词条', () => {
    expect(combatStats({ mainHand: 'blade_5' }, { chest: [{ kind: 'thorns', tier: 3 }] }).thorns).toBe(0);
  });
});

describe('吸血与反甲结算', () => {
  it('吸血按实际伤害比例回复，单次不超过最大生命的 4%，PvP 减半', () => {
    expect(lifestealHeal(200, 0.04, 1000, false)).toBe(8);
    expect(lifestealHeal(200, 0.04, 1000, true)).toBe(4);
    expect(lifestealHeal(5000, 0.04, 1000, false)).toBe(40);
    expect(lifestealHeal(200, 0, 1000, false)).toBe(0);
    expect(lifestealHeal(0, 0.04, 1000, false)).toBe(0);
  });

  it('反甲按减伤前伤害反弹，坚守翻倍，PvP 减半，单次不超过最大生命的 5%', () => {
    expect(thornsDamage(100, 0.1, 1000, false, false)).toBe(10);
    expect(thornsDamage(100, 0.1, 1000, true, false)).toBe(20);
    expect(thornsDamage(100, 0.1, 1000, false, true)).toBe(5);
    expect(thornsDamage(100, 0.1, 1000, true, true)).toBe(10);
    expect(thornsDamage(5000, 0.1, 1000, false, false)).toBe(50);
    expect(thornsDamage(100, 0, 1000, true, false)).toBe(0);
  });
});

describe('词条随装备搬运', () => {
  const affix = (kind: Affix['kind'], tier: Affix['tier'] = 1): Affix => ({ kind, tier });

  it('背包格子的词条进出装备位都不丢', () => {
    const bag: Bag = { gold: 0, slots: [{ item: 'blade_5', count: 1, affixes: [affix('critRate', 2)] }, null] };
    const gear: Equipment = {};
    const affixes: AffixMap = {};
    expect(equipFromBag(bag, gear, affixes, 'blade_5', 0)).toBe(true);
    expect(affixes.mainHand).toEqual([affix('critRate', 2)]);
    expect(bag.slots[0]).toBeNull();
    expect(unequipToBag(bag, gear, affixes, 'mainHand')).toBe(true);
    expect(affixes.mainHand).toBeUndefined();
    expect(bag.slots[0]).toEqual({ item: 'blade_5', count: 1, affixes: [affix('critRate', 2)] });
  });

  it('换上带词条的装备时，被替下的装备连同词条回到原格', () => {
    const bag: Bag = { gold: 0, slots: [{ item: 'blade_5', count: 1, affixes: [affix('lifesteal')] }] };
    const gear: Equipment = { mainHand: 'blade_4' };
    const affixes: AffixMap = { mainHand: [affix('critDamage', 3)] };
    expect(equipFromBag(bag, gear, affixes, 'blade_5', 0)).toBe(true);
    expect(gear.mainHand).toBe('blade_5');
    expect(affixes.mainHand).toEqual([affix('lifesteal')]);
    expect(bag.slots[0]).toEqual({ item: 'blade_4', count: 1, affixes: [affix('critDamage', 3)] });
  });

  it('同款同强化时只交换符文不同的那一格，完全相同则保持原状', () => {
    const bag: Bag = { gold: 0, slots: [
      { item: 'mage_staff_1', count: 1, enhance: 4, affixes: [affix('critRate')] },
      { item: 'mage_staff_1', count: 1, enhance: 4, affixes: [affix('lifesteal')] },
    ] };
    const gear: Equipment = { mainHand: 'mage_staff_1' };
    const affixes: AffixMap = { mainHand: [affix('critRate')] };
    const enhance = { mainHand: 4 };
    expect(equipFromBag(bag, gear, affixes, 'mage_staff_1', 0, enhance)).toBe(false);
    expect(equipFromBag(bag, gear, affixes, 'mage_staff_1', 1, enhance)).toBe(true);
    expect(affixes.mainHand).toEqual([affix('lifesteal')]);
    expect(enhance.mainHand).toBe(4);
    expect(bag.slots[0]).toEqual({ item: 'mage_staff_1', count: 1, enhance: 4, affixes: [affix('critRate')] });
    expect(bag.slots[1]).toEqual(bag.slots[0]);
  });

  it('手枪与盾互斥时，被替下的词条一起回背包', () => {
    const bag: Bag = { gold: 0, slots: [{ item: 'pistol_5', count: 1, affixes: [affix('critRate')] }, null] };
    const gear: Equipment = { mainHand: 'blade_5', offHand: 'shield_3' };
    const affixes: AffixMap = { mainHand: [affix('lifesteal')], offHand: [affix('thorns', 2)] };
    expect(equipFromBag(bag, gear, affixes, 'pistol_5', 0)).toBe(true);
    expect(gear.offHand).toBeUndefined();
    expect(affixes.offHand).toBeUndefined();
    expect(affixes.mainHand).toEqual([affix('critRate')]);
    expect(bag.slots[1]).toEqual({ item: 'shield_3', count: 1, affixes: [affix('thorns', 2)] });
  });

  it('整理背包不会合并带词条的装备，也不会丢词条', () => {
    const bag: Bag = { gold: 0, slots: [
      { item: 'axe_2', count: 1, affixes: [affix('lifesteal')] },
      { item: 'axe_2', count: 1, affixes: [affix('lifesteal')] },
      { item: 'axe_2', count: 1 },
      null,
    ] };
    sortBag(bag);
    const stacks = bag.slots.filter((stack) => stack?.item === 'axe_2');
    expect(stacks).toHaveLength(3);
    expect(stacks.filter((stack) => stack?.affixes?.length)).toHaveLength(2);
    expect(bag.slots.every((stack) => !stack || stack.count === 1)).toBe(true);
  });

  it('整格取出与读档都保留词条', () => {
    const bag: Bag = { gold: 0, slots: [{ item: 'blade_5', count: 1, affixes: [affix('critRate', 3)] }, null] };
    expect(takeStackFromBag(bag, 0)).toEqual({ item: 'blade_5', count: 1, affixes: [affix('critRate', 3)] });
    expect(bag.slots[0]).toBeNull();
    expect(takeStackFromBag(bag, 1)).toBeNull();
    const restored = readBag({}, [{ item: 'blade_5', count: 1, affixes: [{ kind: 'critRate', tier: 3 }] }]);
    expect(restored.slots[0]).toEqual({ item: 'blade_5', count: 1, affixes: [affix('critRate', 3)] });
    expect(readBag({ blade_5: 1 }).slots[0]).toEqual({ item: 'blade_5', count: 1 });
  });

  it('带词条的装备不会和同名装备合并', () => {
    const bag: Bag = { gold: 0, slots: [{ item: 'blade_5', count: 1, affixes: [affix('critRate')] }] };
    expect(putInBag(bag, 'blade_5', 1)).toBe(1);
    expect(bag.slots.filter((stack) => stack?.item === 'blade_5')).toHaveLength(2);
    expect(putInBag(bag, 'blade_5', 1, [affix('critRate')])).toBe(1);
    expect(bag.slots.filter((stack) => stack?.item === 'blade_5')).toHaveLength(3);
    // 词条装备必须一格一件：数量超过 1 或物品不是装备都放不进去。
    expect(putInBag(bag, 'blade_5', 2, [affix('critRate')])).toBe(0);
    expect(putInBag(bag, 'potion', 1, [affix('critRate')])).toBe(0);
  });
});
