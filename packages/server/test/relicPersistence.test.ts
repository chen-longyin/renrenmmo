import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { CharacterStore } from '../src/characters';
import type { CharacterState } from '../src/characters';
import { isRelicConflict, loadRelics } from '../src/relicStore';
import type { Cargo, RelicChange } from '../src/relicStore';
import { writeLootTransfer } from '../src/pvpLoot';

it.runIf(process.env.MMO_TEST_DATABASE_URL)('真实存档重试、重启落地、功勋交付和仓库在清理通用凭据后仍然一致', async () => {
  const url = process.env.MMO_TEST_DATABASE_URL!;
  if (new URL(url).searchParams.get('options') !== '-c search_path=dev') throw Error('仅限开发库');
  const db = new Client({connectionString:url});
  await db.connect();
  const key = '北一桥验收' + randomUUID();
  let account: number | undefined;
  try {
    const {rows:[a]} = await db.query(`WITH a AS (INSERT INTO accounts (username,password_hash) VALUES ($1,$2) RETURNING id)
      INSERT INTO characters(account_id,name,x,z) SELECT id,$1,90,85 FROM a RETURNING id,account_id`, [key,randomUUID()]);
    const character = a.id as number;
    account = a.account_id;
    const initial = await loadRelics(db,key);
    const deadline = performance.now()+600000;
    const cargo: Cargo = { id:randomUUID(), revision:1, owner:character, faction:'stonewatch',x:90,z:85,expires:deadline };
    const op: RelicChange = {key, before:0, stock:1, guard:false, nextRefill:initial.depot.nextRefill, cargo, notice:'首次取货'};
    const base: CharacterState = {x:90,z:85,hp:100,weapon:null,items:{potion:2},slots:[{item:'potion',count:2}]};
    let lose = true, sent = 0;
    const store = new CharacterStore({async query(sql,params) {
      const result = await db.query(sql,params);
      if (sql.startsWith('WITH reserved') && lose) {lose=false; throw Error('模拟提交成功后回执丢失');}
      return result;
    }});
    store.queueLoot(character,base,{kind:'relic',change:op},()=>{sent++;});
    await expect(store.flush()).rejects.toThrow('回执丢失');
    expect(sent).toBe(0);
    await store.flush(); expect(sent).toBe(1);
    const stale = writeLootTransfer(db, randomUUID(), character, base, { kind: 'relic', change: op });
    await expect(stale).rejects.toSatisfy(isRelicConflict);
    expect((await db.query('SELECT notice FROM relic_operations WHERE world_key=$1',[key])).rows).toEqual([{notice:'首次取货'}]);
    store.markVitals(character,{x:105,z:91,hp:91});await store.flush();
    const recovered=await loadRelics(db,key);
    expect(recovered.depot).toMatchObject({revision:1,stock:1,guard:false});
    expect(recovered.cargo).toHaveLength(1);
    expect(recovered.cargo[0]).toMatchObject({id:cargo.id,owner:null,x:105,z:91,faction:'stonewatch'});
    expect(recovered.cargo[0].expires).toBeCloseTo(deadline,2);
    const take: RelicChange = {...op,before:1,notice:undefined,cargo:{...cargo,revision:2,x:105,z:91}};
    const saved={...base,x:105,z:91};
    await writeLootTransfer(db,randomUUID(),character,saved,{kind:'relic',change:take});
    const receipt=randomUUID();
    const delivery={kind:'relic' as const,change:{...take,before:2,remove:true as const,cargo:{...take.cargo!,revision:3}},
      assets:{bank:{gold:0,slots:[]},merit:10,earned:10}};
    const after={...saved,items:{gold:60,potion:2}};
    const first=await writeLootTransfer(db,receipt,character,after,delivery);
    const banked={bank:{gold:50,slots:[]},merit:10,earned:10};
    await writeLootTransfer(db,randomUUID(),character,{...after,items:{gold:10,potion:2}},{kind:'village',assets:banked});
    await db.query('DELETE FROM pvp_loot_transfers WHERE id=$1',[receipt]);
    expect(await writeLootTransfer(db,receipt,character,after,delivery)).toEqual(first);
    expect(await new CharacterStore(db).load(character)).toMatchObject({items:{gold:10,potion:2},assets:banked});
    expect((await loadRelics(db,key)).cargo).toEqual([]);
    expect((await db.query('SELECT notice FROM relic_operations WHERE world_key=$1 AND notice IS NOT NULL',[key])).rowCount).toBe(1);
  } finally {
    try {
      await db.query('DELETE FROM relic_cargo WHERE world_key=$1',[key]);
      await db.query('DELETE FROM relic_operations WHERE world_key=$1',[key]);
      await db.query('DELETE FROM relic_depots WHERE world_key=$1',[key]);
      if (account) await db.query('DELETE FROM accounts WHERE id=$1 AND username=$2',[account,key]);
    } finally {await db.end();}
  }
});
