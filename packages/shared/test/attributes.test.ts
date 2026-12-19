import { describe, expect, it } from 'vitest';
import {
  allocationProblem, attributeCount, attributeIncreaseProblem, attributeStats, BASE_ATTRIBUTES, CHARACTER_CLASSES, decodeClientMsg,
  EMPTY_ALLOCATION, equipmentAttributes, ITEM_IDS, ITEMS, MAX_DEXTERITY, MAX_LEVEL, maxMana, monsterHitPercent, playerMaxHp, readMana,
  SHIELD_TIERS, ARMOR_SERIES, seriesForLevel,
} from '../src/index';
import type { CharacterClass, ItemId } from '../src/index';

describe('穿戴固定属性', () => {
  it('每件装备都有正整数加成，只有法师装备增加智慧，材料和补给不加点', () => {
    for (const id of ITEM_IDS) {
      const { slot, attributes, classOnly } = ITEMS[id];
      if (!slot) {
        expect(attributes, id).toBeUndefined();
        continue;
      }
      expect(attributes, id).toBeDefined();
      expect(Object.values(attributes!).every(n => Number.isSafeInteger(n) && n >= 0), id).toBe(true);
      expect(attributeCount(attributes!), id).toBeGreaterThan(0);
      if (classOnly !== 'mage') expect(attributes!.intelligence, id).toBe(0);
    }
  });

  it('按实际穿戴等级成长，骑士双槽从十级起与同档双手武器预算一致', () => {
    for (const n of [1, 2, 3, 4, 5, 6, 7] as const) {
      const warrior = ITEMS[`blade_${n}`].attributes!.strength;
      const knight = ITEMS[`knight_blade_${n}`].attributes!.strength + ITEMS[SHIELD_TIERS[n - 1]!].attributes!.strength;
      expect(knight).toBe(Math.max(2, warrior));
      expect(ITEMS[`bow_${n}`].attributes!.dexterity).toBe(warrior);
      expect(ITEMS[`mage_staff_${n}`].attributes!.intelligence).toBe(warrior);
    }
    expect(ITEMS.dragon_mace.attributes!.strength + ITEMS.dragon_shield.attributes!.strength)
      .toBe(ITEMS.dragon_blade.attributes!.strength);
    expect(ITEMS.mail_chest_4.attributes!.strength).toBe(2);
    expect(ITEMS.dragon_mail.attributes!.strength).toBe(3);
  });

  it('满级散件总预算相同，装备不消耗永久点，敏捷和宝石共用上限', () => {
    const mains: Record<CharacterClass, ItemId> = {
      adventurer: 'blade_7', knight: 'knight_blade_7', mage: 'mage_staff_7', archer: 'bow_7',
    };
    for (const role of CHARACTER_CLASSES) {
      const gear = { ...ARMOR_SERIES[seriesForLevel(30, role)!].items, mainHand: mains[role],
        ...(role === 'knight' && { offHand: 'shield_5' as const }) };
      const bonus = equipmentAttributes(role, EMPTY_ALLOCATION, gear);
      expect(attributeCount(bonus), role).toBe(11);
      expect(attributeStats(role, 30, EMPTY_ALLOCATION, bonus).remaining).toBe(29);
    }
    const permanent = { ...EMPTY_ALLOCATION, dexterity: 7 };
    expect(equipmentAttributes('archer', permanent, { mainHand: 'bow_7' }, 'gem_green_3').dexterity).toBe(5);
    expect(equipmentAttributes('mage', permanent, { mainHand: 'mage_staff_7' }, 'gem_blue_3').intelligence).toBe(7);
    expect(equipmentAttributes('mage', permanent, {}, 'gem_blue_3').intelligence).toBe(0);
  });
});

