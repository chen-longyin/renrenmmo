import { describe, expect, it } from 'vitest';
import {
  emptyMap,
  defaultAppearance,
  playerMaxHp,
  totalXpForLevel,
  CHEST_OPEN_MS,
  generateMap,
  Pathfinder,
  isWalkable,
  decodeClientMsg,
} from '@mmo/shared';
import type { GameMap, ServerMsg, WorldObject, Inventory } from '@mmo/shared';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';
const objects: WorldObject[] = [
  {
    id: 'chest_test',
    kind: 'chest',
    name: '测试箱',
    model: 'Chest_Wood',
    chest: 'iron',
    x: 50,
    z: 50,
    at: { x: 50, z: 52 },
  },
  {
    id: 'camp_test',
    kind: 'campfire',
    name: '测试营火',
    model: 'FirePit',
    x: 60,
    z: 50,
    at: { x: 60, z: 52 },
  },
  {
    id: 'forge_test',
    kind: 'forge',
    name: '测试铁匠',
    model: 'Anvil_Log',
    faction: 'stonewatch',
    x: 70,
    z: 50,
    at: { x: 70, z: 52 },
  },
];
function setup(persistence?: WorldPersistence) {
  const map: GameMap = { ...emptyMap(), sites: { objects, props: [] } };
  return new World(
    map,
    () => 0.99,
    persistence,
    undefined,
    () => 0.1,
  );
}
function join(
  w: World,
  x = 50,
  z = 52,
  items: Inventory = { iron_key: 2 },
  hp = 100,
  faction: 'stonewatch' | 'tidebound' = 'stonewatch',
) {
  const messages: ServerMsg[] = [];
  const id = w.join('测试者', { send: (m) => messages.push(m) }, 0, { x, z }, hp, items, null, {
    characterId: w.playerCount + 1,
    faction,
    appearance: defaultAppearance('male'),
    xp: totalXpForLevel(10),
  });
  return { id, messages };
}
describe('世界交互', () => {
  it('同时抢箱只能一人读条，成功后扣一把钥匙并产生持久化奖励', () => {
    const w = setup(),
      a = join(w),
      b = join(w);
    expect(w.interact(a.id, 'chest_test', 0)).toBe(true);
    expect(w.interact(b.id, 'chest_test', 0)).toBe(false);
    w.tick(CHEST_OPEN_MS);
    expect(w.getPlayer(a.id)!.items.iron_key).toBe(1);
    expect(w.dropCount).toBe(6);
    expect(w.interactions.chests.get('chest_test')).toMatchObject({ phase: 'cooldown', generation: 1 });
    expect(w.interact(a.id, 'chest_test', 4000)).toBe(false);
  });
  it('移动与断线中断读条，不消耗钥匙并释放宝箱', () => {
    const w = setup(),
      a = join(w),
      b = join(w);
    w.interact(a.id, 'chest_test', 0);
    w.moveTo(a.id, 51, 52, 100);
    expect(w.getPlayer(a.id)!.items.iron_key).toBe(2);
    expect(w.interact(b.id, 'chest_test', 100)).toBe(true);
    w.disconnect(b.id);
    expect(w.interactions.chests.get('chest_test')!.phase).toBe('ready');
  });
  it('未确认的奖励不会广播，死亡发生在结算期间也只结算一次', () => {
    const queue: Parameters<WorldPersistence['transfer']>[] = [];
    const w = setup({
        save() {},
        transfer(...args) {
          queue.push(args);
        },
      }),
      a = join(w, 50, 52, { iron_key: 2 }, 1),
      b = join(w, 51, 52, {}, 100, 'tidebound');
    w.interact(a.id, 'chest_test', 0);
    w.tick(3000);
    expect(w.dropCount).toBe(0);
    expect(queue).toHaveLength(1);
    expect(w.interact(a.id, 'chest_test', 4000)).toBe(false);
    w.setTarget(b.id, a.id);
    w.tick(4000);
    expect(w.getPlayer(a.id)!.hp).toBe(0);
    expect(queue).toHaveLength(2);
    expect(queue[1][2]).toMatchObject({ kind: 'death', stacks: [] });
    expect(w.getPlayer(a.id)!.items.iron_key).toBe(1);
    queue[0][3]('claim', 3000);
    expect(w.dropCount).toBe(6);
    expect(w.interactions.chests.get('chest_test')!.until).toBe(303000);
  });
  it('站在营火边不会回血，主动休息每秒恢复最大生命的 2%，移动后停止', () => {
    const w = setup(),
      a = join(w, 60, 52, {}, 50);
    w.tick(7000);
    expect(w.getPlayer(a.id)!.hp).toBe(50);
    expect(w.interact(a.id, 'camp_test', 7000)).toBe(true);
    w.tick(8000);
    const after = 50 + Math.floor(playerMaxHp(10, 'adventurer') * .02);
    expect(w.getPlayer(a.id)!.hp).toBe(after);
    w.moveTo(a.id, 61, 52, 8100);
    expect(a.messages.at(-1)).toEqual({ t: 'interaction', state: null });
    w.tick(20_000);
    expect(w.getPlayer(a.id)!.hp).toBe(after);
  });
  it('装备和尉官四件的回复只在主动休息时生效，小数只在本次休息内累积', () => {
    const w = setup();
    w.military.ledger.restore({ totals: [{ id: 1, total: 3000, combat: 2120 }], results: [], open: [], recent: [] });
    const id = w.join('骑士', { send() {} }, 0, { x: 60, z: 52 }, 10, {}, null, {
      characterId: 1, faction: 'stonewatch', appearance: defaultAppearance('male'), classId: 'knight',
      xp: totalXpForLevel(25), equipment: {
        head: 'mil_knight_3_head', chest: 'mil_knight_3_chest', hands: 'mil_knight_3_hands', legs: 'mil_knight_3_legs',
      },
    });
    w.tick(20_000);
    expect(w.getPlayer(id)!.hp).toBe(10);
    expect(w.interact(id, 'camp_test', 20_000)).toBe(true);
    const base = Math.floor(playerMaxHp(25, 'knight') * .02);
    // 四件各加 0.2 点，套装再加 4 点。第五秒刚好累计 24 点额外回复。
    for (let i = 1; i <= 5; i++) {
      w.tick(20_000 + i * 1000);
      expect(w.getPlayer(id)!.hp).toBe(10 + base * i + Math.floor(4.8 * i));
    }
    w.tick(26_000);
    w.cancelInteraction(id);
    const before = w.getPlayer(id)!.hp;
    expect(w.interact(id, 'camp_test', 30_000)).toBe(true);
    w.tick(31_000);
    expect(w.getPlayer(id)!.hp).toBe(before + base + 4);
  });
  it('攻击和受伤立即取消开箱，钥匙保持不变', () => {
    const w = setup(),
      a = join(w),
      b = join(w, 51, 52, {}, 100, 'tidebound');
    w.interact(a.id, 'chest_test', 0);
    w.setTarget(a.id, b.id);
    expect(w.interactions.chests.get('chest_test')!.phase).toBe('ready');
    w.setTarget(a.id, 0);
    expect(w.interact(a.id, 'chest_test', 100)).toBe(true);
    w.setTarget(b.id, a.id);
    w.tick(1000);
    expect(w.interactions.chests.get('chest_test')!.phase).toBe('ready');
    expect(w.getPlayer(a.id)!.items.iron_key).toBe(2);
  });
  it('怪物打断开箱后先结束交互，再发送反击提示，不消耗钥匙', () => {
    const w = setup(), a = join(w);
    expect(w.interact(a.id, 'chest_test', 0)).toBe(true);
    const monster = w.spawnMonster(51, 52);
    a.messages.length = 0;
    w.tick(50);
    const cancelled = a.messages.findIndex(m => m.t === 'interaction' && m.state === null);
    const hint = a.messages.findIndex(m => m.t === 'retaliationHint' && m.from === monster);
    expect(cancelled).toBeGreaterThanOrEqual(0);
    expect(hint).toBeGreaterThan(cancelled);
    expect(w.getPlayer(a.id)!.items.iron_key).toBe(2);
  });
  it('宝箱奖励保护 30 秒后公开，120 秒后消失', () => {
    const w = setup(),
      a = join(w),
      b = join(w);
    w.interact(a.id, 'chest_test', 0);
    w.tick(3000);
    w.leave(a.id);
    w.tick(32000);
    expect(w.getPlayer(b.id)!.items.gold ?? 0).toBe(0);
    for (let i = 0; i < 6; i++) w.tick(33000 + i * 50);
    expect(w.getPlayer(b.id)!.items.gold).toBeGreaterThan(0);
    const expired = setup(),
      c = join(expired);
    expired.interact(c.id, 'chest_test', 0);
    expired.tick(3000);
    expired.leave(c.id);
    expired.tick(123000);
    expect(expired.dropCount).toBe(0);
  });
  it('休息姿态可靠同步给附近玩家，晚进入也能恢复，移动后清除', () => {
    const w = setup(), a = join(w, 60, 52, {}, 50), b = join(w, 61, 52);
    w.tick(7000);
    expect(w.interact(a.id, 'camp_test', 7000)).toBe(true);
    expect(b.messages).toContainEqual({ t: 'restPose', id: a.id, at: { x: 60, z: 50 } });
    const late = join(w, 62, 52);
    const entered = late.messages.flatMap(m => m.t === 'enter' ? m.entities : []);
    expect(entered.find(e => e.id === a.id)).toMatchObject({ restAt: { x: 60, z: 50 } });
    w.moveTo(a.id, 61, 52, 7100);
    expect(b.messages).toContainEqual({ t: 'restPose', id: a.id, at: null });
    const after = join(w, 63, 52).messages.flatMap(m => m.t === 'enter' ? m.entities : []);
    expect(after.find(e => e.id === a.id)).not.toHaveProperty('restAt');
  });
  it('强化只作用于背包原格，重复目标、远处请求与非法目标均不扣金币', () => {
    const w = setup(),
      a = join(w, 70, 52, { blade_1: 1, whetstone: 2, gold: 100 });
    const index = w.getPlayer(a.id)!.slots.findIndex((s) => s?.item === 'blade_1');
    expect(w.enhance(a.id, 'forge_test', index, 'blade_1', 1, 6000, 'gold', 1)).toBe(true);
    expect(w.getPlayer(a.id)!.slots[index]).toMatchObject({ item: 'blade_1', enhance: 1 });
    expect(w.getPlayer(a.id)!.items.gold).toBe(98);
    expect(a.messages).toContainEqual({
      t: 'enhanceResult', requestId: 1, index, item: 'blade_1', from: 0, to: 1, success: true, downgraded: false, gold: 2,
    });
    expect(w.enhance(a.id, 'forge_test', index, 'blade_1', 1, 6001, 'gold', 2)).toBe(false);
    const b = join(w, 90, 52, { blade_1: 1, whetstone: 2, gold: 100 });
    expect(w.enhance(b.id, 'forge_test', 0, 'blade_1', 1, 0, 'gold', 1)).toBe(false);
  });
  it('交互协议拒绝任意对象类型、越界格子与非法强化目标', () => {
    for (const m of [
      { t: 'interact', id: 1 },
      { t: 'interact', id: 'x'.repeat(100) },
      { t: 'enhance', mode: 'gold', requestId: 1, id: 'forge_test', index: 0, item: 'blade_1', target: 0 },
      { t: 'enhance', mode: 'gold', requestId: 1, id: 'forge_test', index: 40, item: 'blade_1', target: 1 },
    ])
      expect(decodeClientMsg(JSON.stringify(m))).toBeNull();
  });
});
describe('交互布局', () => {
  it.each([1, 99, 12345, 20261127])('种子 %s 包含全部点位且每个操作点可到达', (seed) => {
    const map = generateMap(seed),
      path = new Pathfinder(map);
    expect(map.sites!.objects).toHaveLength(59);
    expect(map.sites!.objects.filter(o => o.mine === 'normal')).toHaveLength(16);
    expect(map.sites!.objects.filter(o => o.mine === 'rich')).toHaveLength(4);
    for (const o of map.sites!.objects) {
      expect(isWalkable(map, o.at.x, o.at.z), o.id).toBe(true);
      expect(path.findPath(map.size / 2, map.size / 2, o.at.x, o.at.z, 65536), o.id).not.toBeNull();
    }
    for (const chest of map.sites!.objects.filter((o) => o.kind === 'chest'))
      for (const fire of map.sites!.objects.filter((o) => o.kind === 'campfire'))
        expect(Math.hypot(chest.at.x - fire.at.x, chest.at.z - fire.at.z)).toBeGreaterThanOrEqual(5);
  });
});
