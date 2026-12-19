import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultAppearance, parseSpace, spatialMap } from '@mmo/shared';
import sample from '../../../docs/journal.example.json';
import { CharacterStore } from '../src/characters';
import { migrate } from '../src/db';
import { WorldJournal } from '../src/world-extension/worldJournal';
import { World } from '../src/world';

function arena(enabled = true) {
  const map = spatialMap(20261127, parseSpace(JSON.stringify(sample)));
  if (!enabled) {
    delete map.space!.journal;
    delete map.space!.skillPolicy;
  }
  const firstHit = vi.fn();
  const world = new World(map, () => .5, { save() {}, transfer(_id, _state, _change, confirm) { confirm('ok', 0); }, firstHit });
  const id = world.join('记录', { send() {} }, 0, undefined, undefined, {}, null,
    { characterId: 22, faction: 'stonewatch', classId: 'adventurer', appearance: defaultAppearance('male') });
  const p = world['players'].get(id)!;
  const m = world['monstersById'].get(world.spawnMonster(p.x + 1, p.z))!;
  return { world, firstHit, p, m };
}

it('服务端只观察实际扣血，空挥、零伤害、重复命中不重复排队', () => {
  for (const enabled of [true, false]) {
    const { world, firstHit, p, m } = arena(enabled);
    world['recordMonsterHit'](m, p, 0, 0);
    expect(firstHit).not.toHaveBeenCalled();
    const before = m.hp;
    expect(world['dealDamage'](p, m, 3, 50)).toBeGreaterThan(0);
    expect(m.hp).toBeLessThan(before);
    world['dealDamage'](p, m, 3, 100);
    expect(firstHit).toHaveBeenCalledTimes(Number(enabled));
    if (enabled) expect(firstHit).toHaveBeenCalledWith(22, expect.objectContaining({ hp: p.hp }));
  }
});

it('未确认的装备不能提前授技，事实不改背包、不激活其他角色的技能', () => {
  const map = spatialMap(20261127, parseSpace(JSON.stringify(sample)));
  const confirm: Array<() => void> = [];
  const world = new World(map, () => .5, {
    save() {},
    transfer(_id, _state, _change, done) { confirm.push(() => done('queued', 500)); },
  });
  const join = (characterId: number) => world.join('训练' + characterId, { send() {} }, 0, undefined,
    undefined, { blade_1: 1 }, null, { characterId, faction: 'stonewatch', appearance: defaultAppearance('male') });
  const a = join(71), b = join(72);
  expect(world.equip(a, 'blade_1')).toBe(true);
  expect(world.useSkill(a, 'chargedStrike', 80)).toBe(false);
  confirm.shift()!();
  expect(world.useSkill(a, 'chargedStrike', 550)).toBe(true);
  expect(world.useSkill(b, 'chargedStrike', 550)).toBe(false);
  expect(world.getSaveState(b)!.items).toEqual({ blade_1: 1 });
});

it('固定种子 1000 步背包与原版路径逐步相等，包含换装、卸装、排序和无效换格', () => {
  const samples = [arena(true), arena(false)];
  for (const { p } of samples) p.bag.slots = [{ item: 'blade_1', count: 1 }, { item: 'axe_1', count: 1 }, { item: 'potion', count: 3 }];
  let seed = 87281;
  const random = (n: number) => (seed = (16807 * seed) % 2147483647) % n;
  const changed = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const op = random(5), a = random(43), b = random(43);
    const [left, right] = samples.map(({ world, p }) => {
      if (op === 0) world.equip(p.id, 'blade_1');
      if (op === 1) world.equip(p.id, 'axe_1');
      if (op === 2) world.unequip(p.id);
      if (op === 3) world.sortInventory(p.id);
      if (op === 4) world.swapInventory(p.id, a, b);
      return world.getSaveState(p.id)!;
    });
    expect(left).toEqual(right);
    changed.add(left!.weapon ?? 'empty');
    const { items, weapon } = left!;
    expect((items.blade_1 ?? 0) + Number(weapon === 'blade_1')).toBe(1);
    expect((items.axe_1 ?? 0) + Number(weapon === 'axe_1')).toBe(1);
    expect(items.potion).toBe(3);
  }
  expect(changed.size).toBe(3);
});

