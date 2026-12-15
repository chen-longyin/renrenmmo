import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import {
  CHARACTER_CLASSES, ITEM_IDS, ITEMS, SKILLS, TICK_MS, canEquipClass, defaultAppearance, emptyMap, totalXpForLevel,
} from '@mmo/shared';
import type { CharacterClass, Equipment, ServerMsg } from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import { claimParcel, confirmReshape, planReshape, replacement } from '../src/reshape';
import { World } from '../src/world';

function setup(classId: CharacterClass, equipment: Equipment) {
  const messages: ServerMsg[] = [];
  const world = new World(emptyMap(256), () => .99, undefined, undefined, () => .99, () => .99, () => .99);
  const id = world.join('职业验证', { send: m => messages.push(m) }, 0, { x: 80.5, z: 80.5 }, undefined,
    { battle_sigil: 2 }, null, { characterId: 1, classId, faction: 'stonewatch', appearance: defaultAppearance('male'),
      xp: totalXpForLevel(30), equipment });
  const target = world.spawnMonster(81.5, 80.5, 'demon', 30);
  const m = world['monstersById'].get(target)!;
  m.maxHp = m.hp = 10000;
  world.setTarget(id, target, 1, false, true);
  return { world, id, p: world['players'].get(id)!, m, messages };
}

