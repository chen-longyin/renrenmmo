import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import {
  BAG_SIZE, bagTotals, craftMilitary, militarySupplies, newVillageAssets, readBag, totalXpForLevel, weekKey,
} from '@mmo/shared';
import { claimParcel } from '../src/reshape';
import { CharacterStore } from '../src/characters';
import { MilitaryLedger } from '../src/military';
import { loadMilitary } from '../src/militaryStore';
import { writeLootTransfer } from '../src/pvpLoot';

it.runIf(process.env.MMO_TEST_DATABASE_URL)('军功、周榜与军需跟随原事务，提交后丢回执和重启不重复', async () => {
  const url = process.env.MMO_TEST_DATABASE_URL!;
  if (new URL(url).searchParams.get('options') !== '-c search_path=dev') throw Error('仅限开发库');
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query('BEGIN');
    const now = Date.now();
    const make = async (faction: 'stonewatch' | 'tidebound') => {
      const name = randomUUID();
      const {rows:[row]} = await db.query(`WITH a AS (
        INSERT INTO accounts (username,password_hash) VALUES ($1,$2) RETURNING id
      ) INSERT INTO characters(account_id,name,x,z,merit,lifetime_merit)
        SELECT id,$1,51,52,10,50 FROM a RETURNING id`, [name,randomUUID()]);
      return {characterId: row.id as number, name, level: 20, faction};
    };
    const a = await make('stonewatch'), b = await make('stonewatch'), enemy = await make('tidebound');
    const initial = {x:51,z:52,hp:0,items:{},weapon:null};
    const ledger = new MilitaryLedger();
    const military = [...ledger.reserve(a, 'kill', now + 0.25, enemy), ...ledger.reserve(b, 'assist', now + 0.25, enemy)];
    let lose = true;
    const store = new CharacterStore({async query(sql,params) {
      const result = await db.query(sql,params);
      if (lose) { lose = false; throw Error('模拟回执丢失'); }
      return result;
    }});
    store.queueLoot(enemy.characterId, initial, {kind:'death', stacks:[], military},
      () => military.forEach(e => ledger.confirm(e)));
    await expect(store.flush()).rejects.toThrow('模拟回执丢失');
    expect(ledger.status(a.characterId, now).total).toBe(0);
    expect(ledger.status(a.characterId, now).rank).toBeUndefined();
    await store.flush();
    expect(ledger.status(a.characterId, now)).toMatchObject({ total: 10, rank: 0 });
    for (let i = 0; i < 5; i++) {
      const delivery = ledger.reserve(a, 'delivery', now);
      await writeLootTransfer(db, randomUUID(), a.characterId, initial, { kind: 'inventory', military: delivery });
      ledger.confirm(delivery[0]);
    }
    const supply = ledger.reserve(a, 'supply', now);
    const id = randomUUID();
    for (let i = 0; i < 2; i++) await writeLootTransfer(db,id,a.characterId,
      {...initial,items:{potion:2,rations:2,battle_sigil:1}}, {kind:'inventory', military:supply});
    ledger.confirm(supply[0]);
    // 护送随同队交付者的存档结算，不改护送者已领取的背包。
    const escort = ledger.reserve(a, 'escort', now);
    await writeLootTransfer(db, randomUUID(), b.characterId, initial, { kind: 'inventory', military: escort });
    ledger.confirm(escort[0]);
    const next = await make('tidebound');
    await writeLootTransfer(db, randomUUID(), next.characterId, initial,
      { kind: 'death', stacks: [], military: ledger.reserve(a, 'kill', now, next) });
    const after = await store.load(a.characterId);
    expect(after?.items).toMatchObject({potion:2,rations:2,battle_sigil:1});
    expect(after?.assets).toMatchObject({merit:10,earned:50});
    const reloaded = new MilitaryLedger();
    reloaded.restore(await loadMilitary(db, now));
    expect(reloaded.status(a.characterId, now)).toMatchObject({ rank: 1, total: 40, combat: 18,
      current: { total: 40, combat: 18, opponents: 2, transport: 22, claimed: true, claimedRank: 0 } });
    expect(reloaded.status(b.characterId, now)).toMatchObject({total:5,combat:5,current:{opponents:0}});
    expect(reloaded.reserve(enemy,'kill',now+1,a)).toEqual([]);

    // 缺失的宝箱轮次撤销其角色的战败存档。反向击杀改为有效，写入后再丢一次回执。
    store.onChestConflict = (_id, _key, _obj, discarded) => {
      reloaded.cancel(discarded);
      lose = true;
    };
    store.queueLoot(next.characterId, initial, { kind: 'chest', worldKey: randomUUID(), objectId: 'absent',
      generation: 0, cooldownMs: 50, stacks: [] }, () => { throw Error('冲突不应确认'); });
    for (const [actor, victim] of [[b, next], [next, b]]) {
      const military = reloaded.reserve(actor, 'kill', now, victim);
      store.queueLoot(victim.characterId, initial, { kind: 'death', stacks: [], military },
        () => military.forEach(e => reloaded.confirm(e)));
    }
    await expect(store.flush()).rejects.toThrow('模拟回执丢失');
    expect(reloaded.status(next.characterId, now).total).toBe(0);
    await store.flush();
    expect(reloaded.status(next.characterId, now).total).toBe(12);
    expect(reloaded.status(b.characterId, now).total).toBe(5);

    const week = '1999-01-04';
    const standings = {week,winners:[{id:a.characterId,name:a.name,faction:a.faction,board:'combat' as const}]};
    let confirmed = 0;
    lose = true;
    store.queueResults(standings, () => {confirmed++;});
    await expect(store.flush()).rejects.toThrow('模拟回执丢失');
    await store.flush();
    const archive = new MilitaryLedger();
    archive.restore(await loadMilitary(db,now));
    expect(confirmed).toBe(1);
    expect(archive.status(a.characterId,now).history.combat).toBe(1);
    expect(archive.status(a.characterId,now).week).toBe(weekKey(now));
    expect(archive.status(a.characterId,now).title).toBeUndefined();
    expect(archive.status(next.characterId, now)).toMatchObject({ total: 12, combat: 12, current: { opponents: 1 } });
    expect(archive.status(b.characterId, now).total).toBe(5);
    expect(archive.reserve(b, 'kill', now + 1, next)).toEqual([]);
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});

