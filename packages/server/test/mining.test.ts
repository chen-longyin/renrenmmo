import { describe, expect, it } from 'vitest';
import { defaultAppearance, emptyMap, merchantPosition, MINES, MINING_MS, mineWorldKey, playerMaxHp, RUNE_POUCH_LIMIT } from '@mmo/shared';
import type { Inventory, ServerMsg, WorldObject } from '@mmo/shared';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';

const at = { x:50, z:52 };
const site = { x:50, z:50, at, name:'铁矿脉', model:'Mineral' };
const objects: WorldObject[] = [
  { ...site, kind:'mine', mine:'normal', id:'mine_normal' },
  { ...site, kind:'mine', mine:'rich', id:'mine_rich' },
  { ...site, kind:'forge', faction:'stonewatch', id:'forge_test', model:'Anvil_Log' },
];
function setup(store?:WorldPersistence) {
  return new World({ ...emptyMap(), sites:{ objects, props:[] } }, () => .99, store);
}
function join(w: World, items: Inventory = {}, profile: Partial<NonNullable<Parameters<World['join']>[7]>> = {}, position = at) {
  const messages:ServerMsg[] = [];
  const id = w.join('矿工'+w.playerCount,{send:m=>messages.push(m)},-7000,position,90,items,null,{
    characterId: w.playerCount + 1, appearance:defaultAppearance('male'), faction:'stonewatch', ...profile,
  });
  return { id, messages };
}
describe('采矿事务和武器打造', () => {
  it('个人矿相互独立，四秒前不结算，冷却到期才可重采，观察者只看见采矿动作', () => {
    const w = setup(), a=join(w), b=join(w);
    b.messages.length=0;
    expect(w.interact(a.id,'mine_normal',0)).toBe(true);
    expect(b.messages.some(m=>m.t==='miningPose' && m.id===a.id && m.pose?.pickaxe==='bronze')).toBe(true);
    expect(b.messages.some(m=>m.t==='mines')).toBe(false);
    expect(w.interact(b.id,'mine_normal',0)).toBe(true);
    w.tick(MINING_MS-1);
    expect(w.getPlayer(a.id)?.items.iron_ore).toBeUndefined();
    w.tick(MINING_MS);
    for (const p of [a,b]) {
      expect(w.getPlayer(p.id)?.items.iron_ore).toBe(3);
      expect(p.messages.some(m=>m.t==='miningPose' && m.id===p.id && !m.pose)).toBe(true);
      expect(w.interact(p.id,'mine_normal',MINING_MS+MINES.normal.cooldown-1)).toBe(false);
      expect(w.interact(p.id,'mine_normal',MINING_MS+MINES.normal.cooldown)).toBe(true);
    }
    expect(w.dropCount).toBe(0);
  });

  it('富矿只允许一名钢镐持有者，不给青铜镐和远处玩家抢占，移动、离线立即释放', () => {
    const w=setup(), tool={pickaxe:'steel' as const};
    for (const p of [join(w),join(w,{},tool,{x:20,z:20}),join(w,{blade_1:40},tool)]) {
      expect(w.interact(p.id,'mine_rich',0)).toBe(false);
    }
    const a=join(w,{},tool), b=join(w,{},tool);
    expect(w.interact(a.id,'mine_rich',0)).toBe(true);
    expect(w.interact(b.id,'mine_rich',0)).toBe(false);
    w.moveTo(a.id,51,52,20);
    expect(w.interact(b.id,'mine_rich',30)).toBe(true);
    w.disconnect(b.id,60);
    const c=join(w,{},tool);
    expect(w.interact(c.id,'mine_rich',90)).toBe(true);
    w.tick(90+MINING_MS);
    expect(w.getPlayer(c.id)?.items.iron_ore).toBe(9);
    expect(w.getPlayer(a.id)?.items.iron_ore).toBeUndefined();
    expect(w.interactions.rich.get('mine_rich')).toMatchObject({phase:'cooldown',generation:1});
  });

  it('未确认期间不发布背包，结算重试保持原轮次，重进时沿用个人冷却', () => {
    const writes: Parameters<WorldPersistence['transfer']>[]=[];
    const w=setup({save(){}, transfer(...args){writes.push(args)}});
    const a=join(w,{}, {characterId:87,mines:[{id:'mine_normal',generation:4,until:100,phase:'cooldown'}]});
    a.messages.length=0;
    expect(w.interact(a.id,'mine_normal',99)).toBe(false);
    expect(w.interact(a.id,'mine_normal',100)).toBe(true);
    w.tick(4100);
    w.tick(5200);
    expect(a.messages.some(m=>m.t==='inv')).toBe(false);
    expect(writes).toHaveLength(1);
    const [id, snapshot, change, confirm]=writes[0]!;
    expect(id).toBe(87);
    expect(snapshot.items?.iron_ore).toBe(3);
    expect(change).toMatchObject({kind:'chest', generation:4, objectId:'mine_normal',worldKey:mineWorldKey(emptyMap().seed,87),stacks:[]});
    confirm('mine',6000);
    expect(a.messages.filter(m=>m.t==='inv')).toHaveLength(1);
    expect(w.interact(a.id,'mine_normal',6000+MINES.normal.cooldown-1)).toBe(false);
  });

  it('本村铁匠按请求号结算一次，升级和保成强化均不能重复扣料', () => {
    const w=setup(), p=join(w,{iron_ore:21, blade_1:1});
    const req = { t:'smith', id:'forge_test', requestId:1, action:'smelt', count:7 } as const;
    w.smith(p.id,req,10);
    w.smith(p.id,req,12);
    w.smith(p.id,{ ...req,action:'upgrade', requestId:2 },13);
    expect(w.getPlayer(p.id)).toMatchObject({pickaxe:'steel',items:{forge_ingot:1}});
    expect(p.messages.filter(m=>m.t==='smithResult' && m.ok)).toHaveLength(2);
    const index = w.getPlayer(p.id)!.slots.findIndex(s=>s?.item==='blade_1');
    expect(w.enhance(p.id,req.id,index,'blade_1',1,20,'ingot',2)).toBe(false);
    expect(w.enhance(p.id,req.id,index,'blade_1',1,21,'ingot',3)).toBe(true);
    expect(w.getPlayer(p.id)?.slots[index]?.enhance).toBe(1);
    expect(w.getPlayer(p.id)?.items.forge_ingot).toBeUndefined();
  });

  it('宝石随武器生效，穿戴不回血，卸下按新上限存档', () => {
    const w=setup(), p=join(w,{blade_1:1,gem_red_3:1},{slots:[{item:'blade_1',count:1},{item:'gem_red_3',count:1}]});
    w.smith(p.id,{t:'smith',id:'forge_test',requestId:1,action:'socket',item:'blade_1',index:0,enhance:0,gem:'gem_red_3'},1);
    expect(w.equip(p.id,'blade_1',0)).toBe(true);
    expect(w.getPlayer(p.id)).toMatchObject({hp:90,weaponGem:'gem_red_3'});
    const entity=w['players'].get(p.id)!;
    expect(entity.maxHp).toBe(playerMaxHp(1)+6);
    entity.hp=entity.maxHp;
    expect(w.unequip(p.id)).toBe(true);
    expect(w.getSaveState(p.id)?.hp).toBe(playerMaxHp(1));
    expect(w.getSaveState(p.id)?.slots[0]?.gem).toBe('gem_red_3');
  });

  it('钢镐待存档时换连接只显示青铜镐，确认后只向新连接发布钢镐和扣料结果', () => {
    const writes: Parameters<WorldPersistence['transfer']>[] = [];
    const w = setup({ save() {}, transfer(...args) { writes.push(args); } });
    const a = join(w, { forge_ingot: 6 });
    w.smith(a.id, { t: 'smith', id: 'forge_test', requestId: 1, action: 'upgrade' }, 100);
    expect(writes).toHaveLength(1);
    expect(writes[0][1].pickaxe).toBe('steel');
    expect(writes[0][1].items.forge_ingot).toBeUndefined();
    const fresh: ServerMsg[] = [];
    w.reconnect(a.id, { send: msg => fresh.push(msg) }, 120);
    expect(fresh.filter(m => m.t === 'mines').map(m => m.pickaxe)).toEqual(['bronze']);
    expect(fresh.some(m => m.t === 'inv')).toBe(false);
    expect(w.interact(a.id, 'mine_rich', 200)).toBe(false);
    writes[0][3]('镐', 300);
    expect(fresh.filter(m => m.t === 'mines').map(m => m.pickaxe)).toEqual(['bronze', 'steel']);
    expect(fresh.find(m => m.t === 'inv')).toMatchObject({ slots: [null] });
    expect([...a.messages, ...fresh].some(m => m.t === 'smithResult')).toBe(false);
    expect(w.interact(a.id, 'mine_rich', 400)).toBe(true);
    expect(fresh.some(m => m.t === 'miningPose' && m.pose?.pickaxe === 'steel')).toBe(true);
  });

  it('金币强化检查原格宝石，失败保级后重发相同编号不会二次扣费或抽取', () => {
    let rolls = 0;
    const w = new World({ ...emptyMap(), sites: { objects, props: [] } }, () => .99,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => { rolls++; return .99; });
    const p = join(w, { gold: 100, blade_1: 1 }, {
      slots: [{ item: 'blade_1', count: 1, enhance: 1, gem: 'gem_red_3' }],
    });
    const attempt = (requestId: number, gem?: 'gem_red_3' | 'gem_green_1') =>
      w.enhance(p.id, 'forge_test', 0, 'blade_1', 2, 6000, 'gold', requestId, gem);
    expect(attempt(1)).toBe(false);
    expect(attempt(2, 'gem_green_1')).toBe(false);
    expect(p.messages.at(-1)).toEqual({ t: 'enhanceError', requestId: 2, reason: 'item' });
    expect(rolls).toBe(0);
    expect(attempt(3, 'gem_red_3')).toBe(true);
    expect(attempt(3, 'gem_red_3')).toBe(false);
    expect(attempt(2, 'gem_red_3')).toBe(false);
    expect(rolls).toBe(2);
    expect(p.messages.filter(m => m.t === 'enhanceResult')).toEqual([
      expect.objectContaining({ requestId: 3, success: false, from: 1, to: 1, gold: 4 }),
    ]);
    expect(w.getPlayer(p.id)?.items.gold).toBe(96);
    expect(w.getPlayer(p.id)?.slots[0]).toMatchObject({ enhance: 1, gem: 'gem_red_3' });
  });

  it('满行囊卖出镶嵌武器后，商人把宝石退回空出的原格', () => {
    const w = setup();
    const slots = Array.from({ length: 40 }, () => ({ item: 'blade_1' as const, count: 1 }));
    const a = join(w, { blade_1: 40 }, { slots: [{ ...slots[0]!, gem: 'gem_red_3' }, ...slots.slice(1)] },
      merchantPosition(emptyMap().size, 'stonewatch'));
    expect(w.sell(a.id, 'blade_1', 1, 0)).toBe(true);
    expect(w.getSaveState(a.id)?.slots[0]).toEqual({ item: 'gem_red_3', count: 1 });
    expect(w.getPlayer(a.id)?.items.blade_1).toBe(39);
  });

  it('满行囊仍可拾取符文，满符文袋则保留在地面', () => {
    const w=setup(), a=join(w,{blade_1:40},{runes:{critRate_1:RUNE_POUCH_LIMIT}});
    w.spawnDrop('rune_critRate_1',1,at.x,at.z,0);
    w.tick(650);
    expect(w.dropCount).toBe(1);
    const b=join(w,{blade_1:40});
    w.tick(700);
    expect(w.getPlayer(b.id)?.runes.critRate_1).toBe(1);
    expect(w.getPlayer(a.id)?.runes.critRate_1).toBe(RUNE_POUCH_LIMIT);
    expect(w.dropCount).toBe(0);
  });
});
