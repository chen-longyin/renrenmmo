import { describe, expect, it } from 'vitest';
import {
  BAG_SIZE, bagTotals, carriedItems, equipmentWithItem, isTwoHandedMelee, ITEM_IDS, ITEMS,
  prepareEquipFromBag, readEquipment,
} from '../src/index';
import type { AffixMap, Bag, Equipment } from '../src/index';

describe('双手斧锤与盾牌', () => {
  it('战士三系近战均占双手，骑士单手武器可带盾', () => {
    expect(ITEM_IDS.filter(id => isTwoHandedMelee(ITEMS[id])).sort()).toEqual([
      'axe_1', 'axe_2', 'axe_3', 'axe_4', 'axe_5', 'axe_6', 'axe_7',
      'blade_1','blade_2','blade_3','blade_4','blade_5','blade_6','blade_7',
      'dawn_blade', 'dragon_axe', 'dragon_blade', 'dragon_hammer', 'hammer_1',
      'hammer_2', 'hammer_3', 'hammer_4', 'hammer_5', 'hammer_6', 'hammer_7',
    ]);
    for (const mainHand of ['sword', 'knight_blade_1','knight_hammer_7','dragon_mace'] as const)
      expect(equipmentWithItem({ offHand: 'shield_1' }, mainHand)).toEqual({ mainHand, offHand: 'shield_1' });
  });

  it('旧档保留已穿组合，换其他部位不影响，重新换主副手才互斥', () => {
    const old = { mainHand: 'dragon_hammer', offHand: 'dragon_shield' } as const;
    const saved = readEquipment(old);
    expect(saved).toEqual(old);
    expect(equipmentWithItem(saved, 'cloth_chest_1')).toEqual({ ...old, chest: 'cloth_chest_1' });
    expect(equipmentWithItem(saved, 'hammer_2')).toEqual({ mainHand: 'hammer_2' });
    expect(equipmentWithItem(saved, 'shield_1')).toEqual({ offHand: 'shield_1' });
  });

  it('背包放不下整笔拒绝，双向换装归还被替下装备的强化和符文', () => {
    const gear: Equipment = { mainHand: 'blade_5', offHand: 'shield_3' };
    const affixes: AffixMap = { offHand: [{ kind: 'thorns', tier: 2 }] };
    const enhance = { mainHand: 5, offHand: 6 };
    const axe = { item: 'axe_6', count: 1, enhance: 8, affixes: [{ kind: 'critRate', tier: 2 } as const] } as const;
    const bag: Bag = { gold: 20, slots: Array.from({ length: BAG_SIZE }, () => ({ item: 'sword', count: 1 })) };
    bag.slots[0] = { ...axe, affixes: [...axe.affixes] };
    const before = JSON.parse(JSON.stringify({ bag, gear, affixes, enhance }));
    expect(prepareEquipFromBag(bag, gear, affixes, axe.item, 0, enhance)).toBeNull();
    expect({ bag, gear, affixes, enhance }).toEqual(before);
    bag.slots[1] = null;
    const equipped = prepareEquipFromBag(bag, gear, affixes, axe.item, 0, enhance)!;
    expect(equipped.equipment).toEqual({ mainHand: 'axe_6' });
    expect(equipped.enhance).toEqual({ mainHand: 8 });
    expect(equipped.affixes).toEqual({ mainHand: axe.affixes });
    expect(equipped.bag.slots.slice(0, 2)).toEqual([{ item: 'blade_5', count: 1, enhance: 5 },
      { item: 'shield_3', count: 1, enhance: 6, affixes: affixes.offHand }]);
    const back = prepareEquipFromBag(equipped.bag, equipped.equipment, equipped.affixes, 'shield_3', 1, equipped.enhance)!;
    expect(back.equipment).toEqual({ offHand: 'shield_3' });
    expect(back.enhance).toEqual({ offHand: 6 });
    expect(back.affixes).toEqual(affixes);
    expect(back.bag.slots[1]).toEqual(axe);
    expect(carriedItems(bagTotals(back.bag), back.equipment)).toEqual(carriedItems(bagTotals(bag), gear));
  });
});
