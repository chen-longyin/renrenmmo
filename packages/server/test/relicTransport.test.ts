import { describe, expect, it } from 'vitest';
import {
  MONSTER_AGGRO_RADIUS, MONSTER_AMBIENT, MONSTER_COUNT, Pathfinder, QUEST_INTERACTION_RANGE, RELIC,
  defaultAppearance, emptyMap, generateMap, isWalkable, mentorPosition, merchantPosition, patrolSites, totalXpForLevel, warehousePosition,
} from '@mmo/shared';
import type { Faction, GameMap, Point, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';
import { MonsterHabitatPlanner } from '../src/monsterSpawns';

const map = { ...emptyMap(256), bridges: [{ x: 176, z: 48, w: 10, d: 6 }] };
const site = patrolSites(map).northBridge;
function setup(stock = 2, guard = false, store?: WorldPersistence, levelMap: GameMap = map) {
  const world = new World(levelMap, () => .5, store);
  world.relics.restore({ depot: { stock, guard, revision: 0, nextRefill: 300000 }, cargo: [] });
  const join = (name: string, faction: Faction, level = 15, pos = world.relics.site) => {
    const messages: ServerMsg[] = [];
    const id = world.join(name, { send: msg => messages.push(msg) }, 0, pos, undefined, undefined, null,
      { faction, appearance: defaultAppearance('male'), characterId: 100 + world.playerCount, xp: totalXpForLevel(level) });
    return { id, p: world['players'].get(id)!, messages };
  };
  return { world, join };
}
function latest<T extends ServerMsg['t']>(messages: ServerMsg[], t: T) {
  return messages.filter((m): m is Extract<ServerMsg,{t:T}> => m.t === t).at(-1)!;
}
const notices = (messages: ServerMsg[]) => messages.filter(m => m.t === 'systemNotice');

describe('北二桥遗迹物资', () => {
  it('两阵营和村内低等级角色各收到三次公告，同阵营交接不广播，回村只结算一次', () => {
    const { world, join } = setup();
    const a = join('林舟','stonewatch'), ally = join('河灯','stonewatch'), b = join('青禾','tidebound');
    const home = mentorPosition(map.size,'stonewatch'), watcher = join('新手','tidebound',1,home);
    world.villageAction(a.id,{t:'relic',action:'take'},0);
    world.tick(7999); expect(notices(b.messages)).toHaveLength(0);
    world.tick(8000); const id = a.p.relicId!;
    expect(id).toBeTruthy();
    let now = 9000;
    for (const [from,to] of [[a,ally],[ally,b],[b,a]]) {
      world.villageAction(from.id,{t:'relic',action:'drop'},now); world.tick(now++);
      world.villageAction(watcher.id,{t:'relic',action:'pickup',cargo:id},now);
      expect(latest(watcher.messages,'villageHint').text).toContain('15 级');
      world.villageAction(to.id,{t:'relic',action:'pickup',cargo:id},now);
      now += RELIC.pickupMs; world.tick(now++);
      expect(to.p.relicId).toBe(id);
      expect(to.p.relicUntil).toBe(8000 + RELIC.lifetimeMs);
    }
    for (const peer of [a,ally,b,watcher]) {
      expect(notices(peer.messages).map(m => m.text)).toEqual([
        '石溪守望的林舟在北二桥取得了封印物资。','晨潮同盟的青禾在北二桥附近夺得了封印物资。','石溪守望的林舟在北二桥附近夺得了封印物资。']);
    }
    world.tick(now + RELIC.markerMs);
    const marker = latest(watcher.messages,'relicMarkers').markers[0];
    expect(marker).toEqual({ faction:'stonewatch',x:180,z:52 });
    Object.assign(a.p,home); a.p.lastCombatAt = now;
    world.villageAction(a.id,{t:'relic',action:'deliver'}, now+14999);
    expect(latest(a.messages,'villageHint').text).toContain('脱离战斗');
    now += RELIC.peaceMs; world.villageAction(a.id,{t:'relic',action:'deliver'},now);
    now += RELIC.deliveryMs; world.tick(now);
    world.villageAction(a.id,{t:'relic',action:'deliver'},now); world.tick(now+RELIC.deliveryMs);
    expect(a.p.bag.gold).toBe(60); expect(a.p.assets).toMatchObject({ merit:10,earned:10 });
    expect(a.p.relicId).toBeUndefined();
    const resumed: ServerMsg[] = []; world.reconnect(a.id,{send:m=>resumed.push(m)},now);
    expect(notices(resumed)).toHaveLength(0);
    expect(latest(resumed,'relicStatus').status.ground).toEqual([]);
  });
  it('两条不同检查线及交付时在附近才算护送；易手清空记录，交付者不重复领奖', () => {
    const { world, join } = setup();
    const a = join('交付','stonewatch'), b = join('随行','stonewatch',1), c = join('等候','stonewatch');
    for (const peer of [b,c]) {
      world.party(a.id, {t:'partyInvite', targetId:peer.id}, 0);
      const invite = latest(peer.messages,'partyInvite');
      world.party(peer.id,{t:'partyReply',inviteId:invite.invitation.inviteId,accept:true}, 0);
    }
    const home = mentorPosition(map.size,'stonewatch');
    world.villageAction(a.id,{t:'relic',action:'take'},0);
    world.tick(RELIC.takeMs);
    const cargo = a.p.relicId!;
    Object.assign(a.p,home); Object.assign(c.p,home);
    world.tick(21000);
    world.villageAction(a.id,{t:'relic',action:'drop'},21500);
    world.tick(21500);
    world.villageAction(a.id,{t:'relic',action:'pickup',cargo},22000);
    world.tick(25000);
    for (const [i,distance] of [120,95,110,90,30,0].entries()) {
      Object.assign(a.p, { x: home.x + distance, z: home.z });
      Object.assign(b.p, { x: home.x + distance, z: home.z });
      world.tick(30000 + i*1000);
    }
    world.villageAction(a.id,{t:'relic',action:'deliver'},36000);
    world.tick(39000);
    expect(latest(a.messages,'militaryStatus').status).toMatchObject({total:4, current:{transport:4}});
    expect(latest(b.messages,'militaryStatus').status).toMatchObject({rank:0, total:2, current:{transport:2}});
    expect(latest(c.messages,'militaryStatus').status.total).toBe(0);
    expect(b.p.assets.merit).toBe(0);
  });

  it('携带者经过东、南边界时，两阵营收到的标记取剩余格子的中心', () => {
    const { world, join } = setup(2, false, undefined, generateMap(20261127));
    const carrier = join('运送者', 'stonewatch'), watcher = join('观察者', 'tidebound');
    world.villageAction(carrier.id, { t: 'relic', action: 'take' }, 0);
    let now = RELIC.takeMs;
    world.tick(now);
    for (const [x, z, mx, mz] of [
      [719.99, 719.99, 716, 716], [720, .5, 722, 4], [15, 720, 12, 722], [723.5, 723.5, 722, 722],
    ]) {
      Object.assign(carrier.p, { x, z });
      world.tick(now += RELIC.markerMs);
      for (const peer of [carrier, watcher]) {
        expect(latest(peer.messages, 'relicMarkers').markers).toEqual([{ faction: 'stonewatch', x: mx, z: mz }]);
      }
    }
  });

  it('北二桥箱区能从两个村庄到达，普通怪的巡逻和重生候选留在外围', () => {
    const map = generateMap(20261127), at = map.expansion!.relic, pathfinder = new Pathfinder(map);
    expect(isWalkable(map, at.x, at.z)).toBe(true);
    for (const faction of ['stonewatch', 'tidebound'] as const) {
      const p = mentorPosition(map.size, faction);
      expect(pathfinder.findPath(p.x, p.z, at.x, at.z, map.size ** 2)).toBeTruthy();
    }
    const plan = new MonsterHabitatPlanner(map).plan(MONSTER_COUNT);
    expect(plan.spawns).toHaveLength(MONSTER_COUNT);
    for (const m of plan.spawns) {
      const margin = MONSTER_AMBIENT[m.kind].radius + MONSTER_AGGRO_RADIUS + QUEST_INTERACTION_RANGE;
      expect(Math.hypot(m.x-at.x, m.z-at.z)).toBeGreaterThan(margin);
      expect(plan.habitats.get(m.habitatId!)!.points.every(p => Math.hypot(p.x-at.x,p.z-at.z)>margin)).toBe(true);
    }
  });

  it('攻击中断读条并告知操作者，物资和系统公告保持原状', () => {
    const { world, join } = setup();
    const a = join('开箱者', 'stonewatch'), b = join('截击者', 'tidebound');
    world.villageAction(a.id, { t: 'relic', action: 'take' }, 0);
    world['dealDamage'](b.p, a.p, 1, 7900);
    world.tick(8000);
    expect(latest(a.messages, 'villageHint').text).toContain('受到攻击');
    expect(latest(a.messages, 'relicChannel').action).toBeNull();
    expect(latest(b.messages, 'relicStatus').status.stock).toBe(2);
    expect(notices(b.messages)).toHaveLength(0);
  });

  it('未站定时返回明确的读条状态；读条中重复点选保留原截止时间', () => {
    const { world, join } = setup();
    const { id, messages } = join('运输者', 'stonewatch');
    const take = { t: 'relic', action: 'take' } as const;
    world.moveTo(id, site.x + 2, site.z, 0);
    world.villageAction(id, take, 10);
    expect(latest(messages, 'relicChannel').action).toBeNull();
    expect(latest(messages, 'villageHint').text).toContain('站定');
    world.setTarget(id, 0, 1, true);
    world.villageAction(id, take, 100);
    world.villageAction(id, take, 1200);
    expect(latest(messages, 'relicChannel')).toEqual({ t: 'relicChannel', action: 'take', until: 100 + RELIC.takeMs });
    world.villageAction(id, { t: 'relic', action: 'cancel' }, 1400);
    world.tick(100 + RELIC.takeMs);
    expect(latest(messages, 'relicChannel').action).toBeNull();
    expect(notices(messages)).toHaveLength(0);
  });

  it('交付读条结束到奖励写入期间，重复点击不会开启第二次读条', () => {
    const writes: Parameters<WorldPersistence['transfer']>[] = [];
    const { world, join } = setup(1, false, { save() {}, transfer(...args) { writes.push(args); } });
    const { id, p, messages } = join('运输者', 'stonewatch');
    world.villageAction(id, { t: 'relic', action: 'take' }, 0);
    world.tick(8000); writes.shift()![3]('take', 8050);
    Object.assign(p, mentorPosition(map.size, 'stonewatch'));
    const deliver = { t: 'relic', action: 'deliver' } as const;
    const completed = RELIC.peaceMs + RELIC.deliveryMs;
    world.villageAction(id, deliver, RELIC.peaceMs); world.tick(completed);
    world.villageAction(id, deliver, completed + 1);
    expect(latest(messages, 'relicChannel').action).toBeNull();
    expect(latest(messages, 'villageHint').text).toContain('正在确认');
    expect(writes).toHaveLength(1);
    writes.shift()![3]('deliver', completed + 50); world.tick(completed + RELIC.deliveryMs + 1);
    expect(writes).toHaveLength(0);
    expect(p.bag.gold).toBe(RELIC.gold); expect(p.assets.merit).toBe(RELIC.merit);
  });

  it('同一物资再次落地后须重新拾取满三秒，保存确认时中断其他争夺者的旧读条', () => {
    const writes: Parameters<WorldPersistence['transfer']>[] = [];
    const { world, join } = setup(2, false, { save() {}, transfer(...args) { writes.push(args); } });
    const owner = join('运输者', 'stonewatch'), ally = join('接力者', 'stonewatch'), enemy = join('拦截者', 'tidebound');
    const confirm = (at: number) => writes.shift()![3]('op', at);
    world.villageAction(owner.id, { t: 'relic', action: 'take' }, 0);
    world.tick(RELIC.takeMs); confirm(8100);
    const cargo = owner.p.relicId!;
    const pickup = { t: 'relic', action: 'pickup', cargo } as const;
    world.villageAction(owner.id, { t: 'relic', action: 'drop' }, 8450); world.tick(8450);
    world.villageAction(ally.id, pickup, 9000);
    world.villageAction(enemy.id, pickup, 10000);
    world.tick(12000);
    expect(latest(enemy.messages, 'relicChannel').action).toBe('pickup');
    expect(ally.p.relicId).toBeUndefined();
    confirm(12050);
    expect(ally.p.relicId).toBe(cargo);
    expect(latest(enemy.messages, 'relicChannel').action).toBeNull();
    expect(latest(enemy.messages, 'villageHint').text).toContain('他人拾取');

    world.villageAction(ally.id, { t: 'relic', action: 'drop' }, 12100); world.tick(12100);
    world.tick(13000);
    expect(writes).toHaveLength(0);
    expect(latest(enemy.messages, 'relicStatus').status.ground).toMatchObject([{ id: cargo }]);
    expect(notices(enemy.messages)).toHaveLength(1);
    world.villageAction(enemy.id, pickup, 13000);
    world.tick(13000 + RELIC.pickupMs - 1);
    expect(writes).toHaveLength(0);
    world.tick(13000 + RELIC.pickupMs); confirm(16050);
    expect(enemy.p.relicId).toBe(cargo);
    expect(notices(enemy.messages)).toHaveLength(2);
  });

  it('千人世界中两个村庄均收到首次取货和异地夺取的公告', () => {
    const outpost = { kind: 'outpost' as const, name: '西岸旧哨站', x: 146, z: 128 };
    const world = new World({ ...map, landmarks: [outpost] }, () => .5);
    world.relics.restore({ depot: { stock: 2, guard: false, revision: 0, nextRefill: RELIC.refillMs }, cargo: [] });
    const receipts = Array.from({ length: 1000 }, () => [] as string[]);
    const players = receipts.map((messages, index) => {
      const faction = index % 2 ? 'tidebound' : 'stonewatch';
      const position = index === 0 ? site : index === 1 ? outpost : mentorPosition(map.size, faction);
      return world.join('成员' + index, { send(msg) { if (msg.t === 'systemNotice') messages.push(msg.text); } },
        0, position, undefined, undefined, null, { faction, appearance: defaultAppearance('male'),
          characterId: index + 100, xp: index < 2 ? totalXpForLevel(15) : 0 });
    });
    world.villageAction(players[0], { t: 'relic', action: 'take' }, 0);
    world.tick(RELIC.takeMs);
    const carrier = world['players'].get(players[0])!;
    const cargo = carrier.relicId!;
    Object.assign(carrier, { x: outpost.x, z: outpost.z });
    world.villageAction(carrier.id, { t: 'relic', action: 'drop' }, 9000);
    world.tick(9000);
    world.villageAction(players[1], { t: 'relic', action: 'pickup', cargo }, 9100);
    world.tick(9100 + RELIC.pickupMs);
    const [first, second] = receipts[0];
    expect(first).toBe('石溪守望的成员0在北二桥取得了封印物资。');
    expect(second).toBe('晨潮同盟的成员1在西岸旧哨站附近夺得了封印物资。');
    expect(receipts.every(messages => messages.length === 2 && messages[0] === first && messages[1] === second)).toBe(true);
  });

  it('抢同一份库存、读条被移动打断、守卫独立复活且不发普通奖励', () => {
    const { world,join } = setup(1,true);
    const a=join('甲','stonewatch'), b=join('乙','tidebound');
    const guard=world['relicGuard']!;
    expect(guard.level).toBe(18);
    world.villageAction(a.id,{t:'relic',action:'take'},0);
    expect(latest(a.messages,'villageHint').text).toContain('守卫');
    const xp = a.p.xp;
    world['dealDamage'](a.p, guard, guard.hp, 100);
    world.tick(100); expect(a.p.xp).toBe(xp); expect(world.dropCount).toBe(0);
    world.villageAction(a.id,{t:'relic',action:'take'},200); world.moveTo(a.id,a.p.x,a.p.z,201);
    world.tick(9000); expect(a.p.relicId).toBeUndefined();
    for (const x of [a,b]) world.villageAction(x.id,{t:'relic',action:'take'},10000);
    world.tick(18000); expect([a.p,b.p].filter(p=>p.relicId)).toHaveLength(1);
    expect(latest(a.messages,'relicStatus').status.stock).toBe(0);
    world.tick(120000); expect(world.monsterCount).toBe(0);
    world.tick(300000); expect(world.monsterCount).toBe(1);
    expect(latest(b.messages,'relicStatus').status).toMatchObject({stock:1,guard:true});
    world.tick(600000); expect(world.monsterCount).toBe(1);
    expect(latest(b.messages,'relicStatus').status.stock).toBe(2);
  });
  it('未确认的取货不广播；掉线保留十五秒。重连接回、再次掉线和原定到期均不会刷新期限', () => {
    const writes: Parameters<WorldPersistence['transfer']>[]=[];
    const {world,join}=setup(1,false,{save(){},transfer(...args){writes.push(args);}});
    const a=join('甲','stonewatch'),b=join('乙','tidebound');
    world.villageAction(a.id,{t:'relic',action:'take'},1);world.tick(8001);
    expect(notices(b.messages)).toHaveLength(0);
    world.disconnect(a.id,8100);writes.shift()![3]('op',8200);
    expect(notices(b.messages)).toHaveLength(1);
    expect(world.canLeave(a.id,23099)).toBe(false);
    world.reconnect(a.id,{send:m=>a.messages.push(m)},20000);
    expect(a.p.relicId).toBeTruthy();
    world.disconnect(a.id,21000);expect(world.canLeave(a.id,35999)).toBe(false);
    expect(world.canLeave(a.id,36000)).toBe(false);world.tick(36000);
    expect(world.canLeave(a.id,36001)).toBe(true);
    const c=latest(b.messages,'relicStatus').status.ground[0];
    expect(c).toMatchObject({...site,expires:608001});
    world.tick(c.expires);expect(latest(b.messages,'relicStatus').status.ground).toEqual([]);
  });
  it.each(['怪物','玩家'])('%s致死时落地，PvP仍只掉随身财物', kind => {
    const {world,join}=setup(1); const a=join('运输者','stonewatch'),b=join('拦截者','tidebound');
    a.p.assets={bank:{gold:90,slots:[{item:'potion',count:3}]},merit:10,earned:100};
    a.p.bag.gold=20;world.villageAction(a.id,{t:'relic',action:'take'},0);world.tick(8000);
    const attacker=kind==='玩家'?b.p:world['monstersById'].get(world.spawnMonster(site.x+1,site.z))!;
    world['dealDamage'](attacker,a.p,10000,8100);world.tick(8100);
    expect(a.p.relicId).toBeUndefined();expect(latest(b.messages,'relicStatus').status.ground).toHaveLength(1);
    expect(a.p.assets).toMatchObject({bank:{gold:90},merit:10,earned:100});
    expect(a.p.bag.gold).toBe(kind==='玩家'?18:20);
  });
  it('断线已经满十五秒时，在下一次 tick 前重连也会在原位置落地', () => {
    const { world, join } = setup();
    const { id, p, messages } = join('运输者', 'stonewatch');
    world.villageAction(id, { t: 'relic', action: 'take' }, 0);
    world.tick(RELIC.takeMs);
    const cargo = p.relicId!;
    world.disconnect(id, 9000);
    world.reconnect(id, { send: msg => messages.push(msg) }, 24000);
    world.tick(24001);
    expect(p.relicId).toBeUndefined();
    expect(latest(messages, 'relicStatus').status.ground).toMatchObject([{ id: cargo, ...site }]);
    expect(notices(messages)).toHaveLength(1);
  });
  it('仓库是角色私有的，两个村庄的安全区都能打开，功勋仍只在本村导师兑换', () => {
    const {world,join}=setup(); const own=warehousePosition(256,'stonewatch');
    const a=join('甲','stonewatch',1,own), b=join('乙','tidebound',1,own);
    a.p.bag.gold=100;
    const deposit={t:'warehouse',direction:'deposit',item:'gold',count:70} as const;
    world.villageAction(a.id,deposit);world.villageAction(b.id,{t:'openWarehouse'});
    expect(latest(a.messages,'warehouseState').bank.gold).toBe(70);
    const other = latest(b.messages,'warehouseState');
    expect(other.bank.gold).toBe(0);
    expect(other.bank.slots).toEqual([]);
    Object.assign(a.p,warehousePosition(256,'tidebound'));world.villageAction(a.id,{...deposit,direction:'withdraw'});
    expect(a.p.bag.gold).toBe(100);
    expect(a.p.assets.bank.gold).toBe(0);
    Object.assign(a.p,mentorPosition(256,'stonewatch'));a.p.assets.merit=a.p.assets.earned=100;
    world.villageAction(a.id,{t:'meritExchange',offer:'supplies'});
    expect(a.p.assets).toMatchObject({merit:90,earned:100});expect(a.p.publishedHonor).toBe('遗迹行者');
  });
  it('仓库 NPC 独立于商人，扩容按 100 金币逐格递增并从行囊扣款', () => {
    const { world, join } = setup();
    const at = warehousePosition(256, 'stonewatch');
    const a = join('扩仓者', 'stonewatch', 1, at);
    const b = join('路人', 'stonewatch', 1, merchantPosition(256, 'stonewatch'));
    a.p.bag.gold = 1000;
    world.villageAction(a.id, { t: 'buyWarehouseSlot' });
    expect(a.p.assets.bank.capacity).toBe(61);
    expect(a.p.bag.gold).toBe(900);
    expect(latest(a.messages, 'warehouseState').bank.capacity).toBe(61);
    expect(latest(a.messages, 'inv').warehouseChange).toEqual({ item: 'gold', amount: -100 });
    world.villageAction(a.id, { t: 'buyWarehouseSlot' });
    expect(a.p.assets.bank.capacity).toBe(62);
    expect(a.p.bag.gold).toBe(700);
    expect(latest(a.messages, 'inv').warehouseChange).toEqual({ item: 'gold', amount: -200 });
    world.villageAction(b.id, { t: 'buyWarehouseSlot' });
    expect(b.p.assets.bank.capacity).toBe(60);
    expect(b.p.bag.gold).toBe(0);
    expect(latest(b.messages, 'villageHint')).toMatchObject({ text: '请到仓库管理员身边使用仓库。' });
  });
  it('仓库存取确认后才随完整行囊发送一次有符号变化，普通背包快照不沿用旧标记', () => {
    const writes: Parameters<WorldPersistence['transfer']>[] = [];
    const { world, join } = setup(2, false, { save() {}, transfer(...args) { writes.push(args); } });
    const a = join('存药者', 'stonewatch', 1, warehousePosition(256, 'stonewatch'));
    a.p.bag.slots[0] = { item: 'potion', count: 2 };
    a.messages.length = 0;
    const deposit = { t: 'warehouse', direction: 'deposit', item: 'potion', count: 1, index: 0 } as const;
    world.villageAction(a.id, deposit);
    expect(writes).toHaveLength(1);
    expect(a.messages.some(m => m.t === 'inv' || m.t === 'warehouseState')).toBe(false);
    // 同期还有一笔奖励事务时，仓库标记要等最后一份完整行囊一起送出。
    world['transferLoot'](a.p, { kind: 'inventory' }, 50, () => {});
    writes.shift()![3]('deposit', 100);
    expect(a.messages.some(m => m.t === 'inv')).toBe(false);
    writes.shift()![3]('reward', 150);
    expect(a.messages.filter(m => m.t === 'warehouseState' || m.t === 'inv').map(m => m.t))
      .toEqual(['warehouseState', 'inv']);
    expect(latest(a.messages, 'inv').warehouseChange).toEqual({ item: 'potion', amount: -1 });
    world.villageAction(a.id, { ...deposit, direction: 'withdraw', index: 0 });
    writes.shift()![3]('withdraw', 200);
    expect(latest(a.messages, 'inv').warehouseChange).toEqual({ item: 'potion', amount: 1 });
    world.sortInventory(a.id);
    expect(latest(a.messages, 'inv').warehouseChange).toBeUndefined();
  });
  it('运输中的实际移动、立定跳、跑跳和翻滚共用 85% 水平距离', () => {
    function distance(skill: 'walk'|'jump'|'runJump'|'dodge', carried: boolean) {
      const {world,join}=setup();const {p,id}=join('跑者','stonewatch');
      if (carried) {world.villageAction(id,{t:'relic',action:'take'},0);world.tick(8000);}
      const point: Point = {...site,x:site.x+10};
      if (skill==='walk'||skill==='runJump') { world.moveTo(id,point.x,point.z,9000);world.tick(9000); }
      if (skill==='walk') return p.x-site.x;
      world.useSkill(id,skill==='runJump'?'jump':skill,9050,{x:1,z:0});
      return p.motion!.to.x-p.motion!.from.x;
    }
    for(const skill of ['walk','jump','runJump','dodge'] as const) expect(distance(skill,true)/distance(skill,false)).toBeCloseTo(.85,5);
  });
});
