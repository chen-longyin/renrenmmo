import { describe, expect, it } from 'vitest';
import {
  CHARACTER_CLASSES, CLASS_SETS, CLASS_SKILLS, EQUIPMENT_SETS, ITEM_IDS, ITEMS, PASSIVES, SKILLS,
  STARTING_ITEMS, canEquip, canEquipClass, decodeClientMsg, readFocus, skillForClass,
} from '../src';

describe('职业目录一致性', () => {
  it('每个职业有六个独有主动技能、两个被动和完整的五件套成长路线', () => {
    expect(new Set(Object.values(CLASS_SKILLS).flat()).size).toBe(24);
    expect(new Set(Object.values(CLASS_SETS).flat()).size).toBe(28);
    for (const role of CHARACTER_CLASSES) {
      expect(CLASS_SKILLS[role].map(id => SKILLS[id].level)).toEqual([1, 5, 8, 10, 15, 30]);
      expect(PASSIVES[role].map(p => p.level)).toEqual([20, 25]);
      expect(skillForClass(role, 'jump') && skillForClass(role, 'dodge')).toBe(true);
      for (const id of CLASS_SKILLS[role]) expect(CHARACTER_CLASSES.filter(c => skillForClass(c, id))).toEqual([role]);
      for (const item of STARTING_ITEMS[role]) expect(canEquip(role, 1, item), item).toBe(true);
      for (const [n, id] of CLASS_SETS[role].entries()) {
        const set = EQUIPMENT_SETS[id];
        expect(set.tier).toBe(n + 1);
        expect(Object.keys(set.items)).toHaveLength(5);
        for (const item of Object.values(set.items)) {
          expect(canEquipClass(role, item), item).toBe(true);
          expect(ITEMS[item].material).toBe(({ adventurer: 'mail', knight: 'plate', archer: 'leather', mage: 'cloth' })[role]);
        }
      }
    }
  });
  it('职业限定覆盖所有装备，只有拾荒者共用', () => {
    for (const item of ITEM_IDS.filter(id => ITEMS[id].slot)) {
      expect(CHARACTER_CLASSES.filter(c => canEquipClass(c, item)), item)
        .toHaveLength(ITEMS[item].set === 'scavenger' ? 4 : 1);
    }
  });
  it('重塑请求仅允许选职业，后跃必须传有效方向', () => {
    const msg = { t: 'confirmProfession', classId: 'archer' };
    expect(decodeClientMsg(JSON.stringify(msg))).toEqual(msg);
    for (const bad of [{ ...msg, gold: 1 }, { ...msg, classId: 'ranger' }, { t: 'skill', skill: 'backstep' },
      { t: 'skill', skill: 'backstep', direction: { x: 0, z: 0 } }]) {
      expect(decodeClientMsg(JSON.stringify(bad))).toBeNull();
    }
    expect([0, -1, 1.9, 200, NaN].map(readFocus)).toEqual([0, 0, 2, 100, 100]);
  });
});