const connectionString = process.env.MMO_TEST_DATABASE_URL;
describe.runIf(connectionString)('PostgreSQL 独立世界存档', () => {
  const schema = 'journal_' + randomUUID().replaceAll('-', '');
  const owner = 'directory/sample/one';
  let pool: Pool, journal: WorldJournal;
  const read = async (id: number) => (await pool.query(`
    SELECT c.items, c.equipment, c.bag_slots, c.hp, f.outcome, x.seq, x.data, x.version
    FROM characters c LEFT JOIN world_facts f ON f.character_id=c.id
    LEFT JOIN world_extension x ON x.character_id=c.id WHERE c.id=$1`, [id])).rows[0];
  const fact = (id: number) => journal.record(id, randomUUID(), async () => {});
  beforeAll(async () => {
    const url = new URL(connectionString!);
    url.searchParams.set('options', '-c search_path=' + schema);
    pool = new Pool({ connectionString: url.href, max: 5 });
    await pool.query('CREATE SCHEMA ' + schema);
    expect((await pool.query('SELECT current_schema() AS name')).rows[0].name).toBe(schema);
    const map = spatialMap(20261127, parseSpace(JSON.stringify(sample)));
    await migrate(pool, map, { kind: 'world', owner });
    await migrate(pool, map, { kind: 'world', owner });
    await pool.query(`INSERT INTO accounts (username, directory_id) SELECT 'tester'||i, i FROM generate_series(1,10) i;
      INSERT INTO characters(account_id,name,x,z) SELECT id,username,1,1 FROM accounts ORDER BY id`);
    journal = new WorldJournal(pool, owner);
  }, 15000);
  afterAll(async () => {
    try { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await pool.end(); }
  });

  it('提交后丢失确认，原队列重试，重启后回放 100 次只有一份药水', async () => {
    const store = new CharacterStore(pool, journal);
    const state = { x: 5, z: 6, hp: 81, weapon: 'blade_1' as const, items: { axe_1: 1, gold: 49 } };
    const confirm = vi.fn();
    const original = journal.record.bind(journal);
    vi.spyOn(journal, 'record').mockImplementationOnce(async (...args) => {
      await original(...args);
      throw new Error('lost reply');
    });
    store.queueFirstHit(1, state, confirm);
    await expect(store.flush()).rejects.toThrow('lost reply');
    expect(store.hasUnsaved(1)).toBe(true);
    expect(store.pendingLootCount).toBe(1);
    await store.flush();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(store.hasUnsaved(1)).toBe(false);
    expect((await pool.query('SELECT count(*)::int n FROM pvp_loot_transfers WHERE character_id=1')).rows[0].n).toBe(1);
    const restart = new WorldJournal(pool, owner);
    for (let i = 0; i < 100; i++) {
      await fact(1);
      expect(await restart.deliver(1)).toEqual({ result: 'potion', seq: 1 });
    }
    expect(await read(1)).toMatchObject({ seq: 1, items: { axe_1: 1, potion: 1, gold: 49 }, hp: 81,
      equipment: { mainHand: 'blade_1' }, data: { firstHit: true } });
  }, 15000);

  it('跨世界、争抢同一凭据、同序号并发写回均被隔离', async () => {
    await fact(2);
    await expect(new WorldJournal(pool, 'wrong').deliver(2)).rejects.toThrow('Wrong journal');
    const both = await Promise.allSettled([journal.deliver(3, 'first-hit:2'), journal.deliver(2)]);
    expect(both.map(r => r.status)).toEqual(['rejected', 'fulfilled']);
    expect((await read(3)).seq).toBeNull();
    await fact(3);
    const attempts = await Promise.allSettled([journal.deliver(3, undefined, 0), journal.deliver(3, undefined, 0)]);
    expect(attempts.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    await expect(journal.deliver(3, undefined, 0)).rejects.toThrow('Stale');
    for (const id of [2, 3]) expect(await read(id)).toMatchObject({ items: { potion: 1 }, seq: 1 });
  });

  it('锁超时、提交前中断、奖励写回失败都能恢复且不留半笔', async () => {
    const old = await read(4);
    await expect(journal.record(4, randomUUID(), async db => {
      await db.query('UPDATE characters SET hp=27 WHERE id=4');
      throw new Error('power loss');
    })).rejects.toThrow('power loss');
    expect(await read(4)).toEqual(old);
    await fact(4);
    const blocker = await pool.connect();
    try {
      await blocker.query('BEGIN; SELECT id FROM characters WHERE id=4 FOR UPDATE');
      await expect(journal.deliver(4)).rejects.toMatchObject({ code: '55P03' });
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
    }
    await pool.query('ALTER TABLE world_extension ADD CONSTRAINT fail_id CHECK (character_id<>4)');
    try { await expect(journal.deliver(4)).rejects.toMatchObject({ code: '23514' }); }
    finally { await pool.query('ALTER TABLE world_extension DROP CONSTRAINT fail_id'); }
    expect(await read(4)).toEqual(old);
    expect(await journal.deliver(4)).toEqual({ seq: 1, result: 'potion' });
  });

  it('坏档隔离，不能用清洗后的背包覆盖旧物品，恢复副本后仍能领取', async () => {
    const prior = await read(9);
    await fact(9);
    await pool.query("UPDATE characters SET items=$1, bag_slots='[]' WHERE id=9", [JSON.stringify({ gold: 27, axe_1: 1 })]);
    const broken = await read(9);
    await expect(journal.deliver(9)).rejects.toThrow('Would alter');
    expect(await read(9)).toEqual(broken);
    await pool.query('UPDATE characters SET items=$1, bag_slots=$2 WHERE id=9',
      [JSON.stringify(prior.items), prior.bag_slots === null ? null : JSON.stringify(prior.bag_slots)]);
    expect(await read(9)).toEqual(prior);
    expect(await journal.deliver(9)).toEqual({ seq: 1, result: 'potion' });
  });

  it('满包延后，旧档副本升级和未来版本拒绝均不洗掉原装备', async () => {
    const slots = Array.from({ length: 40 }, () => ({ item: 'axe_1', count: 1 }));
    await pool.query('UPDATE characters SET bag_slots=$1, items=$2 WHERE id=5',
      [JSON.stringify(slots), JSON.stringify({ axe_1: 40 })]);
    await fact(5);
    expect((await journal.deliver(5)).result).toBe('pending');
    expect((await read(5)).bag_slots).toEqual(slots);
    await pool.query('UPDATE characters SET bag_slots=$1, items=$2 WHERE id=5',
      [JSON.stringify(slots.slice(1)), JSON.stringify({ axe_1: 39 })]);
    expect((await journal.deliver(5)).result).toBe('potion');
    for (const [id, version, hits] of [[6, 0, 1], [7, 0, 33], [8, 7, 1]] as const) {
      await pool.query("INSERT INTO world_extension VALUES ($1,$2,'training',$3,7,$4)", [owner, id, version, JSON.stringify({ hits })]);
      await fact(id);
      const before = await read(id);
      if (id === 6) {
        expect(await journal.deliver(id)).toEqual({ seq: 8, result: 'legacy' });
        expect(await read(id)).toMatchObject({ version: 1, data: { firstHit: true }, items: before.items });
      } else {
        await expect(journal.deliver(id)).rejects.toThrow('Unsupported');
        expect(await read(id)).toEqual(before);
      }
    }
  });
});