describe('职业战斗', () => {
  it('PvP 箭雨第一波后断线，重连不补打余下三波，专注和冷却不回退', () => {
    const world = new World(emptyMap(256), () => .99);
    const profile = { xp: totalXpForLevel(30), appearance: defaultAppearance('male') };
    const id = world.join('游侠', { send() {} }, 0, { x: 80.5, z: 80.5 }, undefined, {}, null, {
      ...profile, characterId: 1, classId: 'archer', faction: 'stonewatch', equipment: { mainHand: 'bow_7' },
    });
    const hits: number[] = [];
    const foe = world.join('骑士', { send(msg) {
      if (msg.t === 'hit' && msg.skillFx?.technique === 'arrowRain') hits.push(msg.damage);
    } }, 0, { x: 85.5, z: 80.5 }, undefined, {}, null, {
      ...profile, characterId: 2, classId: 'knight', faction: 'tidebound',
    });
    world.setTarget(id, foe, 1, false, true);
    expect(world.useSkill(id, 'arrowRain', 0)).toBe(true);
    for (let t = TICK_MS; t < 850; t += TICK_MS) world.tick(t);
    expect(hits).toHaveLength(1);
    world.disconnect(id, 850);
    for (let t = 850; t < 5000; t += TICK_MS) world.tick(t);
    expect(world.canLeave(id, 5000)).toBe(false);
    const messages: ServerMsg[] = [];
    world.reconnect(id, { send: msg => messages.push(msg) }, 5000);
    expect(messages).toContainEqual({ t: 'focusState', focus: 55 });
    expect(messages.find(m => m.t === 'skillState')).toMatchObject({ cooldowns: { arrowRain: 45000 } });
    for (let t = 5000; t <= 6000; t += TICK_MS) world.tick(t);
    expect(hits).toHaveLength(1);
  });

  it.each(['whirlwind', 'flurry'] as const)('直接换连接也停止 %s，清除旋转减速并保留冷却', skill => {
    const { world, id, p, m } = skill === 'whirlwind'
      ? setup('adventurer', { mainHand: 'axe_7' }) : setup('archer', { mainHand: 'bow_7' });
    expect(world.useSkill(id, skill, 0)).toBe(true);
    const hp = m.hp;
    const messages: ServerMsg[] = [];
    world.reconnect(id, { send: msg => messages.push(msg) }, 100);
    expect(p.profession.sequence).toBeUndefined();
    expect(p.profession.spin).toBeUndefined();
    expect(messages.find(msg => msg.t === 'skillState')).toMatchObject({
      effects: [], cooldowns: { [skill]: SKILLS[skill].cooldownMs },
    });
    for (const t of [500, 1000, 1500]) world['tickTechnique'](p, t);
    expect(m.hp).toBe(hp);
  });

  it('游侠的连射逐次校验目标，后跃中断连射，消耗只结算一次', () => {
    const { world, id, p, m } = setup('archer', { mainHand: 'bow_7' });
    p.focus = 29;
    expect(world.useSkill(id, 'flurry', 0)).toBe(false);
    expect(p.skillCooldowns.flurry).toBeUndefined();
    p.focus = 100;
    expect(world.useSkill(id, 'flurry', 0)).toBe(true);
    const first = m.hp;
    expect(first).toBeLessThan(m.maxHp);
    world['tickTechnique'](p, 400);
    const second = m.hp;
    expect(second).toBeLessThan(first);
    expect(p.focus).toBe(70);
    expect(world.useSkill(id, 'backstep', 401, { x: 1, z: 0 })).toBe(true);
    expect(p.motion!.to.x).toBeLessThan(p.x);
    world['tickTechnique'](p, 800);
    expect(m.hp).toBe(second);
    expect(p.profession.sequence).toBeUndefined();
  });
  it('箭雨在固定落点逐波结算，移出后无伤害', () => {
    const { world, id, p, m } = setup('archer', { mainHand: 'bow_7' });
    expect(world.useSkill(id, 'arrowRain', 0)).toBe(true);
    expect(m.hp).toBe(m.maxHp);
    world['tickTechnique'](p, 750);
    const first = m.hp;
    expect(first).toBeLessThan(m.maxHp);
    m.x += 9;
    world['tickTechnique'](p, 1500);
    expect(m.hp).toBe(first);
  });
  it('盾击要求盾牌，命中普通怪后眩晕，群体嘲讽保留目标上限', () => {
    const empty = setup('knight', { mainHand: 'knight_blade_1' });
    expect(empty.world.useSkill(empty.id, 'shieldBash', 0)).toBe(false);
    expect(empty.messages.at(-1)).toMatchObject({ reason: 'weapon' });
    const { world, id, m } = setup('knight', { mainHand: 'knight_blade_1', offHand: 'shield_1' });
    expect(world.useSkill(id, 'shieldBash', 0)).toBe(true);
    expect(m.stunnedUntil).toBe(1000);
    for (let i = 0; i < 7; i++) world.spawnMonster(81.5, 81.5 + .5 * i, 'demon', 30);
    expect(world.useSkill(id, 'taunt', 500)).toBe(true);
    expect([...world['monstersById'].values()].filter(t => t.tauntBy === id)).toHaveLength(5);
  });
  it('骑士护盾先吸收伤害，不屈意志在倒地及重登后仍遵守 90 秒冷却', () => {
    const { world, id, m, p } = setup('knight', { mainHand: 'knight_blade_1', offHand: 'shield_1' });
    expect(world.useSkill(id, 'pledge', 0)).toBe(true);
    p.hp = 5;
    world['dealDamage'](m, p, 10, 1);
    expect(p.hp).toBe(5);
    expect(p.profession.survivalReady).toBeUndefined();
    world['dealDamage'](m, p, 5000, 10);
    expect(p.hp).toBe(1);
    expect(p.profession.survivalReady).toBe(90010);
    world['dealDamage'](m, p, 5000, 2500);
    expect(p.dead).toBe(true);
    expect(p.profession.survivalReady).toBe(90010);
    world.leave(id);
    const next = world.join('职业验证', { send: () => {} }, 3000, { x: 80.5, z: 80.5 }, 50, {}, null,
      { characterId: 1, classId: 'knight', faction: 'stonewatch', appearance: defaultAppearance('male'), xp: totalXpForLevel(30) });
    const live = world['players'].get(next)!;
    expect(live.profession.survivalReady).toBe(90010);
    expect(live.profession.shields).toBeUndefined();
    world['dealDamage'](m, live, 5000, 4000);
    expect(live.dead).toBe(true);
  });

  it('战士旋风斩三次结算，跨职业技能不能偷用', () => {
    const { world, id, m, p } = setup('adventurer', { mainHand: 'blade_7' });
    expect(world.useSkill(id, 'taunt', 0)).toBe(false);
    expect(world.useSkill(id, 'whirlwind', 0)).toBe(true);
    const first = m.hp;
    for (const t of [500, 1000, 1500]) world['tickTechnique'](p, t);
    expect(first).toBeLessThan(m.maxHp);
    expect(m.maxHp - m.hp).toBe(3 * (m.maxHp - first));
    expect(p.profession.sequence).toBeUndefined();
  });
  it('法师满蓝时不浪费回流，星辰陨落只在读条结束后生效', () => {
    const { world, id, p, m, messages } = setup('mage', { mainHand: 'mage_staff_7' });
    p.mana = 187;
    expect(world.useSkill(id, 'manaFlow', 0)).toBe(false);
    expect(messages.at(-1)).toMatchObject({ reason: 'manaFull' });
    expect(world.useSkill(id, 'starfall', 0)).toBe(true);
    expect(m.hp).toBe(m.maxHp);
    world.tick(SKILLS.starfall.castMs!);
    expect(m.hp).toBeLessThan(m.maxHp);
    expect(p.mageCast).toBeUndefined();
  });
});

