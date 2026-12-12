import { describe, expect, it } from 'vitest';
import {
  attackDamage,
  combatStats,
  equipmentWithItem,
  ITEMS,
  PISTOL_MAGAZINE_SIZE,
  PLAYER_ATTACK_DAMAGE,
  rollMageWeaponDrop,
} from '../src';
import type { EnhanceMap, Equipment } from '../src';

describe('法师七阶武器', () => {
  it('七阶魔铳统一沿用 8 发弹匣', () => {
    for (const item of ['apprentice_pistol', 'mage_pistol_2', 'mage_pistol_3', 'mage_pistol_4',
      'mage_pistol_5', 'mage_pistol_6', 'mage_pistol_7'] as const) {
      expect(ITEMS[item].weapon?.magazineSize).toBe(PISTOL_MAGAZINE_SIZE);
    }
    expect(PISTOL_MAGAZINE_SIZE).toBe(8);
  });
  it('魔铳与法杖都是双手主手，装备法杖会清空副手', () => {
    const gear: Equipment = { mainHand: 'sword', offHand: 'shield_1' };
    expect(equipmentWithItem(gear, 'mage_staff_1')).toEqual({ mainHand: 'mage_staff_1' });
    expect(equipmentWithItem(gear, 'mage_pistol_2')).toEqual({ mainHand: 'mage_pistol_2' });
    expect(equipmentWithItem({ mainHand: 'mage_staff_1' }, 'shield_1')).toEqual({ offHand: 'shield_1' });
  });

  it('法杖静态法伤、回蓝和共鸣按阶级成长', () => {
    const low = ITEMS.mage_staff_1.staffWeapon!;
    const high = ITEMS.mage_staff_7.staffWeapon!;
    expect(high.spellPower).toBeGreaterThan(low.spellPower);
    expect(high.manaRegen).toBeGreaterThan(low.manaRegen);
    expect(high.stillSpellPower).toBeGreaterThan(low.stillSpellPower);
    expect(high.spellRange).toBe(2);
  });

  it('强化只加武器伤害、护甲和法伤，不改变攻击间隔', () => {
    const plain = combatStats({ mainHand: 'sword', chest: 'leather_chest_1' });
    const enhanced = combatStats({ mainHand: 'sword', chest: 'leather_chest_1' }, {}, { mainHand: 10, chest: 10 });
    expect(attackDamage('sword', 10)).toBe(Math.round(ITEMS.sword.weapon!.damage * 1.3) + PLAYER_ATTACK_DAMAGE);
    expect(enhanced.damage).toBeGreaterThan(plain.damage);
    expect(enhanced.armor).toBeGreaterThan(plain.armor);
    expect(enhanced.interval).toBe(plain.interval);
  });

  it('法师武器强化到 +10 共增加 10 个百分点法伤，且受总上限约束', () => {
    const map: EnhanceMap = { mainHand: 10 };
    const plain = combatStats({ mainHand: 'mage_staff_7' });
    const enhanced = combatStats({ mainHand: 'mage_staff_7' }, {}, map);
    expect(enhanced.mage.spellPower - plain.mage.spellPower).toBeCloseTo(.1);
    expect(enhanced.mage.spellPower).toBeLessThanOrEqual(1);
  });

  it('掉落只按怪物等级选阶，Ⅰ 只出法杖，Ⅱ 以后五五开，巨龙只出 Ⅶ 法杖', () => {
    expect(rollMageWeaponDrop(1, () => 0)).toBe('mage_staff_1');
    expect(rollMageWeaponDrop(5, () => 0)).toBe('mage_pistol_2');
    let second = 0;
    expect(rollMageWeaponDrop(5, () => second++ === 0 ? 0 : .9)).toBe('mage_staff_2');
    expect(rollMageWeaponDrop(30, () => .999)).toBeNull();
    expect(rollMageWeaponDrop(30, () => 0, false, true)).toBe('mage_staff_7');
    expect(rollMageWeaponDrop(30, () => .5, false, true)).toBeNull();
  });
});
