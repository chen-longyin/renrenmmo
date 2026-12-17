import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { EMPTY_ALLOCATION, MAX_LEVEL, totalXpForLevel, type AttributeAllocation } from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import { writeLootTransfer } from '../src/pvpLoot';

const connectionString = process.env.MMO_TEST_DATABASE_URL;

describe.runIf(connectionString)('PostgreSQL 永久属性', () => {
  it('033 为旧存档补零，拒绝退点、平移、越级和职业不符', async () => {
    const db = new Client({ connectionString });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query('CREATE SCHEMA attribute_migration_test');
      await db.query('SET LOCAL search_path TO attribute_migration_test');
      await db.query(`CREATE TABLE characters(id int PRIMARY KEY, xp integer NOT NULL, class_id text NOT NULL,
        profession_pending boolean NOT NULL);
        INSERT INTO characters VALUES (1,4100,'archer',false), (2,95700,'mage',true)`);
      await db.query(await readFile(new URL('../migrations/033_character_attributes.sql', import.meta.url), 'utf8'));
      const old = await db.query('SELECT * FROM characters ORDER BY id');
      expect(old.rows[0]).toMatchObject({ strength_points: 0, dexterity_points: 0, intelligence_points: 0, attribute_revision: 0 });
      await db.query('UPDATE characters SET strength_points=2, dexterity_points=2, attribute_revision=1 WHERE id=1');
      for (const assignment of ['strength_points=1,attribute_revision=2', 'strength_points=1,dexterity_points=3,attribute_revision=2',
        'strength_points=3', 'strength_points=4,attribute_revision=2', 'intelligence_points=1,attribute_revision=2',
        'attribute_revision=0', 'xp=0', 'profession_pending=true']) {
        await db.query('SAVEPOINT attempt');
        await expect(db.query('UPDATE characters SET ' + assignment + ' WHERE id=1')).rejects.toMatchObject({ code: '23514' });
        await db.query('ROLLBACK TO SAVEPOINT attempt');
      }
      // 数据库的预算必须与共享成长表每一级的边界一致，差 1 经验也不能提前消费。
      await db.query("INSERT INTO characters(id,xp,class_id,profession_pending) VALUES (3,0,'knight',false)");
      for (let level = 2; level <= MAX_LEVEL; level++) {
        const xp = totalXpForLevel(level);
        const sql = 'UPDATE characters SET xp=$1, strength_points=strength_points+1, attribute_revision=attribute_revision+1 WHERE id=3';
        await db.query('SAVEPOINT early');
        await expect(db.query(sql, [xp - 1])).rejects.toMatchObject({ code: '23514' });
        await db.query('ROLLBACK TO SAVEPOINT early');
        await db.query(sql, [xp]);
      }
      await expect(db.query('UPDATE characters SET strength_points=1, attribute_revision=1 WHERE id=2'))
        .rejects.toMatchObject({ code: '23514' });
    } finally {
      await db.query('ROLLBACK');
      await db.end();
    }
  });

  it('丢失回执后幂等重试，普通存档不覆盖加点，同一版本两次并发仅一笔成功', async () => {
    const db = new Client({ connectionString }), reader = new Client({ connectionString });
    const name = '属性验证' + randomUUID().replaceAll('-', '');
    let account: number | undefined;
    try {
      await Promise.all([db.connect(), reader.connect()]);
      const created = await db.query(`WITH a AS (INSERT INTO accounts(username,password_hash) VALUES ($1,$2) RETURNING id)
        INSERT INTO characters(account_id,name,x,z,class_id) SELECT id,$1,70,70,'mage' FROM a RETURNING id,account_id`,
        [name, randomUUID()]);
      const id: number = created.rows[0].id;
      account = created.rows[0].account_id;
      const state = { x: 70, z: 70, hp: 63, mana: 60.75, weapon: null, items: {}, xp: totalXpForLevel(30) };
      const change = { kind: 'attributes', classId: 'mage', revision: 0,
        increase: { strength: 3, dexterity: 2, intelligence: 6 } } as const;
      let lose = true;
      const store = new CharacterStore({ async query(sql, params) {
        const result = await db.query(sql, params);
        if (lose) { lose = false; throw new Error('确认丢失'); }
        return result;
      } });
      const other = new CharacterStore(reader);
      expect((await other.load(id))?.attributes).toEqual(EMPTY_ALLOCATION);
      let confirms = 0;
      store.queueLoot(id, state, change, (_id, _at, conflict) => { expect(conflict).toBeUndefined(); confirms++; });
      await expect(store.flush()).rejects.toThrow('确认丢失');
      expect(confirms).toBe(0);
      const saved: AttributeAllocation = { ...change.increase, revision: 1 };
      expect(await other.load(id)).toMatchObject({ attributes: saved, xp: state.xp, hp: 63, mana: 60.75 });
      await store.flush();
      expect(confirms).toBe(1);
      store.markDirty(id, state);
      expect((await store.load(id))?.attributes).toEqual(saved);
      await store.flush();
      store.markVitals(id, { x: 71, z: 71, hp: 77, mana: 198.625 });
      await store.flush();
      expect(await other.load(id)).toMatchObject({ attributes: saved, mana: 198.625 });
      const increases = [{ ...change.increase, strength: 1 }, { ...change.increase, strength: 2 }];
      const results = await Promise.all([db, reader].map((c, index) =>
        writeLootTransfer(c, randomUUID(), id, state, { ...change, revision: 1, increase: increases[index] })));
      const applied = results.findIndex(result => !result.conflict);
      expect(results.filter(r => !r.conflict)).toHaveLength(1);
      const actual = { revision: 2, strength: 3 + increases[applied].strength, dexterity: 4, intelligence: 12 };
      expect(results[1 - applied].conflict).toEqual(actual);
      await writeLootTransfer(db, randomUUID(), id, state, { kind: 'inventory' });
      expect((await other.load(id))?.attributes).toEqual(actual);
    } finally {
      try {
        if (account !== undefined) await db.query('DELETE FROM accounts WHERE id=$1 AND username=$2', [account, name]);
      } finally { await Promise.allSettled([db.end(), reader.end()]); }
    }
  });
});