describe('旧角色一次重塑', () => {
  it('转换的装备必须由所选职业穿戴，套装和传奇保持品质，非装备原样保留', () => {
    for (const role of CHARACTER_CLASSES) for (const item of ITEM_IDS) {
      const next = replacement(item, role);
      if (!ITEMS[item].slot) { expect(next).toBe(item); continue; }
      expect(canEquipClass(role, next), item + ' => ' + next).toBe(true);
      if (ITEMS[item].set || ITEMS[item].quality === 'legendary') expect(ITEMS[next].quality).toBe(ITEMS[item].quality);
    }
  });
  it.runIf(process.env.MMO_TEST_DATABASE_URL)('并发确认只写一次历史，满背包的副手及强化待领，仓库、符文和金币不丢失', async () => {
    const connectionString = process.env.MMO_TEST_DATABASE_URL;
    const a = new Client({ connectionString }), b = new Client({ connectionString });
    let accountId: number | undefined;
    try {
      await a.connect();
      await b.connect();
      const name = '重塑验收' + randomUUID().replaceAll('-', '');
      const slots = Array.from({ length: 40 }, () => ({ item: 'potion', count: 20 }));
      const result = await a.query(`WITH owner AS (INSERT INTO accounts(username,password_hash) VALUES ($1,$2) RETURNING id)
        INSERT INTO characters(account_id,name,x,z,faction,appearance,profession_pending,items,bag_slots,equipment,
          equipment_enhance,equipment_affixes,warehouse_slots,warehouse_gold)
        SELECT id,$1,60,60,'stonewatch',$3,true,'{"gold":57}',$4,'{"mainHand":"sword","offHand":"shield_3"}',
        '{"mainHand":2,"offHand":7}','{"mainHand":[{"kind":"critRate","tier":1}]}',
        '[{"item":"shield_1","count":1,"enhance":4}]',31 FROM owner RETURNING id, account_id`,
        [name, randomUUID(), JSON.stringify(defaultAppearance('male')), JSON.stringify(slots)]);
      const id = result.rows[0].id;
      accountId = result.rows[0].account_id;
      const store = new CharacterStore(a), saved = (await store.load(id))!;
      expect(planReshape(saved, 'archer').preview).toMatchObject({ waiting: 1, returned: 1 });
      const confirmed = await Promise.allSettled([confirmReshape(a, id, saved, 'archer'), confirmReshape(b, id, saved, 'archer')]);
      expect(confirmed.filter(r => r.status === 'fulfilled'), JSON.stringify(confirmed)).toHaveLength(1);
      const updated = (await store.load(id))!;
      expect(updated.reshapeVersion).toBeUndefined();
      expect(updated).toMatchObject({ equipment: { mainHand: 'bow_1' }, equipmentEnhance: { mainHand: 2 },
        items: { gold: 57 }, runes: { critRate_1: 1 }, profile: { classId: 'archer' } });
      expect(updated.assets?.bank.slots[0]).toMatchObject({ item: 'bow_1', enhance: 4 });
      expect(updated.assets?.bank.gold).toBe(31);
      const history = await a.query('SELECT original FROM profession_history WHERE character_id=$1', [id]);
      expect(history.rows).toHaveLength(1);
      expect(history.rows[0].original.equipment.offHand).toBe('shield_3');
      await a.query('UPDATE characters SET bag_slots=bag_slots - 0 WHERE id=$1', [id]);
      const next = (await store.load(id))!;
      await claimParcel(a, id, next);
      const final = (await store.load(id))!;
      expect(final.parcel).toBeUndefined();
      expect(final.slots?.filter(s => s?.item === 'dawn_bow')).toEqual([{ item: 'dawn_bow', count: 1, enhance: 7 }]);
    } finally {
      if (accountId) await a.query('DELETE FROM accounts WHERE id=$1', [accountId]);
      await Promise.all([a.end(), b.end()]);
    }
  });
});
