import { generateMap, generateValley14, VALLEY_V12_SIZE, type GameMap } from '@mmo/shared';
import { migrateValleyPositions, valleyRelocator } from './riverValleyMigration';
import { compactValleyRelocator, ironIsleRelocator } from './compactValleyMigration';
import { readdir, readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { installJournal } from './world-extension/worldJournal';
import { installMembership, verifyStore, type StoreScope } from './world-extension/worldStorage';
import { errorText } from './errors';

const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);
/** 迁移用的咨询锁编号：多个进程同时启动时只有一个在执行迁移。 */
const MIGRATION_LOCK_ID = 725_001;

export function createPool(databaseUrl: string): Pool {
  const pool = new Pool({ connectionString: databaseUrl, max: 10, connectionTimeoutMillis: 5000 });
  // 空闲连接断开时 pg 会在连接池上触发 error，不监听的话进程会直接退出。
  pool.on('error', (err) => console.error(`[db] 空闲连接出错：${errorText(err)}`));
  return pool;
}

/** 同一版本的待执行迁移一起提交，避免中途失败后旧服读到只转换了一半的存档。 */
export async function migrate(pool: Pool, map?: GameMap, scope?: StoreScope): Promise<string[]> {
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_ID]);
    await verifyStore(client, scope);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name       text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const done = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
    const applied = new Set(done.rows.map((r) => r.name));
    const pending = files.filter((file) => !applied.has(file));
    let valley12: GameMap | undefined, valley14: GameMap | undefined;
    for (const file of pending) {
      try {
        const sql = await readFile(new URL(file, MIGRATIONS_DIR), 'utf8');
        await client.query(sql);
        if (scope?.kind !== 'directory' && !map?.space && (file === '026_river_valley.sql' || file === '027_compact_valley.sql')) {
          if (!map?.expansion) throw new Error('坐标迁移需要配置的完整世界地图');
          // 从旧小图连升时，026 的目标和 027 的来源必须是同一张 1024 格河谷。
          valley12 ??= generateMap(map.seed, VALLEY_V12_SIZE);
          const relocate = file === '026_river_valley.sql'
            ? valleyRelocator(valley12) : compactValleyRelocator(valley12, valley14 ??= generateValley14(map.seed));
          await migrateValleyPositions(client, map.seed, relocate);
        }
        if (scope?.kind !== 'directory' && !map?.space && file === '035_iron_isle.sql') {
          if (!map?.expansion?.riverSpans) throw new Error('铁心洲迁移需要配置的完整世界地图');
          await migrateValleyPositions(client, map.seed, ironIsleRelocator(valley14 ??= generateValley14(map.seed), map));
        }
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      } catch (err) {
        throw new Error(`迁移 ${file} 失败：${errorText(err)}`, { cause: err });
      }
    }
    if (scope?.kind === 'world' && applied.size === 0) await installMembership(client);
    if (map?.space?.journal) {
      if (scope?.kind !== 'world') throw new Error('Journal needs a dedicated world');
      await installJournal(client);
    }
    await client.query('COMMIT');
    return pending;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
