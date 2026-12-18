import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { CORE_VEIN_ID, defaultAppearance, MINES, mineWorldKey } from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import type { CharacterState } from '../src/characters';
import { ChestConflictError, loadChestStates, loadLootStacks, writeLootTransfer } from '../src/pvpLoot';

it.runIf(process.env.MMO_TEST_DATABASE_URL)('采矿冷却与行囊幂等落库，穿戴和公开掉落保留宝石及强化', async () => {
  const url = process.env.MMO_TEST_DATABASE_URL!;
  if (new URL(url).searchParams.get('options') !== '-c search_path=dev') throw Error('此测试只允许开发 schema');
  const db = new Client({connectionString:url});
  await db.connect();
  try {
    await db.query('BEGIN');
    const {rows:[c]} = await db.query(`WITH a AS (
      INSERT INTO accounts(username,password_hash) VALUES ($1,$2) RETURNING id
    ) INSERT INTO characters(account_id,name,x,z) SELECT id,$1,55,56 FROM a RETURNING id`,
      ['矿工'+randomUUID(),randomUUID()]);
    const id = c.id as number;
    const store = new CharacterStore(db);
    const objectId = 'mine_stonewatch_a', worldKey = mineWorldKey(20261127,id);
    const snapshot = () => loadChestStates(db,worldKey,[objectId]);
    expect((await snapshot())[0]).toMatchObject({generation:0,until:0});
    const state: CharacterState = {x:55,z:56,hp:94,items:{iron_ore:3, raw_gem:1},weapon:'blade_1',
      equipment:{ mainHand:'blade_1' },weaponGem:'gem_red_3',pickaxe:'steel'};
    const mine = { kind:'chest', worldKey, objectId, generation:0, cooldownMs:MINES.normal.cooldown, stacks:[] } as const;
    const key = randomUUID();
    const first = await writeLootTransfer(db,key,id,state,mine);
    const replay = await writeLootTransfer(db,key,id,{...state,items:{iron_ore:100}},mine);
    expect(replay.settledAt).toBe(first.settledAt);
    expect((await snapshot())[0]).toMatchObject({generation:1,until:expect.closeTo(first.settledAt+MINES.normal.cooldown,1)});
    await expect(writeLootTransfer(db,randomUUID(),id,{...state,items:{}},mine)).rejects.toBeInstanceOf(ChestConflictError);
    expect(await store.load(id)).toMatchObject({items:{iron_ore:3,raw_gem:1},weaponGem:'gem_red_3',pickaxe:'steel'});
    const drop = {ownerId:id, item:'blade_1',count:1,x:55,z:56,enhance:3,gem:'gem_green_1',
      exclusiveMs:0,lifetimeMs:120000} as const;
    await writeLootTransfer(db,randomUUID(),id,state,{kind:'discard',stacks:[drop]});
    expect((await loadLootStacks(db,Date.now())).find(s=>s.ownerId===id))
      .toMatchObject({item:'blade_1',gem:drop.gem,enhance:3});
    store.markDirty(id,{ ...state, weaponGem:undefined, weapon:null,equipment:{} });
    await store.flush();
    const after=await store.load(id);
    expect(after?.weaponGem).toBeUndefined();
    expect(after?.pickaxe).toBe('steel');
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});

it.runIf(process.env.MMO_TEST_DATABASE_URL)('中央矿脉同轮只提交一份背包，重试保留原冷却，另一阵营不获矿', async () => {
  const url = process.env.MMO_TEST_DATABASE_URL!;
  if (new URL(url).searchParams.get('options') !== '-c search_path=dev') throw Error('此测试只允许开发 schema');
  const db = new Client({connectionString:url});
  await db.connect();
  try {
    await db.query('BEGIN');
    const join = async (faction: string) => {
      const { rows: [row] } = await db.query(`WITH a AS (
        INSERT INTO accounts(username,password_hash) VALUES ($1,$2) RETURNING id
      ) INSERT INTO characters(account_id,name,x,z,faction,appearance) SELECT id,$1,362,82,$3,$4 FROM a RETURNING id`,
      ['矿工'+randomUUID(),randomUUID(),faction,defaultAppearance('male')]);
      return row.id as number;
    };
    const west = await join('stonewatch'), east = await join('tidebound');
    const store = new CharacterStore(db);
    const objectId = CORE_VEIN_ID, worldKey = mineWorldKey(west);
    const snapshot = async () => (await loadChestStates(db,worldKey,[objectId]))[0];
    const { generation } = await snapshot();
    const state: CharacterState = { x:362, z:82, hp:94, weapon:null, items:{refined_iron:2}, pickaxe:'steel' };
    const mine = { kind:'chest', worldKey, objectId, generation, cooldownMs:MINES.core.cooldown, stacks:[] } as const;
    const key = randomUUID();
    const first = await writeLootTransfer(db,key,west,state,mine);
    await expect(writeLootTransfer(db,randomUUID(),east,state,mine)).rejects.toBeInstanceOf(ChestConflictError);
    const replay = await writeLootTransfer(db,key,west,{...state,items:{refined_iron:4}},mine);
    expect(replay.settledAt).toBe(first.settledAt);
    expect(await snapshot()).toMatchObject({ generation:generation+1, until:expect.closeTo(first.settledAt+1_200_000,1) });
    expect((await store.load(west))?.items.refined_iron).toBe(2);
    expect((await store.load(east))?.items.refined_iron).toBeUndefined();
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
