import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { defaultAppearance } from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import { writeLootTransfer } from '../src/pvpLoot';
const connectionString = process.env.MMO_TEST_DATABASE_URL;
const migrations = new URL('../migrations/', import.meta.url);

describe.runIf(connectionString)('职业迁移与真实 PostgreSQL 存档', () => {
  it('旧号保留装备与进度，新号一次选职；法力同时覆盖普通和背包事务存档', async () => {
    const db = new Client({ connectionString }); await db.connect();
    try {
      await db.query('BEGIN');
      await db.query('CREATE SCHEMA mmo_mage_migration_test');
      await db.query('SET LOCAL search_path TO mmo_mage_migration_test');
      const files = (await readdir(migrations)).filter(f => f.endsWith('.sql')).sort();
      for (const file of files.filter(f => f < '019')) await db.query(await readFile(new URL(file, migrations), 'utf8'));
      await db.query(`WITH a AS (INSERT INTO accounts(username,password_hash) VALUES ('迁移旧号','测试'),('新法师','测试') RETURNING id,username)
        INSERT INTO characters(account_id,name) SELECT id,username FROM a ORDER BY id`);
      await db.query(`UPDATE characters SET faction='stonewatch',appearance=$1,x=80,z=80,hp=90,xp=200,items='{"gold":25}',equipment='{"mainHand":"sword"}' WHERE id=1`, [JSON.stringify(defaultAppearance('male'))]);
      await db.query(await readFile(new URL('019_mage_class.sql', migrations), 'utf8'));
      for (const file of files.filter(f => f >= '020' && f < '025')) await db.query(await readFile(new URL(file, migrations), 'utf8'));
      const store = new CharacterStore(db);
      const profile = { faction: 'stonewatch' as const, appearance: defaultAppearance('female'), classId: 'mage' as const };
      await store.chooseCharacter(2, profile, { x: 80, z: 80 });
      await store.chooseCharacter(2, { ...profile, classId: 'adventurer' }, { x: 90, z: 90 });
      // 复现旧进程冻结的交易，在线迁移后必须能以原编号重试，不能重发物品。
      const id = randomUUID();
      const retry = () => writeLootTransfer(db, id, 2,
        { x: 80, z: 80, hp: 90, mana: 94.5, items: { gold: 1 }, weapon: null }, { kind: 'inventory' });
      await db.query('SAVEPOINT old_mana');
      // 按 024 版的字段复现旧写入。028 才新增专注列。
      await expect(db.query('UPDATE characters SET mana = $1 WHERE id = 2', [94.5])).rejects.toMatchObject({ code: '22P02' });
      await db.query('ROLLBACK TO SAVEPOINT old_mana');
      for (const file of files.filter(f => f >= '025')) await db.query(await readFile(new URL(file, migrations), 'utf8'));
      expect(await store.load(1)).toMatchObject({ mana: 0, hp: 90, xp: 200, items: { gold: 25 }, equipment: { mainHand: 'sword' }, profile: { classId: 'adventurer' } });
      expect(await store.load(2)).toMatchObject({ mana: 100, x: 80, profile: { classId: 'mage' } });
      const receipt = await retry();
      expect(await store.load(2)).toMatchObject({ mana: 94.5, items: { gold: 1 } });
      store.markVitals(2, { x: 81, z: 82, hp: 99, mana: 94.75 }); await store.flush();
      expect(await retry()).toEqual(receipt);
      expect(await store.load(2)).toMatchObject({ mana: 94.75, x: 81 });
      const saved = { x: 81, z: 82, hp: 99, mana: 22.25, items: { gold: 8 }, weapon: null, quests: { ...(await store.load(2))!.quests!, mageInitiationClaimed: true } };
      store.markDirty(2, saved); await store.flush();
      expect(await store.load(2)).toMatchObject({ mana: 22.25, items: { gold: 8 }, quests: { mageInitiationClaimed: true } });
      let committed = false;
      store.queueLoot(2, { ...saved, mana: 62.5, items: { gold: 8, apprentice_pistol: 1 } }, { kind: 'inventory' }, () => { committed = true; });
      await store.flush();
      expect(committed).toBe(true);
      expect(await store.load(2)).toMatchObject({ mana: 62.5, items: { gold: 8, apprentice_pistol: 1 }, quests: { mageInitiationClaimed: true } });
      for (const value of [-1, NaN, Infinity, -Infinity]) {
        await db.query('SAVEPOINT invalid_mana');
        await expect(db.query('UPDATE characters SET mana = $1 WHERE id = 2', [value])).rejects.toMatchObject({ code: '23514' });
        await db.query('ROLLBACK TO SAVEPOINT invalid_mana');
      }
    } finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
  });
});
