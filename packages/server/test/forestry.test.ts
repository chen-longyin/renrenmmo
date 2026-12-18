import { expect, it } from 'vitest';
import { BAG_SIZE, HEARTH_BURN_MS, MINING_MS, TIMBER_REGROW_MS, bagTotals, defaultAppearance, emptyMap, forestWorldKey } from '@mmo/shared';
import type { CampAction, Faction, Inventory, ServerMsg, WorldObject } from '@mmo/shared';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';

const at={x:50,z:52};
const tree='timber_pine_a', fire='hearth_pine';
const objects:WorldObject[]=[
  {id:tree, at, x:50,z:50.87,kind:'timber',model:'Pine_4',name:'林木'},
  {id:fire, at, x:51,z:50.75,kind:'hearth',model:'FirePit',name:'营火'},
];
function setup(store?:WorldPersistence) {
  return new World({...emptyMap(),sites:{objects,props:[]}},()=>.99,store);
}
function join(w:World,items:Inventory={},faction:Faction='stonewatch',pos=at) {
  const messages:ServerMsg[]=[];
  const id=w.join('樵夫'+w.playerCount,{send:m=>messages.push(m)},-20_000,pos,52,items,null,
    {characterId:w.playerCount+1,appearance:defaultAppearance('female'),faction});
  return {id,messages,items:()=>w.getPlayer(id)!.items, camp:(action:CampAction,requestId:number,now:number)=>
    w.campAction(id,{t:'campAction',id:fire,action,requestId},now)};
}

it('双方共抢同一棵树，打断立即释放，落叶后十分钟才能再次领取',()=>{
  const w=setup(),a=join(w),b=join(w,{},'tidebound');
  expect(w.interact(a.id,tree,0)).toBe(true);
  expect(w.interact(b.id,tree,1)).toBe(false);
  expect(b.messages).toContainEqual({t:'workPose',id:a.id,pose:{objectId:tree,x:50,z:50.87,tool:'axe',startedAt:0}});
  const c=join(w);
  expect(c.messages).toContainEqual({t:'enter',entities:expect.arrayContaining([
    expect.objectContaining({id:a.id,work:expect.objectContaining({tool:'axe',startedAt:0})}),
  ])});
  w.moveTo(a.id,51,52,10);
  expect(w.interact(b.id,tree,20)).toBe(true);
  w.tick(20+MINING_MS-1);
  expect(b.items().wood_log).toBeUndefined();
  w.tick(20+MINING_MS);
  expect(b.items().wood_log).toBe(1);
  expect(a.items().wood_log).toBeUndefined();
  expect(w.dropCount).toBe(0);
  expect(w.interact(c.id,tree,20+MINING_MS+TIMBER_REGROW_MS-1)).toBe(false);
  w.tick(20+MINING_MS+TIMBER_REGROW_MS);
  expect(w.interact(c.id,tree,20+MINING_MS+TIMBER_REGROW_MS)).toBe(true);
  w.disconnect(c.id);
  expect(w.interactions.forest.get(tree)?.phase).toBe('ready');
});

it('同一木墩只允许一人劈柴，明确点火后双方均可休息，火灭终止，重复意图不扣料',()=>{
  const w=setup(), a=join(w,{wood_log:2}), b=join(w,{wood_log:1,firewood:2},'tidebound');
  expect(a.camp('split',1,0)).toBe(true);
  expect(b.camp('split',1,10)).toBe(false);
  w.tick(4000);
  expect(a.items()).toMatchObject({wood_log:1,firewood:2});
  expect(a.camp('split',1,4010)).toBe(false);
  expect(w.interact(b.id,fire,4020)).toBe(false);
  expect(a.camp('light',2,4100)).toBe(true);
  expect(a.items().firewood).toBe(1);
  expect(b.camp('light',2,4200)).toBe(false);
  expect(b.items().firewood).toBe(2);
  expect(w.interact(b.id,fire,4500)).toBe(true);
  const hp=w.getPlayer(b.id)!.hp;
  w.tick(5500);
  expect(w.getPlayer(b.id)!.hp).toBeGreaterThanOrEqual(hp+2);
  expect(a.camp('split',3,5500)).toBe(true);
  w.tick(9500);
  expect(a.items().firewood).toBe(3);
  expect(b.messages).toContainEqual({t:'restPose',id:b.id,at:{x:51,z:50.75}});
  w.tick(4100+HEARTH_BURN_MS);
  expect(w.interactions.forest.get(fire)?.phase).toBe('ready');
  expect(b.messages).toContainEqual({t:'restPose',id:b.id,at:null});
  expect(w.interact(a.id,fire,4100+HEARTH_BURN_MS)).toBe(false);
  expect(a.camp('light',2,4100+HEARTH_BURN_MS)).toBe(false);
  expect(a.items().firewood).toBe(3);
});

