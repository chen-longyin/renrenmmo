import { describe, expect, it } from 'vitest';
import { defaultAppearance, emptyMap, isPistol, generateMap, PISTOL_RELOAD_MS, villagePosition } from '@mmo/shared';
import type { Equipment, GameMap, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';
import type { WorldCompute } from '../src/compute';

function setup(hp = 100, equipment: Equipment = {}, compute?: WorldCompute, map: GameMap = emptyMap(256)) {
  const world = new World(map, () => .9, undefined, compute);
  const messages: ServerMsg[] = [], observerMessages: ServerMsg[] = [];
  const conn = { send: (msg: ServerMsg) => messages.push(msg) };
  const id = world.join('被攻击者', conn, 0, { x: 80.5, z: 80.5 }, hp, undefined, null,
    { characterId: 1, faction: 'stonewatch', classId: isPistol(equipment) ? 'archer' : 'adventurer', appearance: defaultAppearance('male'), equipment });
  world.join('旁观者', { send: msg => observerMessages.push(msg) }, 0, { x: 75.5, z: 80.5 });
  const monster = world.spawnMonster(81.5, 80.5);
  messages.length = observerMessages.length = 0;
  return { world, id, monster, messages, observerMessages, conn, player: () => world.getPlayer(id)! };
}
const hints = (messages: ServerMsg[]) => messages.filter(msg => msg.t === 'retaliationHint');

describe('权威受击反击提示', () => {
  it('有效的非致命怪物伤害只提示受击者，携带当前目标序号，不替玩家选敌', () => {
    const { world, id, monster, messages, observerMessages, player } = setup();
    world.setTarget(id, 0, 6);
    world.tick(50);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'hit', from: monster, to: id }));
    expect(hints(messages)).toEqual([{ t: 'retaliationHint', from: monster, time: 50, targetSeq: 6 }]);
    expect(hints(observerMessages)).toEqual([]);
    expect(player().moving).toBe(false);
    expect(player().hp).toBeLessThan(100);
    expect(messages.some(msg => msg.t === 'hit' && msg.from === id)).toBe(false);
    // 客户端仍通过普通 target 发起攻击，由现有伤害判定结算。
    world.setTarget(id, monster, 7);
    world.tick(100);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'hit', from: id, to: monster }));
  });

  it('当前攻击目标不会被另一只怪的攻击抢走', () => {
    const { world, id, monster, messages } = setup();
    const selected = world.spawnMonster(79, 80.5);
    world.setTarget(id, selected, 1);
    world.tick(50);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'hit', from: monster, to: id }));
    expect(hints(messages)).toEqual([]);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'hit', from: id, to: selected }));
  });

  it.each(['moving', 'pending', 'worker'] as const)('%s 状态受伤也不能发出站定反击提示', stage => {
    const map = emptyMap(256); map.blocked[85 * map.size + 80] = 1;
    // 工作线程暂时没有额度，或已经接单但尚未返回路线。
    const compute: WorldCompute = { hasPaths: true, pathCapacity: stage === 'pending' ? 0 : 32, submit() {} };
    const { world, id, messages, player } = setup(100, {}, stage === 'moving' ? undefined : compute, map);
    world.moveTo(id, 80.5, 90.5, 1);
    world.tick(50);
    expect(player().hp).toBeLessThan(100);
    expect(hints(messages)).toEqual([]);
  });

  it('致命伤害、死亡后的重复 tick 不触发反击', () => {
    const { world, messages, player } = setup(1);
    world.tick(50); world.tick(100);
    expect(player().dead).toBe(true);
    expect(hints(messages)).toEqual([]);
  });

  it('玩家之间的有效伤害不触发怪物自动反击', () => {
    const world = new World(emptyMap(256), () => .9), messages: ServerMsg[] = [];
    const id = world.join('防守方', { send: msg => messages.push(msg) }, 0, { x: 80.5, z: 80.5 }, 100,
      undefined, null, { characterId: 1, faction: 'stonewatch', appearance: defaultAppearance('male') });
    const attacker = world.join('攻击方', { send() {} }, 0, { x: 81.5, z: 80.5 }, 100,
      undefined, null, { characterId: 2, faction: 'tidebound', appearance: defaultAppearance('female') });
    world.setTarget(attacker, id, 1); world.tick(50);
    expect(world.getPlayer(id)!.hp).toBeLessThan(100);
    expect(hints(messages)).toEqual([]);
  });

  it('手枪换弹期间可以提示选敌，但选敌和受伤不打断装填', () => {
    const { world, id, monster, messages } = setup(100, { mainHand: 'pistol_1' });
    expect(world.reload(id, 0)).toBe(true);
    world.tick(50);
    expect(hints(messages)).toHaveLength(1);
    world.setTarget(id, monster, 1);
    expect(messages.filter(msg => msg.t === 'firearmState').at(-1)?.reloadUntil).toBe(PISTOL_RELOAD_MS);
    world.tick(PISTOL_RELOAD_MS);
    expect(messages).toContainEqual(expect.objectContaining({ t: 'hit', from: id, to: monster, shot: expect.any(Object) }));
  });

  it('同一实体重连对齐新客户端序号，不沿用旧连接的目标', () => {
    const { world, id, monster } = setup();
    world.setTarget(id, monster, 99);
    world.disconnect(id);
    const messages: ServerMsg[] = [];
    world.reconnect(id, { send: msg => messages.push(msg) }, 10);
    world.tick(50);
    expect(hints(messages)).toEqual([{ t: 'retaliationHint', from: monster, time: 50, targetSeq: 0 }]);
    expect(messages.some(msg => msg.t === 'hit' && msg.from === id)).toBe(false);
  });

  it('首领范围技能造成伤害也会发出反击提示', () => {
    const world = new World(generateMap(20261202), () => .9), messages: ServerMsg[] = [];
    const bossId = world.spawnWorldBoss()!, boss = world.getMonster(bossId)!;
    const id = world.join('首领试炼', { send: msg => messages.push(msg) }, 0, { x: boss.x + 5, z: boss.z });
    for (let now = 50; now <= 11200; now += 50) world.tick(now);
    expect(world.getPlayer(id)!.hp).toBeLessThan(100);
    expect(hints(messages)).toContainEqual({ t: 'retaliationHint', from: bossId, time: 11200, targetSeq: 0 });
  });

  it('村庄内不会由附近怪物触发反击', () => {
    const world = new World(emptyMap(256), () => .9), messages: ServerMsg[] = [];
    const home = villagePosition(256, 'stonewatch');
    const id = world.join('安全区玩家', { send: msg => messages.push(msg) }, 0, home);
    world.spawnMonster(home.x + 1, home.z);
    for (let now = 50; now <= 1000; now += 50) world.tick(now);
    expect(world.getPlayer(id)!.hp).toBe(100);
    expect(hints(messages)).toEqual([]);
  });
});
