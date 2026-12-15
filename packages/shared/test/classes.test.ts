import { describe, expect, it } from 'vitest';
import { canEquipClass, decodeClientMsg, defaultAppearance, FIELD_LOOT, ITEMS, ITEM_IDS, STARTING_ITEMS, maxMana, MAGE_SPELLS, readMana,
  readQuestState, skillForClass, SKILL_IDS, TREASURE_LOOT } from '../src';
import { defaultBindings, readBindings } from '../../client/src/actionBindings';

describe('职业、法力与快捷栏规则', () => {
  it('建角必须明确选择职业，未知值不能越过协议校验', () => {
    const msg = { t: 'chooseCharacter', faction: 'stonewatch', appearance: defaultAppearance('male') };
    for (const classId of ['adventurer', 'mage', 'knight', 'archer']) expect(decodeClientMsg(JSON.stringify({ ...msg, classId }))).toEqual({ ...msg, classId });
    for (const classId of [undefined, null, '', 'warrior', '__proto__', 0, {}]) expect(decodeClientMsg(JSON.stringify({ ...msg, classId }))).toBeNull();
    expect(decodeClientMsg(JSON.stringify({ t: 'cancelCast', castId: 12 }))).toEqual({ t: 'cancelCast', castId: 12 });
    for (const castId of [0, -1, .5, '12', Number.MAX_SAFE_INTEGER + 1]) expect(decodeClientMsg(JSON.stringify({ t: 'cancelCast', castId }))).toBeNull();
  });
  it('法力随等级成长并严格清洗，旧职业没有法力', () => {
    expect(maxMana('mage', 1)).toBe(100); expect(maxMana('mage', 30)).toBe(187);
    expect(readMana(10000, 'mage', 5)).toBe(112);
    for (const value of [2.9, 94.25, 94.5, 94.75]) expect(readMana(value, 'mage', 1)).toBe(value);
    for (const value of [-2, null, {}, '100', NaN, Infinity]) expect(readMana(value, 'mage', 1)).toBe(0);
    expect(readMana(100, 'adventurer', 30)).toBe(0);
  });
  it('法师专用技能与共用位移分开，已有冒险者布局不迁移', () => {
    expect(SKILL_IDS.filter(s => skillForClass('mage', s)).sort()).toEqual([...MAGE_SPELLS, 'jump', 'dodge'].sort());
    const old = defaultBindings(); expect(readBindings(old)).toEqual(old);
    expect(defaultBindings('mage').map(b => b?.id ?? null)).toEqual(['fireBolt', 'frostBolt', 'arcaneShield', 'potion', 'dodge', 'manaFlow', 'arcaneBurst', 'starfall', 'jump', 'mana_potion']);
  });
  it('十五把手枪全归游侠，法杖全归法师，导师发放对应职业的入门武器', () => {
    const pistols = ITEM_IDS.filter(item => ITEMS[item].weapon?.kind === 'pistol');
    const staffs = ITEM_IDS.filter(item => ITEMS[item].weapon?.kind === 'staff');
    expect(pistols).toHaveLength(15);
    expect(staffs).toHaveLength(9);
    for (const item of [...pistols, ...staffs]) {
      const allowed = (['adventurer', 'mage', 'archer', 'knight'] as const).filter(id => canEquipClass(id, item));
      expect(allowed, item).toEqual([pistols.includes(item) ? 'archer' : 'mage']);
    }
    expect(STARTING_ITEMS.mage).toEqual(['mage_staff_1']);
    expect(STARTING_ITEMS.archer).toEqual(['bow_1']);
    expect(canEquipClass('mage', 'cloth_chest_4')).toBe(true);
    for (const item of ['sword', 'shield_3', 'plate_chest_4', 'leather_hands_1'] as const) {
      expect(canEquipClass('mage', item)).toBe(false); expect(canEquipClass('adventurer', item)).toBe(false);
      expect(canEquipClass(item === 'leather_hands_1' ? 'archer' : 'knight', item)).toBe(true);
    }
    expect(canEquipClass('adventurer', 'apprentice_pistol')).toBe(false);
    for (const item of ['apprentice_pistol', 'pistol_1'] as const)
      expect(ITEMS[item]).toMatchObject({ buyPrice: 120, sellPrice: 30 });
    for (const item of ['apprentice_pistol', 'mana_potion', 'greater_mana_potion']) expect([...FIELD_LOOT, ...TREASURE_LOOT]).not.toContain(item);
    expect(readQuestState({ mageInitiationClaimed: true }, 1).mageInitiationClaimed).toBe(true);
  });
});
