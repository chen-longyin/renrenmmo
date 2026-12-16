import { describe, expect, it } from 'vitest';
import {
  EQUIPMENT_SETS, ARMOR_SERIES, qualifyingPieces,
  EQUIP_SLOTS,
  ITEM_IDS,
  ITEMS,
  MILITARY_SET_IDS,
  SET_PIECE_SLOTS,
  activeSetBonuses,
  equipmentDrop,
  readAffixes,
  runeSockets,
  setCounts,
  setForItem,
  seriesForLevel,
  setStatBonuses,
  setTooltipLines,
} from '../src';
import type { Equipment, ItemId, SetId } from '../src';

const gear = (set: SetId, pieces: number, extra: Equipment = {}): Equipment => ({
  ...Object.fromEntries(SET_PIECE_SLOTS.slice(0, pieces).map(slot => [slot, EQUIPMENT_SETS[set].items[slot]])),
  ...extra,
});

describe('军衔套装和职业散件', () => {
  it('二十八套各五件，物品、槽位与套装标记一一对应', () => {
    const ids = MILITARY_SET_IDS.flatMap(set => SET_PIECE_SLOTS.map(slot => EQUIPMENT_SETS[set].items[slot]));
    expect(ids).toHaveLength(140);
    expect(new Set(ids).size).toBe(140);
    for (const id of ids) {
      const item = ITEMS[id];
      expect(item.set).toBeDefined();
      expect(item.maxAffixes).toBe(1);
      expect(item.slot).toBeDefined();
      expect(SET_PIECE_SLOTS).toContain(item.slot as never);
      expect(setForItem(id)).toBe(item.set);
      expect(EQUIPMENT_SETS[item.set!].quality).toBe(item.quality);
    }
    // 武器和副手不属于任何套装，不能靠它们凑齐件数。
    expect(setForItem('blade_5')).toBeUndefined();
    expect(setForItem('shield_4')).toBeUndefined();
    expect(ITEM_IDS.filter(id => ITEMS[id].set)).toHaveLength(145);
    expect(EQUIP_SLOTS).toContain('offHand');
  });

  it('每件旧职业防具保留两个孔，不再组成套装', () => {
    const pieces = Object.values(ARMOR_SERIES).flatMap(d => Object.values(d.items));
    expect(new Set(pieces).size).toBe(120);
    for (const id of pieces) {
      expect(setForItem(id)).toBeUndefined();
      expect(runeSockets(id)).toBe(2);
    }
    for (const { items } of Object.values(ARMOR_SERIES)) {
      expect(activeSetBonuses(items)).toEqual([]);
      expect(setStatBonuses(items)).toEqual(setStatBonuses({}));
    }
  });

  it('同职业混穿的每个效果按相应件数中最低的一档结算，不能重复激活', () => {
    const mixed: Equipment = {
      head: 'mil_adventurer_7_head', chest: 'mil_adventurer_4_chest', hands: 'mil_adventurer_3_hands',
      legs: 'mil_adventurer_3_legs', feet: 'mil_adventurer_1_feet', offHand: 'shield_3',
    };
    expect(setCounts(mixed)).toMatchObject({ mil_adventurer_3: 2, mil_adventurer_7: 1 });
    expect(qualifyingPieces(mixed, 'mil_adventurer_3')).toBe(4);
    expect(activeSetBonuses(mixed)).toEqual([
      { set: 'mil_adventurer_4', pieces: 2 }, { set: 'mil_adventurer_3', pieces: 4 },
      { set: 'mil_adventurer_1', pieces: 5 },
    ]);
    expect(setStatBonuses(mixed)).toMatchObject({ lifesteal: .03, thornsMultiplier: 1 });
    expect(setTooltipLines(mixed).filter(line => line.kind === 'effect' && line.active)).toHaveLength(3);
    expect(activeSetBonuses({ ...mixed, feet: 'dragonspawn_feet' })).toHaveLength(2);
    expect(activeSetBonuses({ head: mixed.head, hands: 'mil_mage_7_hands' })).toHaveLength(0);
  });

  it('2/4/5 件效果逐级给出，提示行包含未激活说明', () => {
    const four = gear('mil_adventurer_3', 4);
    expect(activeSetBonuses(four).map(effect => effect.pieces)).toEqual([2, 4]);
    const lines = setTooltipLines(four);
    expect(lines[0]).toMatchObject({ set: 'mil_adventurer_3', pieces: 4, active: false, kind: 'header' });
    expect(lines.filter(line => line.kind === 'effect')).toHaveLength(3);
    expect(lines.filter(line => line.active)).toHaveLength(2);
    expect(setTooltipLines({}).filter(line => line.kind === 'header')).toHaveLength(0);
  });

  it('可并入属性面板的被动只在达到件数后生效', () => {
    expect(setStatBonuses(gear('mil_adventurer_4', 1))).toEqual({
      armorMultiplier: 1, regen: 0, critRate: 0, lifesteal: 0, thornsMultiplier: 1,
      mage: { spellPower: 0, spellCritRate: 0, spellCritDamage: 0, manaRegen: 0, manaPotionBonus: 0, burstPower: 0 },
    });
    expect(setStatBonuses(gear('mil_adventurer_4', 2)).lifesteal).toBeCloseTo(.03);
    expect(setStatBonuses(gear('mil_adventurer_4', 4)).thornsMultiplier).toBe(1.5);
    expect(setStatBonuses(gear('mil_adventurer_4', 5)).thornsMultiplier).toBe(1.5);
    expect(setStatBonuses(gear('mil_mage_1', 2)).mage.burstPower).toBeCloseTo(.1);
    expect(setStatBonuses(gear('mil_mage_3', 2)).armorMultiplier).toBeCloseTo(1.12);
    expect(setStatBonuses(gear('mil_mage_4', 2)).mage.spellPower).toBeCloseTo(.06);
  });

  it('等级边界对应十二档，30 级以后没有散件', () => {
    expect([1, 4, 5, 9, 10, 14, 15, 19, 20, 24, 25, 30].map(level => seriesForLevel(level))).toEqual([
      'pioneer', 'pioneer', 'garrison', 'garrison', 'windstalker', 'windstalker',
      'breaker', 'breaker', 'oathkeeper', 'oathkeeper', 'dragonspawn', 'dragonspawn',
    ]);
    expect([1, 4, 5, 9, 10, 14, 15, 19, 20, 24, 25, 30].map(level => seriesForLevel(level, 'mage'))).toEqual([
      'firststar', 'firststar', 'frostwhisper', 'frostwhisper', 'firefly', 'firefly',
      'riftweaver', 'riftweaver', 'moonveil', 'moonveil', 'sundrake', 'sundrake',
    ]);
    expect(seriesForLevel(31)).toBeNull();
    expect(seriesForLevel(0)).toBe('pioneer');
    expect(seriesForLevel(31, 'mage')).toBeNull();
  });

  it('军装只有一个镶嵌槽，普通装备有两个', () => {
    expect(runeSockets('mil_adventurer_4_head')).toBe(1);
    expect(runeSockets('blade_5')).toBe(2);
    const input = [
      { kind: 'critRate', tier: 1 },
      { kind: 'thorns', tier: 2 },
    ];
    expect(readAffixes(input, 'dragonspawn_head')).toEqual(input);
    expect(readAffixes(input, 'mil_adventurer_4_head')).toEqual([{ kind: 'critRate', tier: 1 }]);
  });

  it('散件使用独立随机源，按当前怪物等级段选部位', () => {
    const level = 12;
    const plain = equipmentDrop(level, () => 0, () => 1);
    expect(plain).not.toBeNull();
    expect(ITEMS[plain!].slot).toBeDefined();
    expect(ITEMS[plain!].set).toBeUndefined();
    const setItem = equipmentDrop(level, () => 0, () => 0);
    expect(setItem).toBe('windstalker_head');
    const mageSetItem = equipmentDrop(level, () => 0, () => 0, 'mage');
    expect(mageSetItem).toBe('firefly_head');
    const noSet = equipmentDrop(31, () => 0, () => 0);
    expect(noSet).toBeNull();
  });

  it('法师六档散件按等级段复用同一组掉率，默认调用仍走战士池', () => {
    const seq = (...values: number[]) => {
      let index = 0;
      return () => values[Math.min(index++, values.length - 1)]!;
    };
    expect(equipmentDrop(1, () => 0.999, seq(0.399, 0), 'mage')).toBe('firststar_head');
    expect(equipmentDrop(1, () => 0.999, seq(0.401, 0), 'mage')).toBeNull();
    expect(equipmentDrop(5, () => 0.999, seq(0.299, 0), 'mage')).toBe('frostwhisper_head');
    expect(equipmentDrop(10, () => 0.999, seq(0.159, 0), 'mage')).toBe('firefly_head');
    expect(equipmentDrop(15, () => 0.999, seq(0.059, 0), 'mage')).toBe('riftweaver_head');
    expect(equipmentDrop(20, () => 0.999, seq(0.019, 0), 'mage')).toBe('moonveil_head');
    expect(equipmentDrop(25, () => 0.999, seq(0.01499, 0), 'mage')).toBe('sundrake_head');
    expect(equipmentDrop(30, () => 0.999, seq(0.015, 0), 'mage')).toBeNull();
    expect(equipmentDrop(12, () => 0.999, seq(0.159, 0))).toBe('windstalker_head');
  });

  it('一、二阶通用装备池按职业过滤掉对方的散件', () => {
    const samples = (classId: 'adventurer' | 'mage') => {
      const items: ItemId[] = [];
      const seq = (a: number, b: number) => {
        let n = 0;
        return () => (n++ === 0 ? a : b);
      };
      for (let i = 0; i < 200; i++) {
        const item = equipmentDrop(1, seq(0.05, (i + .5) / 200), () => 1, classId);
        if (item) items.push(item);
      }
      return items;
    };
    expect(samples('mage').filter((id) => ITEMS[id].series === 'pioneer')).toHaveLength(0);
    expect(samples('adventurer').filter((id) => ITEMS[id].series === 'firststar')).toHaveLength(0);
  });

  it('六档散件按等级段使用固定掉率，命中后五个部位等概率', () => {
    const seq = (...values: number[]) => {
      let index = 0;
      return () => values[Math.min(index++, values.length - 1)]!;
    };
    // 拓荒者 1–4 级 40%，5 级起换成守备军 30%。
    expect(equipmentDrop(1, () => 0.999, seq(0.399, 0))).toBe('pioneer_head');
    expect(equipmentDrop(1, () => 0.999, seq(0.401, 0))).toBeNull();
    expect(equipmentDrop(4, () => 0.999, seq(0.399, 0))).toBe('pioneer_head');
    expect(equipmentDrop(5, () => 0.999, seq(0.299, 0))).toBe('garrison_head');
    expect(equipmentDrop(5, () => 0.999, seq(0.301, 0))).toBeNull();
    expect(equipmentDrop(9, () => 0.999, seq(0.299, 0))).toBe('garrison_head');
    // 10–14 级猎风者 16%，15–19 级破军者 6%。
    expect(equipmentDrop(10, () => 0.999, seq(0.159, 0))).toBe('windstalker_head');
    expect(equipmentDrop(10, () => 0.999, seq(0.161, 0))).toBeNull();
    expect(equipmentDrop(14, () => 0.999, seq(0.159, 0))).toBe('windstalker_head');
    expect(equipmentDrop(15, () => 0.999, seq(0.059, 0))).toBe('breaker_head');
    expect(equipmentDrop(15, () => 0.999, seq(0.061, 0))).toBeNull();
    expect(equipmentDrop(19, () => 0.999, seq(0.059, 0))).toBe('breaker_head');
    // 20–24 级守誓者 2%，25–30 级龙裔 1.5%。
    expect(equipmentDrop(20, () => 0.999, seq(0.019, 0))).toBe('oathkeeper_head');
    expect(equipmentDrop(20, () => 0.999, seq(0.021, 0))).toBeNull();
    expect(equipmentDrop(24, () => 0.999, seq(0.019, 0))).toBe('oathkeeper_head');
    expect(equipmentDrop(25, () => 0.999, seq(0.01499, 0))).toBe('dragonspawn_head');
    expect(equipmentDrop(25, () => 0.999, seq(0.015, 0))).toBeNull();
    expect(equipmentDrop(30, () => 0.999, seq(0.01499, 0.99))).toBe('dragonspawn_feet');
  });
});
