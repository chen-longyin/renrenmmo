import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { forestWorldKey, HEARTH_BURN_MS, TIMBER_REGROW_MS } from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import type { CharacterState } from '../src/characters';
import { ChestConflictError, loadChestStates, writeLootTransfer } from '../src/pvpLoot';

it.runIf(process.env.MMO_TEST_DATABASE_URL)('林场轮次与木料同笔持久化，重复确认不发料、不添火，过期使用下一轮', async () => {
  const url=process.env.MMO_TEST_DATABASE_URL!;
  if (new URL(url).searchParams.get('options') !== '-c search_path=dev') throw Error('此测试只允许开发 schema');
  const db=new Client({connectionString:url});
  await db.connect();
  try {
    await db.query('BEGIN');
    const make=async ()=>{
      const {rows:[row]}=await db.query(`WITH a AS (
        INSERT INTO accounts(username,password_hash) VALUES ($1,$2) RETURNING id
      ) INSERT INTO characters(account_id,name,x,z) SELECT id,$1,20,21 FROM a RETURNING id`,
        ['樵夫'+randomUUID(),randomUUID()]);
      return row.id as number;
    };
    const first=await make(), second=await make(), store=new CharacterStore(db);
    const worldKey=forestWorldKey(first), tree='timber_birch_b', fire='hearth_birch';
    const fetch=async (id:string)=>(await loadChestStates(db,worldKey,[id]))[0];
    const state=(items:CharacterState['items']):CharacterState=>({x:20,z:21,hp:70,items,weapon:null});
    const timber={kind:'chest',worldKey,objectId:tree,generation:(await fetch(tree)).generation,
      cooldownMs:TIMBER_REGROW_MS,stacks:[]} as const;
    const light={...timber,objectId:fire,generation:(await fetch(fire)).generation,cooldownMs:HEARTH_BURN_MS};
    const key=randomUUID(), split=randomUUID(), ignite=randomUUID();
    const cut=await writeLootTransfer(db,key,first,state({wood_log:1}),timber);
    await expect(writeLootTransfer(db,randomUUID(),second,state({wood_log:1}),timber)).rejects.toBeInstanceOf(ChestConflictError);
    expect(await fetch(tree)).toMatchObject({generation:timber.generation+1,until:expect.closeTo(cut.settledAt+TIMBER_REGROW_MS,1)});
    expect((await store.load(second))?.items.wood_log).toBeUndefined();
    await writeLootTransfer(db,split,first,state({firewood:2}),{kind:'inventory'});
    expect((await store.load(first))?.items.firewood).toBe(2);
    const flame=await writeLootTransfer(db,ignite,first,state({firewood:1}),light);
    await writeLootTransfer(db,key,first,state({wood_log:1}),timber);
    await writeLootTransfer(db,split,first,state({firewood:4}),{kind:'inventory'});
    const replay=await writeLootTransfer(db,ignite,first,state({}),light);
    expect(replay.settledAt).toBe(flame.settledAt);
    expect(await fetch(fire)).toMatchObject({generation:light.generation+1,until:expect.closeTo(flame.settledAt+HEARTH_BURN_MS,1)});
    const loaded=await store.load(first);
    expect(loaded?.items.firewood).toBe(1);
    expect(loaded?.items.wood_log).toBeUndefined();
    for (const job of [timber,light]) {
      const next={...job,generation:job.generation+1};
      await expect(writeLootTransfer(db,randomUUID(),second,state({}),next)).rejects.toBeInstanceOf(ChestConflictError);
      await db.query("UPDATE world_chests SET ready_at=now()-interval '1 second' WHERE world_key=$1 AND object_id=$2",[worldKey,job.objectId]);
      await writeLootTransfer(db,randomUUID(),second,state(job===timber ? {wood_log:1} : {}),next);
      expect((await fetch(job.objectId)).generation).toBe(job.generation+2);
    }
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
