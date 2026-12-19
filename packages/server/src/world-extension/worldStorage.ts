import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { MAP_LAYOUT_VERSION, type WorldManifest } from '@mmo/shared';
import type { Session } from '../auth';

/** 每个命名世界一套独立角色库，所有世界共享一个专用账号目录。 */
export type StoreScope = { kind: 'directory' } | { kind: 'world'; owner: string };
const INSTANCE_LOCK = 725_002;
const ACCOUNT_LOCK = 725_003;

export function validateRecipe(m: WorldManifest): void {
  // 首个实现只允许重用官方河谷生成器，不以用户提交的摘要代替核对。
  const digest = createHash('sha256').update(m.revision + ':' + m.seed).digest('hex');
  if (m.revision !== 'valley-' + MAP_LAYOUT_VERSION || digest !== m.digest)
    throw new Error('World recipe or digest mismatch');
}

export function storeOwner(m: WorldManifest, directory: string): string {
  return [directory, m.id, m.instance, m.seed, m.revision, m.digest].join('/');
}

/** 在已有迁移锁和事务内调用，先验明归属，再允许执行任何地图搬迁。 */
export async function verifyStore(client: PoolClient, scope?: StoreScope): Promise<void> {
  const [{ marked }] = (await client.query("SELECT to_regclass('mmo_world_store') IS NOT NULL AS marked")).rows;
  const expected = scope?.kind === 'directory' ? 'directory' : scope?.owner;
  if (marked) {
    const row = (await client.query('SELECT owner FROM mmo_world_store WHERE slot = 1')).rows[0];
    if (!expected || row?.owner !== expected) throw new Error('Wrong world database');
    return;
  }
  if (!expected) return;
  const existing = await client.query(`SELECT 1 FROM pg_tables WHERE schemaname = current_schema() LIMIT 1`);
  if (existing.rowCount) throw new Error('Refusing to claim a non-empty database');
  await client.query(`CREATE TABLE mmo_world_store (
    slot integer PRIMARY KEY CHECK (slot = 1), owner text NOT NULL, uid uuid NOT NULL DEFAULT gen_random_uuid()
  )`);
  if (scope?.kind === 'directory') {
    await client.query('CREATE TABLE mmo_world_members (instance text PRIMARY KEY, store uuid UNIQUE NOT NULL)');
  }
  await client.query('INSERT INTO mmo_world_store (slot, owner) VALUES (1, $1)', [expected]);
}

/** 已注册的实例必须找到原库，在新库上做任何迁移之前核对。 */
export async function checkStorage(directory: Pool, manifest: WorldManifest, role: Pool): Promise<void> {
  const existing = await directory.query('SELECT store FROM mmo_world_members WHERE instance = $1',
    [manifest.id + '/' + manifest.instance]);
  if (!existing.rowCount) return;
  const marker = await role.query("SELECT to_regclass('mmo_world_store') IS NOT NULL AS found");
  if (!marker.rows[0].found || existing.rows[0].store !== await storeId(role))
    throw new Error('Wrong world database: instance bound to different storage');
}

export async function registerStorage(directory: Pool, manifest: WorldManifest, uid: string): Promise<void> {
  const key = manifest.id + '/' + manifest.instance;
  const accepted = await directory.query(`INSERT INTO mmo_world_members(instance, store) VALUES ($1, $2)
    ON CONFLICT (instance) DO UPDATE SET store = EXCLUDED.store
    WHERE mmo_world_members.store = EXCLUDED.store RETURNING instance`, [key, uid]);
  if (!accepted.rowCount) throw new Error('World is already bound to different storage');
}

export async function storeId(pool: Pool): Promise<string> {
  return (await pool.query('SELECT uid FROM mmo_world_store WHERE slot = 1')).rows[0].uid;
}

/** 本地成员按全局账号唯一映射，本地外键独立分配，不复制密码、不沿用另一服的角色号。 */
export async function installMembership(client: PoolClient): Promise<void> {
  await client.query(`ALTER TABLE accounts ALTER COLUMN password_hash DROP NOT NULL,
    ADD COLUMN directory_id integer NOT NULL UNIQUE, ADD CHECK (password_hash IS NULL)`);
}

export async function localSession(pool: Pool, session: Session): Promise<Session> {
  const saved = await pool.query(`SELECT c.id FROM accounts a JOIN characters c ON c.account_id = a.id
    WHERE a.directory_id = $1 AND a.username = $2 AND c.name = $2`, [session.accountId, session.name]);
  if (saved.rowCount === 1) return { ...session, characterId: saved.rows[0].id };
  const result = await pool.query(`WITH member AS (
    INSERT INTO accounts (directory_id, username) VALUES ($1, $2)
    ON CONFLICT (directory_id) DO UPDATE SET username=EXCLUDED.username
      WHERE accounts.username=EXCLUDED.username RETURNING id, username
    )
    INSERT INTO characters (account_id, name) SELECT id, username FROM member
    ON CONFLICT (account_id) DO UPDATE SET name=EXCLUDED.name WHERE characters.name=EXCLUDED.name
    RETURNING id`, [session.accountId, session.name]);
  if (result.rowCount !== 1) throw new Error('World membership mismatch');
  return { ...session, characterId: result.rows[0].id };
}

/** 专用数据库会话持有锁。断连由 PostgreSQL 收回，宿主同时停止写入。 */
export class WorldLeases {
  private readonly accounts = new Set<number>();
  private constructor(private readonly directory: PoolClient, private readonly role: PoolClient) {}

  static async open(identity: Pool, storage: Pool, instance: string, onLost: (error: Error) => void): Promise<WorldLeases> {
    const role = await storage.connect();
    try {
      const lock = await role.query('SELECT pg_try_advisory_lock($1) AS held', [INSTANCE_LOCK]);
      if (!lock.rows[0].held) throw new Error('World already running');
      const directory = await identity.connect();
      try {
        const active = await directory.query('SELECT pg_try_advisory_lock($1, hashtext($2)) AS held',
          [INSTANCE_LOCK, instance]);
        if (!active.rows[0].held) throw new Error('World already running');
      } catch (error) {
        directory.release(true);
        throw error;
      }
      role.on('error', onLost);
      directory.on('error', onLost);
      return new WorldLeases(directory, role);
    } catch (error) {
      role.release(true);
      throw error;
    }
  }

  // 同一账号的操作由 AccountEntries 串行化。重连不重复增加 PostgreSQL 锁计数。
  async acquire(accountId: number): Promise<boolean> {
    if (this.accounts.has(accountId)) return true;
    const lock = await this.directory.query('SELECT pg_try_advisory_lock($1, $2) AS held', [ACCOUNT_LOCK, accountId]);
    if (!lock.rows[0].held) return false;
    this.accounts.add(accountId);
    return true;
  }
  async release(accountId: number): Promise<void> {
    if (!this.accounts.has(accountId)) return;
    await this.directory.query('SELECT pg_advisory_unlock($1, $2)', [ACCOUNT_LOCK, accountId]);
    this.accounts.delete(accountId);
  }
  close(): void {
    this.directory.release(true);
    this.role.release(true);
  }
}