describe('永久属性', () => {
  it('四职业初值总和相同，老角色按等级补点，生命和法力不重复加成', () => {
    for (const id of CHARACTER_CLASSES) {
      const base = BASE_ATTRIBUTES[id];
      expect(base.strength + base.dexterity + base.intelligence).toBe(29);
      for (let level = 1; level <= MAX_LEVEL; level++) {
        const initial = attributeStats(id, level, EMPTY_ALLOCATION);
        expect(initial).toEqual({ total: base, remaining: level - 1, accuracy: base.dexterity * 6,
          maxHp: playerMaxHp(level, id), maxMana: maxMana(id, level) });
        const cap = Math.min(MAX_DEXTERITY - base.dexterity, level - 1);
        const spent = { strength: level - 1 - cap, dexterity: cap, intelligence: 0 };
        expect(allocationProblem(id, level, spent)).toBeUndefined();
        expect(attributeStats(id, level, spent).remaining).toBe(0);
        expect(allocationProblem(id, level, { ...spent, strength: spent.strength + 1 })).toBeTruthy();
      }
    }
  });

  it('每点力量和智慧只给相应上限加 2，读档保留新增上限内的小数法力', () => {
    const points = { strength: 14, intelligence: 15, dexterity: 0 };
    expect(attributeStats('mage', 30, points)).toMatchObject({ maxHp: 157, maxMana: 217, remaining: 0 });
    expect(readMana(216.75, 'mage', 30, points)).toBe(216.75);
    expect(readMana(218, 'mage', 30, points)).toBe(217);
    expect(playerMaxHp(30, 'knight', { ...points, strength: 29 })).toBe(256);
    expect(maxMana('archer', 30, points)).toBe(0);
  });

  it('各项只能增加，拒绝交换、无收益的智慧与超出 27 的敏捷', () => {
    const current = { strength: 3, dexterity: 11, intelligence: 0, revision: 2 };
    const problem = (strength: number, dexterity: number, intelligence = 0) =>
      attributeIncreaseProblem('archer', 30, current, { strength, dexterity, intelligence });
    expect(problem(0, 0)).toBeTruthy();
    expect(problem(-1, 1)).toBeTruthy();
    expect(problem(0, 0, 1)).toContain('法力');
    expect(problem(0, 2)).toContain('敏捷');
    expect(problem(14, 1)).toBeUndefined();
    expect(problem(15, 1)).toBeTruthy();
  });

  it('普攻命中率按怪物等级及难度计算，六点命中值提高半个百分点', () => {
    expect(monsterHitPercent(42, 1, 'regular')).toBe(100);
    expect(monsterHitPercent(42, 10, 'regular')).toBe(98);
    expect(monsterHitPercent(90, 20, 'regular')).toBe(99.5);
    expect(monsterHitPercent(90, 30, 'elite')).toBe(95);
    expect(monsterHitPercent(150, 30, 'elite')).toBe(100);
    expect(monsterHitPercent(150, 30, 'dragon')).toBe(99);
    expect(monsterHitPercent(162, 30, 'dragon')).toBe(100);
    expect(monsterHitPercent(0, 30, 'dragon')).toBe(90);
  });

  it('协议严格拒绝伪造点数、属性总值、重置、非法版本及编号', () => {
    const increase = { strength: 2, dexterity: 1, intelligence: 0 };
    const msg = { t: 'addAttributes', increase, requestId: 1, revision: 0 };
    const decode = (override: object) => decodeClientMsg(JSON.stringify({ ...msg, ...override }));
    expect(decode({})).toEqual(msg);
    expect(decode({ expectedGem: 'gem_green_1' })).toEqual({ ...msg, expectedGem: 'gem_green_1' });
    const preview = { expectedEquipment: increase, expectedGem: 'gem_green_1' };
    expect(decode(preview)).toEqual({ ...msg, ...preview });
    for (const expectedEquipment of [null, [], {}, { ...increase, hp: 1 }, { ...increase, intelligence: -1 },
      { ...increase, dexterity: .5 }, { ...increase, strength: 30 }, { ...increase, strength: '1' }])
      expect(decode({ expectedEquipment })).toBeNull();
    for (const expectedGem of [null, 'raw_gem', 'gem_red_4', 'gem_gray_1', 1, false, {}])
      expect(decode({ expectedGem })).toBeNull();
    expect(decode({ expectedGem: 'gem_red_1', equipment: { strength: 99 } })).toBeNull();
    for (const patch of [{ t: 'resetAttributes' }, { revision: -1 }, { revision: 30 }, { requestId: 0 },
      { requestId: 1.1 }, { requestId: Number.MAX_SAFE_INTEGER + 1 }, { reset: true }, { increase: null },
      { increase: { ...increase, maxHp: 999 } }, { increase: { ...increase, dexterity: undefined } },
      { increase: { ...increase, strength: 29 } }, { increase: { ...increase, strength: 0, dexterity: 0 } }])
      expect(decode(patch)).toBeNull();
    for (const strength of [-1, .5, '2', true, null, 30]) expect(decode({ increase: { ...increase, strength } })).toBeNull();
  });
});
