import { describe, expect, it } from 'vitest';
import {
  defaultAppearance, emptyMap, EMPTY_ALLOCATION, maxMana, playerMaxHp, REGEN_DELAY_MS, totalXpForLevel,
} from '@mmo/shared';
import type { AddAttributes, CharacterClass, Equipment, ServerMsg } from '@mmo/shared';
import { World, type WorldPersistence } from '../src/world';

const now = REGEN_DELAY_MS + 10;
const pos = { x: 80.5, z: 80.5 };
function request(strength = 1, dexterity = 0, intelligence = 0, requestId = 1, revision = 0): AddAttributes {
  return { t: 'addAttributes', requestId, revision, increase: { strength, dexterity, intelligence } };
}

function setup(role: CharacterClass = 'mage', level = 30, persistence?: WorldPersistence,
  equipment: Equipment = {}, roll = () => 0) {
  const world = new World(emptyMap(256), () => .99, persistence, undefined, undefined, undefined, () => .99,
    undefined, undefined, undefined, undefined, undefined, undefined, roll);
  const messages: ServerMsg[] = [];
  const profile = { characterId: 12, faction: 'stonewatch' as const, appearance: defaultAppearance('male'),
    classId: role, xp: totalXpForLevel(level), equipment, mana: 66.75, focus: 31 };
  const id = world.join('属性验证', { send: msg => messages.push(msg) }, 0, pos, 60, { battle_sigil: 5 }, null, profile);
  const p = world['players'].get(id)!;
  return { world, id, messages, p, profile };
}

