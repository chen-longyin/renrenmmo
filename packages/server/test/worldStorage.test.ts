import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { generateMap, selectWorld } from '@mmo/shared';
import { migrate } from '../src/db';
import {
  checkStorage, localSession, registerStorage, storeId, storeOwner, validateRecipe, WorldLeases,
} from '../src/world-extension/worldStorage';

const manifest = {
  id: 'brook', instance: 'one', label: 'A', seed: 20261127, revision: 'valley-16', version: '1.0.0',
  sdk: { major: 1, minMinor: 0 }, required: ['valley'], optional: [],
  digest: 'f61404305e663f7fe660817722244ad172284a93f4cb8244bd74fc9336a91382',
};

it('河谷配方校验种子、版本和内容摘要，纯展示名称不改变归属', () => {
  validateRecipe(manifest);
  expect(() => validateRecipe({ ...manifest, seed: 7 })).toThrow();
  expect(() => validateRecipe({ ...manifest, revision: 'old' })).toThrow();
  expect(() => validateRecipe({ ...manifest, digest: '0'.repeat(64) })).toThrow();
  const renamed = selectWorld(JSON.stringify([{ ...manifest, label: 'B' }]), 'brook');
  expect(storeOwner(renamed.manifest, 'owner')).toEqual(storeOwner(manifest, 'owner'));
  expect(storeOwner(renamed.manifest, 'owner')).not.toEqual(storeOwner(manifest, 'other'));
});

const connectionString = process.env.MMO_TEST_DATABASE_URL;

describe.runIf(connectionString)('独立数据库与迁移锁', () => {
  it('目录不执行河谷搬迁，角色库拒绝错世界、错目录、原版与重复认领', async () => {
    const admin = new Pool({ connectionString });
    const pools = new Map<string, Pool>();
    async function isolated() {
      const schema = 'world_test_' + randomUUID().replaceAll('-', '');
      await admin.query('CREATE SCHEMA ' + schema);
      const uri = new URL(connectionString!);
      uri.searchParams.set('options', '-c search_path=' + schema);
      const pool = new Pool({ connectionString: uri.href });
      pools.set(schema, pool);
      return pool;
    }
    try {
      const directory = await isolated();
      const role = await isolated();
      const legacy = await isolated();
      const scope = { kind: 'directory' as const };
      await migrate(directory, undefined, scope);
      expect(await migrate(directory, undefined, scope)).toEqual([]);
      const key = await storeId(directory);
      const target = { kind: 'world' as const, owner: storeOwner(manifest, key) };
      const map = generateMap(manifest.seed);
      // 验证迁移失败时连首次写入的归属标记也一起回滚。
      await expect(migrate(role, undefined, target)).rejects.toThrow('026');
      expect((await role.query("SELECT to_regclass('mmo_world_store') AS mark")).rows[0].mark).toBeNull();
      const applied = await migrate(role, map, target);
      expect(applied).toEqual(expect.arrayContaining(['026_river_valley.sql', '027_compact_valley.sql', '035_iron_isle.sql']));
      expect(await migrate(role, map, target)).toEqual([]);
      await registerStorage(directory, manifest, await storeId(role));
      await checkStorage(directory, manifest, role);
      await expect(checkStorage(directory, manifest, legacy)).rejects.toThrow('different storage');
      await expect(registerStorage(directory, manifest, randomUUID())).rejects.toThrow();
      await expect(migrate(role, map)).rejects.toThrow('Wrong world');
      await expect(migrate(role, map, scope)).rejects.toThrow('Wrong world');
      await expect(migrate(role, map, { ...target, owner: 'other' })).rejects.toThrow('Wrong world');
      await legacy.query('CREATE TABLE owned (id int)');
      await expect(migrate(legacy, map, target)).rejects.toThrow('non-empty');
      const user = { accountId: 999, name: 'Test', authVersion: 1, characterId: 999 };
      const first = await localSession(role, user);
      expect(first.characterId).not.toEqual(user.characterId);
      expect(await localSession(role, user)).toEqual(first);
      await expect(localSession(role, { ...user, name: 'Other' })).rejects.toThrow();
      const [{ password_hash, directory_id }] = (await role.query('SELECT * FROM accounts')).rows;
      expect(password_hash).toBeNull();
      expect(directory_id).toBe(user.accountId);
      expect((await role.query('SELECT * FROM characters')).rowCount).toBe(1);
    } finally {
      for (const [schema, pool] of pools) {
        await pool.end();
        await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      }
      await admin.end();
    }
  }, 30000);
  it('同一角色库仅供一个服务持有，正常退出和进程连接释放后均可重开', async () => {
    const pool = new Pool({ connectionString });
    const lost = (err: Error) => { throw err; };
    let lease: WorldLeases | undefined;
    try {
      lease = await WorldLeases.open(pool, pool, 'test', lost);
      await expect(WorldLeases.open(pool, pool, 'test', lost)).rejects.toThrow('already running');
      expect(await lease.acquire(15)).toBe(true);
      expect(await lease.acquire(15)).toBe(true);
      await lease.release(15);
      await lease.release(15);
      lease.close();
      lease = undefined;
      lease = await WorldLeases.open(pool, pool, 'test', lost);
      expect(await lease.acquire(15)).toBe(true);
    } finally {
      lease?.close();
      await pool.end();
    }
  });
});