it('伐木、劈柴均受伤中断并保留材料，战斗保护期、满包和错误位置不能采集',()=>{
  const w=setup(), a=join(w,{wood_log:1}), b=join(w,{},'tidebound');
  expect(w.interact(a.id,tree,0)).toBe(true);
  w.setTarget(b.id,a.id);
  w.tick(100);
  expect(w.interactions.forest.get(tree)?.phase).toBe('ready');
  expect(a.camp('split',1,200)).toBe(false);
  w.setTarget(b.id,0);
  w.tick(16_000);
  expect(a.camp('split',2,16_000)).toBe(true);
  w.setTarget(b.id,a.id);
  w.tick(16_100);
  w.tick(20_100);
  expect(a.items().wood_log).toBe(1);
  expect(a.items().firewood).toBeUndefined();
  const full=join(w,{blade_1:BAG_SIZE}), far=join(w,{wood_log:1,firewood:1},'stonewatch',{x:61,z:53});
  expect(w.interact(full.id,tree,21000)).toBe(false);
  expect(w.interact(far.id,tree,21000)).toBe(false);
  expect(far.camp('split',1,21000)).toBe(false);
  expect(far.camp('light',2,21000)).toBe(false);
});

it('保存确认以前不发布树桩、火焰和背包，恢复沿用原世界键、轮次和时间',()=>{
  const writes:Parameters<WorldPersistence['transfer']>[]=[];
  const w=setup({save(){},transfer(...args){writes.push(args);}});
  const a=join(w,{firewood:1}), b=join(w,{firewood:1});
  expect(w.interact(a.id,tree,0)).toBe(true);
  a.messages.length=0;
  w.tick(MINING_MS);
  w.tick(8000);
  expect(writes).toHaveLength(1);
  expect(writes[0][2]).toMatchObject({kind:'chest',worldKey:forestWorldKey(emptyMap().seed),objectId:tree,generation:0,stacks:[]});
  expect(w.interactions.forest.get(tree)?.phase).toBe('settling');
  expect(a.messages.some(m=>m.t==='inv')).toBe(false);
  writes[0][3]('wood',8100);
  expect(a.messages.filter(m=>m.t==='inv')).toHaveLength(1);
  expect(a.camp('light',1,8400)).toBe(true);
  expect(b.camp('light',1,8500)).toBe(false);
  expect(w.interact(b.id,fire,8600)).toBe(false);
  expect(writes).toHaveLength(2);
  writes[1][3]('flame',9000);
  const other=setup();
  other.interactions.restoreForest([...w.interactions.forest.values()],10_000);
  expect(other.interactions.forest.get(tree)).toMatchObject({generation:1,phase:'cooldown',until:8100+TIMBER_REGROW_MS});
  expect(other.interactions.forest.get(fire)).toMatchObject({generation:1,phase:'cooldown',until:9000+HEARTH_BURN_MS});
  const c=join(other);
  expect(other.interact(c.id,tree,11000)).toBe(false);
  expect(other.interact(c.id,fire,11100)).toBe(true);
});

it.each(['chop', 'split', 'light'] as const)('林场 %s 结算中断线重连，确认后只向新连接发一次背包', job => {
  const writes: Parameters<WorldPersistence['transfer']>[] = [];
  const w = setup({ save() {}, transfer(...args) { writes.push(args); } });
  const a = join(w, { wood_log: 1, firewood: 2 });
  const objectId = job === 'chop' ? tree : fire;
  const act = (now: number) => job === 'chop' ? w.interact(a.id, tree, now) : a.camp(job, 1, now);
  a.messages.length = 0;
  expect(act(0)).toBe(true);
  w.tick(MINING_MS);
  expect(writes).toHaveLength(1);
  w.disconnect(a.id, MINING_MS + 10);
  expect(w.canLeave(a.id, MINING_MS + 20)).toBe(false);

  const fresh: ServerMsg[] = [];
  w.reconnect(a.id, { send: message => fresh.push(message) }, MINING_MS + 30);
  expect(fresh).toContainEqual({ t: 'interaction', state: { objectId, phase: 'settling', until: 0 } });
  expect(fresh.some(m => m.t === 'inv')).toBe(false);
  // 新连接从 1 重新编号，不能靠旧连接的序号去重。
  expect(act(MINING_MS + 40)).toBe(false);
  expect(fresh).toContainEqual({ t: 'interactionError', reason: 'busy' });
  expect(writes).toHaveLength(1);
  writes[0][3]('settled', MINING_MS + 50);

  expect(a.messages.some(m => m.t === 'inv')).toBe(false);
  expect(fresh).toContainEqual({ t: 'interaction', state: null });
  const bags = fresh.filter(m => m.t === 'inv');
  expect(bags).toHaveLength(1);
  expect(bagTotals(bags[0])).toEqual(job === 'split' ? { firewood: 4 }
    : job === 'light' ? { wood_log: 1, firewood: 1 } : { wood_log: 2, firewood: 2 });
  expect(w.interactions.forest.get(objectId)).toMatchObject(job === 'split'
    ? { phase: 'ready', generation: 0 } : { phase: 'cooldown', generation: 1 });
});