describe('永久加点', () => {
  it('换装回执与加点交错时拒绝旧宝石预览，重新核对后可按永久上限分配', () => {
    const { world, id, messages, p } = setup('archer', 15);
    p.attributes = { ...EMPTY_ALLOCATION, dexterity: 11, revision: 1 };
    p.bag.slots[0] = { item: 'bow_1', count: 1, gem: 'gem_green_1' };
    expect(world.equip(id, 'bow_1', 0, 1)).toBe(true);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attributeState', weaponGem: 'gem_green_1',
      remaining: 3, accuracy: 162 }));
    world.addAttributes(id, request(0, 1, 0, 1, 1), now);
    world.addAttributes(id, { ...request(0, 1, 0, 2, 1), expectedGem: 'gem_red_1' }, now);
    expect(messages.filter(m => m.t === 'attributeError').map(m => m.requestId)).toEqual([1, 2]);
    expect(p.attributes).toMatchObject({ dexterity: 11, revision: 1 });
    world.addAttributes(id, { ...request(0, 1, 0, 3, 1), expectedGem: 'gem_green_1' }, now);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attributeState', requestId: 3, remaining: 2,
      accuracy: 162, weaponGem: 'gem_green_1' }));
    expect(p.attributes).toMatchObject({ dexterity: 12, revision: 2 });
    expect(world.unequip(id)).toBe(true);
    world.addAttributes(id, { ...request(1, 0, 0, 4, 2), expectedGem: 'gem_green_1' }, now);
    expect(messages.at(-1)).toMatchObject({ t: 'attributeError', requestId: 4 });
    expect(p.attributes).toMatchObject({ strength: 0, revision: 2 });
  });

  it('存档确认前不生效，确认后只更新上限与本人属性，不伪造升级或回血回蓝', () => {
    const pending: Parameters<WorldPersistence['transfer']>[] = [];
    const { world, p, id, messages } = setup('mage', 10, { save() {}, transfer: (...args) => pending.push(args) });
    const seen: ServerMsg[] = [];
    world.join('旁观者', { send: msg => seen.push(msg) }, 0, pos);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attributeState', remaining: 9 }));
    seen.length = messages.length = 0;
    const msg = request(3, 1, 2);
    world.addAttributes(id, msg, now);
    world.addAttributes(id, msg, now);
    expect(pending).toHaveLength(1);
    expect(pending[0][2]).toEqual({ kind: 'attributes', revision: 0, classId: 'mage', increase: msg.increase });
    expect(p.attributes).toEqual(EMPTY_ALLOCATION);
    expect(p.maxHp).toBe(99);
    expect(messages).toEqual([]);
    world.addAttributes(id, request(1, 0, 0, 2), now);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attributeError', requestId: 2 }));
    pending[0][3]('第一次', now + 2);
    expect(p).toMatchObject({ hp: 60, maxHp: 105, mana: 66.75, attributes: { ...msg.increase, revision: 1 } });
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attributeState', requestId: 1,
      maxHp: 105, maxMana: 131, accuracy: 48, remaining: 3 }));
    expect(messages).toContainEqual({ t: 'manaState', mana: 66.75, maxMana: 131 });
    expect(seen).toContainEqual({ t: 'maxHpChanged', id, maxHp: 105 });
    expect(seen.some(m => ['level', 'attributeState', 'manaState'].includes(m.t))).toBe(false);
    world.addAttributes(id, request(2, 0, 0, 3, 0), now + 3);
    expect(pending).toHaveLength(1);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attributeError', requestId: 3 }));
  });

  it('断线留场到加点写完，换连接不回执旧请求，重连后只能继续增加', () => {
    const pending: Parameters<WorldPersistence['transfer']>[] = [];
    const { world, p, id } = setup('archer', 30, { save() {}, transfer: (...args) => pending.push(args) });
    world.addAttributes(id, request(0, 12), now);
    world.disconnect(id, now + 1);
    expect(world.canLeave(id, now + 20000)).toBe(false);
    const fresh: ServerMsg[] = [];
    world.reconnect(id, { send: m => fresh.push(m) }, now + 2);
    pending[0][3]('首次加点', now + 3);
    const current = fresh.filter(m => m.t === 'attributeState').at(-1);
    expect(current).toMatchObject({ remaining: 17, accuracy: 162, allocation: { revision: 1, dexterity: 12 } });
    expect(current?.requestId).toBeUndefined();
    world.addAttributes(id, request(17, 0, 0, 1, 1), now + 4);
    pending[1][3]('第二次', now + 5);
    expect(p.attributes).toEqual({ strength: 17, intelligence: 0, dexterity: 12, revision: 2 });
    expect(p.maxHp).toBe(163);
    expect(fresh).toContainEqual(expect.objectContaining({ t: 'attributeState', requestId: 1, remaining: 0 }));
  });

  it('并发版本冲突同步实际分配，不能发布失败请求的增量', () => {
    const { world, p, id, messages } = setup('mage', 10, { save() {}, transfer: (_c, _s, _t, confirm) =>
      confirm('冲突', now, { ...EMPTY_ALLOCATION, revision: 1, intelligence: 3 }) });
    world.addAttributes(id, request(9), now);
    expect(p.attributes).toMatchObject({ strength: 0, intelligence: 3, revision: 1 });
    expect(p.maxHp).toBe(99);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attributeError', requestId: 1 }));
    expect(messages.filter(m => m.t === 'attributeState').at(-1)).toMatchObject({ remaining: 6, maxMana: 133 });
  });

  it('拒绝负数、职业不符、超额、未脱战、行进、死亡、技能位移、引导和单挑中的加点', () => {
    const { world, id, messages, p, profile } = setup('archer', 20);
    messages.length = 0;
    world.addAttributes(id, request(-1, 2), now);
    world.addAttributes(id, request(0, 0, 1, 2), now);
    world.addAttributes(id, request(20, 0, 0, 3), now);
    world.addAttributes(id, request(0, 13, 0, 4), now);
    world.addAttributes(id, request(1, 0, 0, 5), 20);
    let seq = 5;
    const attempt = () => world.addAttributes(id, request(1, 0, 0, ++seq), now);
    p.moving = true; attempt(); p.moving = false;
    p.dead = true; attempt(); p.dead = false;
    const other = world.join('切磋', { send() {} }, 0, { x: 81.5, z: 80.5 }, 80, {}, null, { ...profile, characterId: 4 });
    world.duel(id, { t: 'duelInvite', targetId: other }, now);
    const duelId = messages.filter(m => m.t === 'duelState').at(-1)!.state.duelId;
    world.duel(other, { t: 'duelReply', duelId, accept: true }, now);
    attempt();
    world.duel(id, { t: 'duelSurrender', duelId }, now);
    const busy = world.interactions.busy;
    world.interactions.busy = () => true; attempt(); world.interactions.busy = busy;
    expect(world.useSkill(id, 'dodge', now, { x: 1, z: 0 })).toBe(true);
    attempt();
    expect(messages.filter(m => m.t === 'attributeError')).toHaveLength(seq);
    expect(p.attributes).toEqual(EMPTY_ALLOCATION);
  });

  it('松开方向键后还有移动未结算时拒绝加点，确认停步后可重新提交', () => {
    const { world, id, p, messages } = setup('mage', 10);
    world.tick(now);
    world.moveTo(id, pos.x + 4, pos.z, now + 10, true);
    world.tick(now + 50);
    expect(p.moving).toBe(true);
    const beforeStop = p.x;
    world.setTarget(id, 0, 2, true, false, now + 83);
    expect(p.moving).toBe(false);
    messages.length = 0;
    world.addAttributes(id, request(), now + 84);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attributeError', requestId: 1 }));
    expect(p.attributes).toEqual(EMPTY_ALLOCATION);

    world.tick(now + 100);
    expect(p.x).toBeGreaterThan(beforeStop);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'moveStopped', seq: 2, x: p.x }));
    world.addAttributes(id, request(1, 0, 0, 2), now + 101);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attributeState', requestId: 2, remaining: 8 }));
    expect(p.attributes).toMatchObject({ strength: 1, revision: 1 });
  });

  it('跨级、登录、复活保留分配，未确认的等级不能用于加点', () => {
    const { world, id, p, messages, profile } = setup('mage', 5);
    world.addAttributes(id, request(2, 0, 2), now);
    world['addXp'](p, totalXpForLevel(15) - p.xp);
    world.addAttributes(id, request(1, 0, 0, 2, 1), now);
    expect(messages.at(-1)).toMatchObject({ t: 'attributeError' });
    world['publishLevel'](p);
    expect(messages.at(-1)).toMatchObject({ t: 'attributeState', remaining: 10, level: 15 });
    const joined = world.join('保留分配', { send() {} }, now, pos, undefined, {}, null,
      { ...profile, characterId: 90, attributes: p.attributes, xp: p.xp, mana: undefined, respawning: true });
    expect(world.getPlayer(joined)).toMatchObject({ hp: playerMaxHp(15, 'mage') + 4, mana: maxMana('mage', 15) + 4 });
  });
});

