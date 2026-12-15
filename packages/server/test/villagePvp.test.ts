import { describe, expect, it } from 'vitest';
import { defaultAppearance, emptyMap, FACTIONS, SKILLS, totalXpForLevel, villagePosition } from '@mmo/shared';
import type { CharacterClass, Equipment, Faction, MageSpell, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';

function setup(faction: Faction) {
  const world = new World(emptyMap(256), () => .9, undefined, undefined, () => .9, () => .5, () => 1);
  const village = villagePosition(256, faction), enemy: Faction = faction === 'stonewatch' ? 'tidebound' : 'stonewatch';
  let nextId = 1;
  const player = (side: Faction, offset: number, classId: CharacterClass = 'adventurer', equipment: Equipment = {}) => {
    const messages: ServerMsg[] = [];
    const id = world.join('村界测试', { send: message => messages.push(message) }, 0,
      { x: village.x + offset, z: village.z + .5 }, undefined, { battle_sigil: 10, gold: 200, potion: 5, sword: 1 }, null,
      { characterId: nextId++, faction: side, classId, xp: totalXpForLevel(30), appearance: defaultAppearance('male'), equipment });
    return { p: world['players'].get(id)!, messages };
  };
  return { world, village, faction, enemy, player };
}

describe.each(FACTIONS)('%s 村庄内外的权威战斗', faction => {
  it.each([
    ['村内守方可攻击入侵者', 12.5, 13.5, true, false],
    ['守方不能跨界攻击村外敌人', 13.5, 14.5, false, false],
    ['村外追击者与村内入侵者可以互打', 14.5, 13.5, true, true],
    ['野外交战保持原样', 14.5, 15.5, true, true],
  ] as const)('%s', (_name, defenderX, invaderX, forward, backward) => {
    const s = setup(faction), a = s.player(faction, defenderX).p, b = s.player(s.enemy, invaderX).p;
    const hpA = a.hp, hpB = b.hp;
    expect(s.world.setTarget(a.id, b.id, 1)).toBe(forward);
    expect(s.world.setTarget(b.id, a.id, 1)).toBe(backward);
    s.world.tick(0);
    expect(a.hp < hpA).toBe(backward); expect(b.hp < hpB).toBe(forward);
  });

  it('手枪可以射击本村入侵者，敌人出村后停止出手且不继续扣弹', () => {
    const s = setup(faction), { p, messages } = s.player(faction, 10.5, 'archer', { mainHand: 'pistol_1' });
    const b = s.player(s.enemy, 13.5).p;
    expect(s.world.setTarget(p.id, b.id, 1)).toBe(true);
    s.world.tick(0); s.world.tick(2000);
    expect(b.hp).toBeLessThan(b.maxHp); expect(p.firearm.rounds).toBe(7);
    expect(s.world.moveTo(b.id, s.village.x + 14.5, b.z, 2050)).toBe(true);
    for (let now = 2050; now <= 3000; now += 50) s.world.tick(now);
    expect(s.world.inSafeZone(b.x, b.z)).toBe(false);
    expect(p.targetId).toBe(0); expect(p.firearm.rounds).toBe(7);
    expect(messages).toContainEqual({ t: 'targetCleared', id: b.id, seq: 1 });
  });

  it('入侵者从村内射击村外玩家不会被旧的禁枪规则拦截', () => {
    const s = setup(faction), a = s.player(s.enemy, 13.5, 'archer', { mainHand: 'pistol_1' }).p;
    const b = s.player(faction, 15.5).p;
    expect(s.world.setTarget(a.id, b.id, 1)).toBe(true);
    s.world.tick(0); s.world.tick(2000);
    expect(a.firearm.rounds).toBe(7); expect(b.hp).toBeLessThan(b.maxHp);
  });

  it.each(['fireBolt', 'frostBolt', 'arcaneBurst'] as const)('守方法术 %s 正常消耗法力并命中村内入侵者', (skill: MageSpell) => {
    const s = setup(faction), { p, messages } = s.player(faction, 10.5, 'mage', { mainHand: 'mage_staff_1' });
    const b = s.player(s.enemy, 12.5).p, mana = p.mana;
    expect(s.world.setTarget(p.id, b.id, 1, false, true)).toBe(true);
    expect(s.world.useSkill(p.id, skill, 0)).toBe(true);
    if (skill === 'arcaneBurst') s.world['tickMage'](p, 1200);
    expect(b.hp).toBeLessThan(b.maxHp); expect(p.mana).toBe(mana - SKILLS[skill].manaCost!);
    expect(p.firearm.rounds).toBe(0);
    expect(messages.some(m => m.t === 'hit' && m.to === b.id && m.skillFx?.spell === skill)).toBe(true);
    if (skill === 'frostBolt') expect(b.frostUntil).toBe(2000);
  });

  it('迟到攻击和法术不能伤害本村守方，也不扣盾、法力或弹药', () => {
    const s = setup(faction), a = s.player(s.enemy, 12.5, 'mage', { mainHand: 'mage_staff_1' }).p;
    const { p: b, messages } = s.player(faction, 13.5, 'mage');
    b.shieldUntil = 10000; b.shieldAmount = 40;
    a.targetId = b.id; a.firearm.rounds = 8;
    const mana = a.mana, lastPvp = b.lastPvpAt;
    s.world['playerAttack'](a, 0);
    expect(a.targetId).toBe(0); expect(a.firearm.rounds).toBe(8);
    for (const skill of ['fireBolt', 'frostBolt', 'arcaneBurst'] as const) {
      a.targetId = b.id;
      expect(s.world.useSkill(a.id, skill, 0)).toBe(false);
    }
    expect(s.world['dealDamage'](a, b, 200, 0)).toBe(false);
    s.world['applyReflectedDamage'](b, 200, 0, a);
    expect(a.mana).toBe(mana); expect(a.skillCooldowns).toEqual({});
    expect(b.hp).toBe(b.maxHp); expect(b.shieldAmount).toBe(40);
    expect(b.frostUntil).toBeUndefined(); expect(b.brokenArmorUntil).toBeUndefined();
    expect(b.lastPvpAt).toBe(lastPvp); expect(messages.some(m => m.t === 'hit')).toBe(false);
  });

  it('守方攻击带反甲的入侵者，仍免受反弹和破甲', () => {
    const s = setup(faction), a = s.player(faction, 12.5).p, b = s.player(s.enemy, 13.5).p;
    a.shieldUntil = 10000; a.shieldAmount = 40; b.stats.thorns = .5;
    expect(s.world.setTarget(a.id, b.id, 1)).toBe(true); s.world.tick(0);
    expect(b.hp).toBeLessThan(b.maxHp); expect(a.hp).toBe(a.maxHp);
    expect(a.shieldAmount).toBe(40); expect(a.brokenArmorUntil).toBeUndefined();
  });

  it('守方爆破在原目标离村后仍完成，只命中仍在村内的敌人', () => {
    const s = setup(faction), a = s.player(faction, 10.5, 'mage', { mainHand: 'mage_staff_1' }).p;
    const b = s.player(s.enemy, 13.5).p, inside = s.player(s.enemy, 12.5).p;
    const outside = s.player(s.enemy, 14.5).p, ally = s.player(faction, 12.5).p;
    const mana = a.mana;
    s.world.setTarget(a.id, b.id, 1);
    expect(s.world.useSkill(a.id, 'arcaneBurst', 0)).toBe(true);
    expect(s.world.moveTo(b.id, s.village.x + 14.5, b.z, 50)).toBe(true);
    for (let now = 50; now <= 1200; now += 50) s.world.tick(now);
    expect(a.mageCast).toBeUndefined(); expect(a.mana).toBe(mana - 35);
    expect(a.skillCooldowns.arcaneBurst).toBe(19200);
    expect(inside.hp).toBeLessThan(inside.maxHp);
    for (const p of [b, outside, ally]) expect(p.hp).toBe(p.maxHp);
  });

  it('敌方范围法术不波及村内受保护的玩家', () => {
    const s = setup(faction), a = s.player(s.enemy, 16.5, 'mage', { mainHand: 'mage_staff_1' }).p;
    const outside = s.player(faction, 14.5).p, inside = s.player(faction, 13.5).p;
    s.world.setTarget(a.id, outside.id, 1, false, true);
    expect(s.world.useSkill(a.id, 'arcaneBurst', 0)).toBe(true);
    s.world['tickMage'](a, 1200);
    expect(outside.hp).toBeLessThan(outside.maxHp); expect(inside.hp).toBe(inside.maxHp);
  });

  it.each([.5, 12.5])('在偏移 %s 米处可将入侵者推开，包括推出村庄', offset => {
    const s = setup(faction), a = s.player(faction, offset).p, b = s.player(s.enemy, offset + 1).p;
    s.world.setTarget(a.id, b.id, 1);
    expect(s.world.useSkill(a.id, 'repel', 0)).toBe(true);
    expect(b.motion?.to.x).toBeCloseTo(s.village.x + offset + 4);
    expect(b.hp).toBeLessThan(b.maxHp);
    s.world.tick(SKILLS.repel.durationMs);
    expect(s.world.inSafeZone(b.x, b.z)).toBe(offset < 1);
    const items = s.world.getPlayer(b.id)!.items.battle_sigil;
    b.targetId = a.id;
    expect(s.world.useSkill(b.id, 'repel', 2000)).toBe(false);
    expect(b.skillCooldowns.repel).toBeUndefined(); expect(s.world.getPlayer(b.id)!.items.battle_sigil).toBe(items);
    expect(a.motion).toBeUndefined();
  });

  it('入侵者被击倒仍按普通 PvP 扣少量补给，装备保留', () => {
    const s = setup(faction), a = s.player(faction, 12.5).p;
    const b = s.player(s.enemy, 13.5, 'adventurer', { mainHand: 'sword' }).p;
    b.hp = 1;
    s.world.setTarget(a.id, b.id, 1); s.world.tick(0);
    expect(b.dead).toBe(true); expect(b.equipment.mainHand).toBe('sword');
    expect(s.world.getPlayer(b.id)!.items).toMatchObject({ gold: 180, battle_sigil: 9, potion: 5, sword: 1 });
  });
});