it.runIf(process.env.MMO_TEST_DATABASE_URL)('军装费用、退装待领与大元帅补给按同一事务号重试只生效一次', async () => {
  const url = process.env.MMO_TEST_DATABASE_URL!;
  if (new URL(url).searchParams.get('options') !== '-c search_path=dev') throw Error('仅限开发库');
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query('BEGIN');
    const { rows: [row] } = await db.query(`WITH a AS (
      INSERT INTO accounts (username,password_hash) VALUES ($1,$2) RETURNING id
    ) INSERT INTO characters(account_id,name,x,z,merit,lifetime_merit)
      SELECT id,$1,51,52,40,500 FROM a RETURNING id`, [randomUUID(), randomUUID()]);
    const id = Number(row.id), store = new CharacterStore(db), now = Date.now();
    const state = { x: 51, z: 52, hp: 80, xp: totalXpForLevel(30), weapon: null };
    const bag = readBag({ gold: 800, military_steel: 12 });
    const result = craftMilitary({ classId:'mage', level:30, rank:15, bag, merit:40 }, { item:'mil_mage_7_head' });
    if (typeof result === 'string') throw Error(result);
    const creation = randomUUID();
    const assets = { ...newVillageAssets(), merit: result.merit, earned: 500 };
    for (let i = 0; i < 2; i++) await writeLootTransfer(db, creation, id,
      { ...state, items: bagTotals(result.bag), slots: result.bag.slots }, { kind: 'village', assets });
    expect(await store.load(id)).toMatchObject({ items:{ mil_mage_7_head:1 }, assets:{ merit:0, earned:500 } });

    const supply = randomUUID(), rewards = militarySupplies(result.bag, 15)!;
    const event = { id, name: '测试元帅', at: now, faction: 'stonewatch' as const, week: weekKey(now),
      source:'supply' as const, supplyRank:15, points:0 };
    for (let i = 0; i < 2; i++) await writeLootTransfer(db, supply, id,
      { ...state, items: bagTotals(rewards), slots: rewards.slots }, { kind:'inventory', military:[event] });
    expect((await store.load(id))?.items).toMatchObject({ battle_sigil:7, mil_mage_7_head:1 });
    const ledger = new MilitaryLedger();
    ledger.restore(await loadMilitary(db, now));
    expect(ledger.status(id, now).current).toMatchObject({ claimed:true, claimedRank:15 });
    const full = readBag({ sword:BAG_SIZE });
    const returnedGear = [{ item:'mil_mage_7_head' as const, count:1, enhance:10,
      affixes:[{ kind:'critRate' as const, tier:3 as const }] }];
    const removal = randomUUID();
    for (let i = 0; i < 2; i++) await writeLootTransfer(db, removal, id,
      { ...state, items:bagTotals(full), slots:full.slots, equipment:{} }, { kind:'inventory', returnedGear });
    const saved = (await store.load(id))!;
    expect(saved.parcel?.items).toEqual(returnedGear);
    await claimParcel(db, id, saved);
    expect((await store.load(id))?.parcel?.items).toEqual(returnedGear);
    full.slots[7] = null;
    const leaving = { ...state, items: bagTotals(full), slots: full.slots };
    await writeLootTransfer(db, randomUUID(), id, leaving, { kind:'inventory' });
    // 下线全量存档尚未写回就重新登录，补领取得的装备不能再被这份旧行囊覆盖。
    store.markDirty(id, leaving);
    const joining = (await store.load(id, { canClaimParcel: () => true, flush: () => store.flush() }))!;
    await claimParcel(db, id, joining);
    expect(joining.slots?.[7]).toEqual(returnedGear[0]);
    expect(joining.parcel).toBeUndefined();
    await store.flush();
    const reloaded = (await store.load(id))!;
    expect(reloaded.slots?.[7]).toEqual(returnedGear[0]);
    expect(reloaded.parcel).toBeUndefined();
    await claimParcel(db, id, reloaded);
    expect((await store.load(id))?.items.mil_mage_7_head).toBe(1);
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