describe('普通攻击命中', () => {
  it.each([
    ['adventurer', undefined], ['adventurer', 'axe_7'], ['knight', 'knight_blade_7'],
    ['archer', 'bow_7'], ['archer', 'pistol_7'], ['mage', 'mage_staff_7'],
  ] as const)('%s 使用 %s 未命中只消耗冷却与弹药，保留锁定和命中收益', (role, mainHand) => {
    let calls = 0;
    const { world, id, p, messages } = setup(role, 30, undefined, { mainHand }, () => ++calls === 1 ? .999 : 0);
    const target = world.spawnMonster(81.5, 80.5, 'demon', 30, undefined, true);
    const m = world['monstersById'].get(target)!;
    if (mainHand === 'pistol_7') p.firearm.rounds = 8;
    const hp = m.hp, rounds = p.firearm.rounds;
    p.chargedStrikeUntil = p.armorBreakUntil = 5000;
    world.setTarget(id, target);
    messages.length = 0;
    world.attackInput(id, true, 1);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'attackMiss', id, targetId: target, direction: { x: 1, z: 0 } }));
    expect(messages.some(msg => msg.t === 'hit')).toBe(false);
    expect(m.hp).toBe(hp);
    if (mainHand === 'axe_7') expect(messages).toContainEqual({ t: 'combatStance', id, active: true });
    expect(m.brokenArmorUntil).toBeUndefined();
    expect(p).toMatchObject({ targetId: target, chargedStrikeUntil: 5000, armorBreakUntil: 5000, focus: 31 });
    expect(p.firearm.rounds).toBe(rounds - (mainHand === 'pistol_7' ? 1 : 0));
    expect(p.firearm.charge ?? 0).toBe(0);
    world.attackInput(id, true, p.nextAttackAt - 1);
    expect(calls).toBe(1);
    world.attackInput(id, true, p.nextAttackAt);
    expect(m.hp).toBeLessThan(hp);
    expect(p.chargedStrikeUntil).toBe(0);
    if (role === 'archer') expect(p.focus).toBe(37);
  });

  it('满命中、主动法术、PvP 和射程外均不抽取随机数', () => {
    let calls = 0;
    const { world, id, p, profile } = setup('mage', 30, undefined, { mainHand: 'mage_staff_7' }, () => { calls++; return .999; });
    const enemy = world.join('对手', { send() {} }, 0, { x: 82, z: 80 }, undefined, {}, null,
      { ...profile, faction: 'tidebound', characterId: 89 });
    const wolf = world.spawnMonster(81.5, 80.5);
    const m = world.spawnMonster(82.5, 80.5, 'demon', 30, undefined, true);
    const far = world.spawnMonster(99.5, 80.5, 'demon', 30, undefined, true);
    world.setTarget(id, far);
    world.attackInput(id, true, 1);
    world.setTarget(id, wolf);
    world.attackInput(id, true, 1);
    expect(world.getMonster(wolf)!.hp).toBeLessThan(world['monstersById'].get(wolf)!.maxHp);
    world.setTarget(id, enemy);
    world.attackInput(id, true, p.nextAttackAt);
    expect(world.getPlayer(enemy)!.hp).toBeLessThan(playerMaxHp(30, 'mage'));
    world.setTarget(id, m);
    expect(world.useSkill(id, 'fireBolt', 5000)).toBe(true);
    p.attributes = { ...EMPTY_ALLOCATION, dexterity: 20, revision: 1 };
    world.attackInput(id, true, 7000);
    expect(calls).toBe(0);
  });
});
