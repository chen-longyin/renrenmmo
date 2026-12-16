import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { ANCIENT_DRAGON, DROP_LIFETIME_MS, PARTY_LOOT_PRIORITY_MS, readQuestState, weekKey } from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import { dragonDropKey } from '../src/dragonChallenge';
import type { DragonBattle } from '../src/dragonChallenge';
import { DragonConflictError, loadDragonCycle, loadDragonRewards, writeDragonBattle } from '../src/dragonStore';
import { loadLootStacks, writeLootTransfer } from '../src/pvpLoot';
import type { LootTransfer } from '../src/pvpLoot';

it.runIf(process.env.MMO_TEST_DATABASE_URL)('整场击杀与个人领取各自丢失回执时，重连恢复同一份奖励和冷却', async () => {
  const url = process.env.MMO_TEST_DATABASE_URL!;
  if (new URL(url).searchParams.get('options') !== '-c search_path=dev') throw Error('此测试只允许开发 schema');
  const writer = new Client({ connectionString: url }), reader = new Client({ connectionString: url });
  const key = '巨龙验收' + randomUUID();
  let account: number | undefined, character: number | undefined;
  await Promise.all([writer.connect(), reader.connect()]);
  try {
    const { rows: [c] } = await writer.query(`WITH a AS (
      INSERT INTO accounts(username,password_hash) VALUES ($1,$2) RETURNING id
    ) INSERT INTO characters(account_id,name,x,z) SELECT id,$1,85,90 FROM a RETURNING id,account_id`, [key, randomUUID()]);
    account = c.account_id;
    character = c.id;
    expect(await loadDragonCycle(reader, key)).toEqual({ defeats: 0, defeatedAt: null });
    const reward = { worldKey: key, encounter: 1, characterId: c.id as number, xp: 1200, gold: 130,
      sigils: 6, embers: 1, items: [], story: true, equipment: 'dragon_pistol' as const,
      equipmentAffixes: [{ kind: 'critRate' as const, tier: 3 as const }] };
    // 固定为提交前的时间，确认数据库保存的是击败时刻而非异步写入时刻。
    const defeatedAt = Date.now() - 5_000;
    const battle: DragonBattle = { worldKey: key, encounter: 1, defeatedAt, rewards: [reward],
      military: [{ id: c.id, name: key, faction: 'stonewatch', source: 'dragon', at: defeatedAt,
        week: weekKey(defeatedAt), points: 4 }],
      equipment: 'blade_5', equipmentAffixes: [],
      candidates: [{ characterId: c.id as number, damage: 1, score: 1 }],
      contributors: [{ characterId: c.id as number, damage: 1, score: 1 }], ownerCharacterId: null,
      mageDrop: { ownerId: c.id as number, item: 'mage_staff_7', count: 1, x: 85, z: 90,
        exclusiveMs: 10_000, lifetimeMs: DROP_LIFETIME_MS,
        party: { eligibleIds: [c.id as number], publicMs: 10_000,
          reserved: { characterId: c.id as number, reservedMs: 10_000 } } },
      drop: { ownerId: c.id as number, item: 'blade_5', count: 1, x: 85, z: 90,
        exclusiveMs: 0, lifetimeMs: DROP_LIFETIME_MS,
        party: { eligibleIds: [c.id as number], publicMs: PARTY_LOOT_PRIORITY_MS } } };
    const state = { x: 85, z: 90, hp: 100, weapon: null, items: { gold: 130, battle_sigil: 6, dragon_ember: 1 },
      xp: 1200, quests: { ...readQuestState(undefined, 1), storyChapter: 7, storyCount: 1 } };
    const lifetime = ANCIENT_DRAGON.reward.privateDropMs;
    const claim: LootTransfer = { kind: 'dragon', worldKey: key, encounter: 1,
      stacks: [{ ownerId: reward.characterId, item: 'dragon_pistol', count: 1, x: 85, z: 90,
        affixes: reward.equipmentAffixes, exclusiveMs: lifetime, lifetimeMs: lifetime }] };
    const acknowledgements: number[] = [], lose = new Set(['battle', 'claim']);
    const store = new CharacterStore({ async query(sql, values) {
      const result = await writer.query(sql, values);
      if (sql.startsWith('WITH advanced') && lose.delete('battle') ||
        sql.startsWith('WITH reserved') && lose.delete('claim')) throw Error('模拟确认丢失');
      return result;
    } });
    const durable = new CharacterStore(reader);
    const pending = async () => (await loadDragonRewards(reader)).filter(row => row.worldKey === key);
    const points = async () => (await reader.query(
      'SELECT week, at_ms::float8 AS at, points FROM military_events WHERE character_id=$1 AND source=$2',
      [c.id, 'dragon'])).rows;
    store.queueDragonBattle(battle, () => acknowledgements.push(-1));
    store.queueLoot(c.id, state, claim, (_id, at) => acknowledgements.push(at));
    await expect(store.flush()).rejects.toThrow('模拟确认丢失');
    const cycle = await loadDragonCycle(reader, key);
    expect(cycle.defeats).toBe(1);
    expect(cycle.defeatedAt).toBeCloseTo(defeatedAt, 0);
    expect(await pending()).toEqual([reward]);
    expect(await points()).toEqual([{ week: weekKey(defeatedAt), at: defeatedAt, points: 4 }]);
    // 场次已经提交而回执丢失时，装备仍须在同一笔事务中可恢复。
    const committed = (await loadLootStacks(reader, Date.now())).filter(row => row.key === dragonDropKey(battle));
    expect(committed).toMatchObject([{ item: 'blade_5', count: 1, partyEligibleIds: [c.id] }]);
    expect(committed[0]!.publicAt).toBe(committed[0]!.settledAt);
    expect(committed[0]!.expiresAt! - committed[0]!.settledAt).toBeCloseTo(DROP_LIFETIME_MS);
    const mageDrop = (await loadLootStacks(reader, Date.now())).find(row => row.key === `${dragonDropKey(battle)}:mage`);
    expect(mageDrop).toMatchObject({ item: 'mage_staff_7', reservedFor: { characterId: c.id } });
    expect(mageDrop!.publicAt! - mageDrop!.settledAt).toBeCloseTo(10_000);
    expect(await durable.load(c.id)).toMatchObject({ xp: 0, items: {} });
    await expect(store.flush()).rejects.toThrow('模拟确认丢失');
    expect(acknowledgements).toEqual([-1]);
    expect(await pending()).toEqual([]);
    expect(await durable.load(c.id)).toMatchObject({ xp: 1200, items: state.items, quests: { storyCount: 1 } });
    await store.flush();
    expect(store.pendingCount).toBe(0);
    expect(await points()).toHaveLength(1);
    expect(await loadDragonCycle(reader, key)).toEqual(cycle);
    const drops = (await loadLootStacks(reader, Date.now())).filter(row => row.ownerId === c.id);
    expect(drops).toContainEqual(expect.objectContaining({ key: dragonDropKey(battle), item: 'blade_5' }));
    const legacy = drops.find(row => row.item === 'dragon_pistol')!;
    expect(legacy).toMatchObject({ count: 1, affixes: reward.equipmentAffixes, settledAt: acknowledgements[1] });
    expect(legacy.expiresAt! - legacy.settledAt).toBeCloseTo(lifetime);
    expect(legacy.publicAt).toBe(legacy.expiresAt);
    await expect(writeDragonBattle(reader, randomUUID(), battle)).rejects.toBeInstanceOf(DragonConflictError);
    await expect(writeLootTransfer(reader, randomUUID(), c.id, { ...state, xp: 5000 }, claim)).rejects.toBeInstanceOf(DragonConflictError);
    expect(await durable.load(c.id)).toMatchObject({ xp: 1200 });

    const second = { ...battle, encounter: 2, military: [], rewards: [{ ...reward, encounter: 2 }] };
    const battleId = randomUUID(), claimId = randomUUID();
    await retryBeforeCommit(writer, reader, db => writeDragonBattle(db, battleId, second));
    await retryBeforeCommit(writer, reader, db => writeLootTransfer(db, claimId, c.id, state, { ...claim, encounter: 2 }));
    const laterDrops = (await loadLootStacks(reader, Date.now())).filter(row => row.key.startsWith(claimId));
    expect(laterDrops).toHaveLength(1);
    // 常规交易记录到期后仍可核对原领取凭据，快照中的新经验不能覆盖已存值。
    await writer.query('DELETE FROM pvp_loot_transfers WHERE id=$1', [claimId]);
    const replay = await writeLootTransfer(reader, claimId, c.id, { ...state, xp: 5000 }, { ...claim, encounter: 2 });
    expect(replay.settledAt).toBe(laterDrops[0]!.settledAt);
    expect(await durable.load(c.id)).toMatchObject({ xp: 1200 });

    // 无人达标仍要推进击败次数和保存地面装备，重试不能多出掉落或个人凭据。
    const equipmentOnly = { ...battle, encounter: 3, military: [], rewards: [], mageDrop: null };
    const nextId = randomUUID();
    const at = await writeDragonBattle(writer, nextId, equipmentOnly);
    expect(at).not.toBeNull();
    expect(await writeDragonBattle(reader, nextId, equipmentOnly)).toBe(at);
    expect((await loadDragonCycle(reader, key)).defeats).toBe(3);
    expect(await points()).toHaveLength(1);
    expect(await pending()).toEqual([]);
    const gear = (await loadLootStacks(reader, Date.now())).filter(row => row.key === dragonDropKey(equipmentOnly));
    expect(gear).toMatchObject([{ item: 'blade_5', settledAt: at, partyEligibleIds: [c.id] }]);
  } finally {
    try {
      if (character !== undefined) await writer.query('DELETE FROM pvp_drops WHERE owner_id=$1', [character]);
      if (account !== undefined) await writer.query('DELETE FROM accounts WHERE id=$1 AND username=$2', [account, key]);
      await writer.query('DELETE FROM world_dragons WHERE world_key=$1', [key]);
    } finally {
      await Promise.all([writer.end(), reader.end()]);
    }
  }
});

/** 第二连接已经在等第一连接的行锁时才提交，覆盖同一句 SQL 的旧快照看不到第一次写入的情况。 */
async function retryBeforeCommit<T>(writer: Client, reader: Client, write: (db: Client) => Promise<T>): Promise<void> {
  const { rows: [{ pid }] } = await reader.query('SELECT pg_backend_pid() AS pid');
  await writer.query('BEGIN');
  let retry: Promise<T> | undefined;
  let open = true;
  try {
    const first = await write(writer);
    retry = write(reader);
    await expect.poll(async () => (await writer.query('SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS waiting', [pid])).rows[0].waiting)
      .toBe(true);
    await writer.query('COMMIT');
    open = false;
    expect(await retry).toEqual(first);
  } finally {
    if (open) await writer.query('ROLLBACK');
    await retry?.catch(() => {});
  }
}
