// 角色扩展只消费服务端已确认的事实，业务奖励仍经宿主结算。
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import { trainingStep, type Progress } from './trainingProgress';
import { bagTotals, putInBag, readBag } from '@mmo/shared';

const namespace = 'training';
const firstHit = (id: number) => 'first-hit:' + id;

/** Runs under the existing migration lock, only for a verified, opted-in world. */
export async function installJournal(db: PoolClient): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS world_extension (
      owner text NOT NULL, character_id integer NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      namespace text NOT NULL, version integer NOT NULL, seq integer NOT NULL CHECK (seq >= 0),
      data jsonb NOT NULL CHECK (octet_length(data::text) <= 4096),
      PRIMARY KEY (owner, character_id, namespace)
    );
    CREATE TABLE IF NOT EXISTS world_facts (
      owner text NOT NULL, namespace text NOT NULL, event_id text NOT NULL,
      character_id integer NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      transfer_id uuid NOT NULL UNIQUE, outcome text CHECK (outcome IN ('potion', 'legacy')),
      PRIMARY KEY (owner, namespace, event_id)
    )`);
}

export class WorldJournal {
  constructor(private readonly pool: Pool, private readonly owner: string) {}

  private async transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    let discard = false;
    try {
      await db.query("BEGIN; SET LOCAL lock_timeout = '750ms'; SET LOCAL statement_timeout = '3s'");
      const store = await db.query('SELECT owner FROM mmo_world_store WHERE slot = 1');
      if (store.rows[0]?.owner !== this.owner) throw new Error('Wrong journal database');
      const result = await run(db);
      await db.query('COMMIT');
      return result;
    } catch (err) {
      try { await db.query('ROLLBACK'); } catch { discard = true; }
      throw err;
    } finally {
      db.release(discard);
    }
  }

  /** Save the native inventory checkpoint and the durable fact together, even on a lost reply. */
  record<T>(id: number, transfer: string, write: (db: PoolClient) => Promise<T>): Promise<T> {
    return this.transaction(async db => {
      const result = await write(db);
      await db.query(`INSERT INTO world_facts (owner, namespace, event_id, character_id, transfer_id)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (owner, namespace, event_id) DO NOTHING`,
      [this.owner, namespace, firstHit(id), id, transfer]);
      return result;
    });
  }

  /** Offline entry only. Character lock precedes progress and receipt locks. */
  deliver(id: number, event = firstHit(id), expectedSeq?: number) {
    return this.transaction(async db => {
      if (event !== firstHit(id)) throw new Error('Wrong event recipient');
      const key = [this.owner, namespace, id];
      const row = (await db.query('SELECT items, bag_slots FROM characters WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!row) throw new Error('Unknown journal character');
      const old = (await db.query<Progress>(`SELECT version, seq, data FROM world_extension
        WHERE owner=$1 AND namespace=$2 AND character_id=$3 FOR UPDATE`, key)).rows[0];
      const seq = old?.seq ?? 0;
      if (expectedSeq !== undefined && expectedSeq !== seq) throw new Error('Stale training save');
      const current = trainingStep(old);
      const fact = (await db.query<{ character_id: number; outcome: 'potion' | 'legacy' | null }>(`
        SELECT character_id, outcome FROM world_facts
        WHERE owner=$1 AND namespace=$2 AND event_id=$3 FOR UPDATE`, [this.owner, namespace, event])).rows[0];
      if (fact && fact.character_id !== id) throw new Error('Wrong event recipient');
      if (fact?.outcome && !current.data.firstHit) throw new Error('Training receipt mismatch');
      if (fact?.outcome || (!fact && old?.version !== 0)) return { seq, result: fact?.outcome ?? 'none' };

      const next = fact ? trainingStep(old, 'first-hit') : current;
      let result = 'migrated';
      if (fact) {
        result = next.reward ? 'potion' : 'legacy';
        if (next.reward === 'training-supply') {
          const bag = readBag(row.items, row.bag_slots);
          if (!isDeepStrictEqual(bagTotals(bag), row.items) ||
              (row.bag_slots !== null && !isDeepStrictEqual(bag.slots, row.bag_slots)))
            throw new Error('Would alter existing bag');
          if (!putInBag(bag, 'potion', 1)) return { seq, result: 'pending' };
          await db.query(`UPDATE characters SET items=$2, bag_slots=$3, updated_at=now() WHERE id=$1`,
            [id, JSON.stringify(bagTotals(bag)), JSON.stringify(bag.slots)]);
        }
        await db.query(`UPDATE world_facts SET outcome=$4 WHERE owner=$1 AND namespace=$2 AND event_id=$3`,
          [this.owner, namespace, event, result]);
      }
      const saved = await db.query(`INSERT INTO world_extension (owner, namespace, character_id, version, seq, data)
        VALUES ($1,$2,$3,$6,$4::int + 1,$5)
        ON CONFLICT (owner, character_id, namespace) DO UPDATE
          SET version=excluded.version, seq=excluded.seq, data=excluded.data WHERE world_extension.seq=$4`,
      [...key, seq, JSON.stringify(next.data), next.version]);
      if (saved.rowCount !== 1) throw new Error('Stale training save');
      return { seq: seq + 1, result };
    });
  }
}
