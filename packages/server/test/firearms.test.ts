import { describe, expect, it } from 'vitest';
import {
  defaultAppearance, emptyMap, isPistol, Pathfinder, PISTOL_RELOAD_MS, PLAYER_RESPAWN_MS, POTION_COOLDOWN_MS,
} from '@mmo/shared';
import type { Equipment, FirearmState, Inventory, Point, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';
import type { PathJob, WorldCompute } from '../src/compute';

function player(world: World, gear: Equipment = { mainHand: 'pistol_1' }, at: Point = { x: 80.5, z: 80.5 },
  faction: 'stonewatch' | 'tidebound' = 'stonewatch', items: Inventory = {}, hp = 100, classId: 'adventurer' | 'archer' = isPistol(gear) ? 'archer' : 'adventurer') {
  const messages: ServerMsg[] = [];
  const conn = { send: (message: ServerMsg) => messages.push(message) };
  const id = world.join(faction, conn, 0, at, hp, items, null,
    { characterId: faction === 'stonewatch' ? 1 : 2, faction, classId, appearance: defaultAppearance('male'), equipment: gear });
  return { id, messages, conn };
}
function ammunition(messages: ServerMsg[]): FirearmState {
  const state = messages.filter(m => m.t === 'firearmState').at(-1)!;
  return { rounds: state.rounds, reloadUntil: state.reloadUntil };
}
function hits(messages: ServerMsg[], from: number) {
  return messages.filter(m => m.t === 'hit' && m.from === from);
}
function backgroundWorld() {
  const map = emptyMap(256);
  map.blocked[85 * map.size + 80] = 1;
  const pathfinder = new Pathfinder(map);
  const worker = { online: true };
  const requests: { jobs: PathJob[]; finish(outcome?: 'path' | 'unreachable' | 'failed'): void }[] = [];
  const compute: WorldCompute = {
    get hasPaths() { return worker.online; },
    get pathCapacity() { return worker.online ? 32 : 0; },
    submit(jobs, done) {
      requests.push({ jobs, finish(outcome = 'path') {
        done(jobs, outcome === 'failed' ? null : jobs.map(job => ({ ...job,
          path: outcome === 'unreachable' ? null : pathfinder.findPath(job.from.x, job.from.z, job.to.x, job.to.z),
        })));
      } });
    },
  };
  return { world: new World(map, () => .9, undefined, compute, Math.random, () => 0, () => 1), worker, requests };
}
const armor: Equipment = {
  head: 'plate_head_2', chest: 'plate_chest_2', hands: 'plate_hands_2', legs: 'plate_legs_2', feet: 'plate_feet_2', offHand: 'shield_3',
};

describe('权威手枪战斗', () => {
  it('未选目标的空射消耗一发子弹并同步枪口动作，不造成伤害', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world), bystander = player(world, {}, { x: 82.5, z: 80.5 }, 'tidebound');
    world.tick(0);
    world.tick(PISTOL_RELOAD_MS);
    gunner.messages.length = 0;
    bystander.messages.length = 0;
    world.attackInput(gunner.id, true, PISTOL_RELOAD_MS, { x: 1, z: 0 });
    expect(ammunition(gunner.messages)).toEqual({ rounds: 7, reloadUntil: null });
    expect(gunner.messages).toContainEqual({ t: 'attackMiss', id: gunner.id, direction: { x: 1, z: 0 }, shot: { interval: 800 } });
    expect(bystander.messages).toContainEqual({ t: 'attackMiss', id: gunner.id, direction: { x: 1, z: 0 }, shot: { interval: 800 } });
    expect(hits(gunner.messages, gunner.id)).toHaveLength(0);
    expect(world.getPlayer(bystander.id)?.hp).toBe(100);
  });

  it('安全区内未选目标也播放无声扣扳机动作，不消耗弹药', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world, { mainHand: 'pistol_1' }, { x: 128.5, z: 128.5 });
    world.tick(0);
    world.tick(PISTOL_RELOAD_MS);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
    gunner.messages.length = 0;
    world.attackInput(gunner.id, true, PISTOL_RELOAD_MS, { x: 1, z: 0 });
    expect(gunner.messages).toContainEqual({ t: 'attackMiss', id: gunner.id, direction: { x: 1, z: 0 },
      shot: { interval: 800, dry: true } });
    expect(gunner.messages.filter(message => message.t === 'firearmState')).toHaveLength(0);
  });

  it('六阶和七阶手枪分别使用自身换弹时间', () => {
    for (const [item, duration] of [['pistol_6', 1400], ['pistol_7', 1650]] as const) {
      const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
      const gunner = player(world, { mainHand: item });
      world.tick(0);
      expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: duration });
      world.tick(duration - 1);
      expect(ammunition(gunner.messages).rounds).toBe(0);
      world.tick(duration);
      expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
    }
  });
  it('空弹匣登录，完整装填后在近战范围外命中，子弹通过私有可靠消息同步', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world), target = player(world, {}, { x: 90.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id);
    world.tick(0);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: 2000 });
    world.tick(1999);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(0);
    world.tick(2000);
    expect(world.getPlayer(target.id)?.hp).toBe(77);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 7, reloadUntil: null });
    expect(hits(gunner.messages, gunner.id)).toEqual([
      { t: 'hit', from: gunner.id, to: target.id, damage: 23,
        shot: { origin: { x: 80.5, z: 80.5 }, target: { x: 90.5, z: 80.5 }, interval: 800 } },
    ]);
    expect(target.messages.filter(m => m.t === 'firearmState')).toHaveLength(1);
    expect(target.messages).toContainEqual({ t: 'reloadPose', id: gunner.id, until: 2000 });
    expect(target.messages).toContainEqual({ t: 'reloadPose', id: gunner.id, until: null, completed: true });
  });

  it('八发后等最后一枪冷却再换弹，装填期间不伤人、不消耗背包', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world), target = player(world, armor, { x: 89.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0);
    for (let time = 2000; time <= 7600; time += 800) world.tick(time);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(8);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: null });
    world.tick(8399);
    expect(world.reload(gunner.id, 8399)).toBe(false);
    world.tick(8400);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: 10400 });
    world.tick(10399);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(8);
    world.tick(10400);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(9);
    expect(gunner.messages.filter(m => m.t === 'inv')).toHaveLength(1);
    expect(world.stats.pistolShots).toBe(9);
    expect(world.stats.reloadsCompleted).toBe(2);
  });

  it.each(['距离', '墙壁'] as const)('%s 阻止射击且不扣子弹', reason => {
    const map = emptyMap(256);
    if (reason === '墙壁') map.blocked[80 * map.size + 85] = 1;
    const world = new World(map, () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world), target = player(world, {}, { x: reason === '距离' ? 90.51 : 89.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0); world.tick(2000);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
    expect(world.getPlayer(target.id)?.hp).toBe(100);
  });

  it('近战武器仍不能隔着十米打人', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world, { mainHand: 'sword' }), target = player(world, {}, { x: 89.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0); world.tick(2000);
    expect(world.getPlayer(target.id)?.hp).toBe(100);
    expect(world.reload(gunner.id)).toBe(false);
  });

  it('已接受的移动不打断换弹，移动中射击按原伤害的八成结算', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world), target = player(world, {}, { x: 89.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0);
    expect(world.moveTo(gunner.id, 100, 80.5, 1000)).toBe(true);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: 2000 });
    expect(world.reload(gunner.id, 1000)).toBe(false);
    world.tick(2000);
    expect(hits(gunner.messages, gunner.id)).toMatchObject([{ damage: 18 }]);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 7, reloadUntil: null });
  });

  it('后台寻路期间仍能射击，走远后可手动补弹', () => {
    const { world, requests } = backgroundWorld();
    const gunner = player(world), target = player(world, {}, { x: 89.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0); world.tick(2000);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 7, reloadUntil: null });
    expect(world.moveTo(gunner.id, 80.5, 90.5, 2100)).toBe(true);
    world.tick(2800);
    expect(requests).toHaveLength(1);
    expect(hits(gunner.messages, gunner.id)).toMatchObject([{ damage: 23 }, { damage: 23 }]);
    expect(world.reload(gunner.id, 2800)).toBe(false);
    requests[0].finish();
    expect(world.reload(gunner.id, 3000)).toBe(false);
    world.tick(3050);
    expect(world.reload(gunner.id, 3050)).toBe(false);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(2);
    for (let now = 3100; now <= 6500; now += 50) world.tick(now);
    expect(world.getVitals(gunner.id)).toMatchObject({ x: 80.5, z: 90.5 });
    expect(world.reload(gunner.id, 6500)).toBe(true);
    world.tick(6500 + PISTOL_RELOAD_MS);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
  });

  it('后台寻路耗时超过装填时长仍正常完成自动换弹', () => {
    const { world, requests } = backgroundWorld(), gunner = player(world);
    world.moveTo(gunner.id, 80.5, 90.5, 0); world.tick(0); world.tick(3000);
    expect(requests).toHaveLength(1);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
    expect(world.reload(gunner.id, 3000)).toBe(false);
    requests[0].finish('unreachable');
    expect(world.reload(gunner.id, 4000)).toBe(false);
    world.tick(4000);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
    world.tick(6000);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
  });

  it.each(['path', 'failed'] as const)('旧任务返回 %s 不会覆盖新路线或额外射击', outcome => {
    const { world, requests } = backgroundWorld();
    const gunner = player(world), target = player(world, {}, { x: 89.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0); world.tick(2000);
    world.moveTo(gunner.id, 80.5, 90.5, 2100); world.tick(2100);
    world.moveTo(gunner.id, 80.5, 91.5, 2250); world.tick(2250);
    expect(requests).toHaveLength(2);
    requests[0].finish(outcome); world.tick(3000);
    expect(world.getVitals(gunner.id)).toMatchObject({ x: 80.5, z: 80.5 });
    expect(hits(gunner.messages, gunner.id)).toHaveLength(2);
    expect(world.reload(gunner.id, 3000)).toBe(false);
    requests[1].finish('unreachable'); world.tick(3050);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(2);
    expect(requests).toHaveLength(2);
  });

  it.each(['path', 'failed'] as const)('停步覆盖后台移动不重置装填，迟到的 %s 不再影响人物', outcome => {
    const { world, requests } = backgroundWorld(), gunner = player(world);
    world.moveTo(gunner.id, 80.5, 90.5, 0); world.tick(0);
    world.moveTo(gunner.id, 80.5, 80.5, 150); world.tick(150);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: 2000 });
    requests[0].finish(outcome); world.tick(200);
    expect(world.getVitals(gunner.id)).toMatchObject({ x: 80.5, z: 80.5 });
    world.tick(2150);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
    expect(requests).toHaveLength(1);
  });

  it.each([true, false])('后台任务失败后在线状态为 %s，重试期间仍能完成装填', online => {
    const { world, requests, worker } = backgroundWorld(), gunner = player(world);
    world.moveTo(gunner.id, 80.5, 90.5, 0); world.tick(0);
    worker.online = online; requests[0].finish('failed');
    expect(world.reload(gunner.id, 25)).toBe(false);
    world.tick(50);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: 2000 });
    world.tick(150);
    if (online) {
      expect(requests).toHaveLength(2);
      expect(world.reload(gunner.id, 150)).toBe(false);
      requests[1].finish();
    }
    for (let now = 200; now <= 7000; now += 50) world.tick(now);
    expect(world.getVitals(gunner.id)).toMatchObject({ x: 80.5, z: 90.5 });
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
  });

  it('原路线已绕到墙另一侧时重新寻路，等待旧结果期间装填继续', () => {
    const { world, requests } = backgroundWorld(), gunner = player(world);
    world.moveTo(gunner.id, 82.5, 86.5, 0); world.tick(0);
    world.moveTo(gunner.id, 79.5, 86.5, 150); world.tick(150);
    expect(requests).toHaveLength(1);
    for (let now = 200; now <= 2500; now += 50) world.tick(now);
    expect(world.getVitals(gunner.id)).toMatchObject({ x: 82.5, z: 86.5 });
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
    requests[0].finish(); world.tick(2550);
    // 旧结果的首段要穿墙；当前位置重算后应沿墙上方水平走，不能切回旧的拐点。
    expect(world.getVitals(gunner.id)?.x).toBeLessThan(82.5);
    expect(world.getVitals(gunner.id)?.z).toBe(86.5);
    for (let now = 2600; now <= 6000; now += 50) world.tick(now);
    expect(world.getVitals(gunner.id)).toMatchObject({ x: 79.5, z: 86.5 });
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
  });

  it.each([true, false])('寻路期间重新接入（先断线：%s）不会被旧任务永久阻止换弹', disconnect => {
    const { world, requests } = backgroundWorld(), gunner = player(world);
    world.moveTo(gunner.id, 80.5, 90.5, 0); world.tick(0);
    if (disconnect) world.disconnect(gunner.id);
    world.reconnect(gunner.id, gunner.conn, 50);
    expect(world.reload(gunner.id, 50)).toBe(true);
    requests[0].finish(); world.tick(100);
    expect(world.getVitals(gunner.id)).toMatchObject({ x: 80.5, z: 80.5 });
    world.tick(2050);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
  });

  it('寻路期间被怪物击杀，复活后旧结果不能移动人物或妨碍重新装填', () => {
    const { world, requests } = backgroundWorld();
    const gunner = player(world, undefined, undefined, undefined, {}, 1);
    world.moveTo(gunner.id, 80.5, 90.5, 0); world.tick(0);
    world.spawnMonster(81.5, 80.5); world.tick(50);
    expect(world.getPlayer(gunner.id)?.dead).toBe(true);
    const respawnAt = 50 + PLAYER_RESPAWN_MS;
    world.tick(respawnAt);
    const at = world.getVitals(gunner.id);
    expect(world.getPlayer(gunner.id)?.dead).toBe(false);
    expect(world.reload(gunner.id, respawnAt)).toBe(true);
    requests[0].finish(); world.tick(respawnAt + 50);
    expect(world.getVitals(gunner.id)).toEqual(at);
    world.tick(respawnAt + PISTOL_RELOAD_MS);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
  });

  it('手动补满剩余弹量，挨打不会中断换弹', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world), target = player(world, armor, { x: 81.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0); world.tick(2000);
    world.setTarget(gunner.id, 0);
    expect(world.reload(gunner.id, 2800)).toBe(true);
    world.setTarget(target.id, gunner.id); world.tick(3000);
    expect(world.getPlayer(gunner.id)!.hp).toBeLessThan(100);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 7, reloadUntil: 4800 });
    world.tick(4800);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
  });

  it('确认后的换枪和换弓不赠送弹量，未提交的换装不能开火', () => {
    let confirm: (() => void) | undefined;
    const persistence: WorldPersistence = { save() {}, transfer(_id, _state, _change, done) { confirm = () => done('gear', 3000); } };
    const world = new World(emptyMap(256), () => .9, persistence);
    const gunner = player(world, { mainHand: 'pistol_1' }, undefined, undefined, { bow_1: 1 }, 100, 'archer');
    const target = player(world, {}, { x: 89.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0); world.tick(2000);
    expect(world.equip(gunner.id, 'bow_1', 0)).toBe(true);
    world.tick(2800);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(1);
    expect(gunner.messages.filter(m => m.t === 'equipment')).toHaveLength(0);
    confirm!();
    expect(world.getPlayer(gunner.id)?.equipment).toEqual({ mainHand: 'bow_1' });
    expect(world.equip(gunner.id, 'pistol_1', 0)).toBe(true);
    world.tick(3000);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(1);
    confirm!(); world.tick(3050);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 6, reloadUntil: null });
  });

  it('同实体重连取消换弹并保留弹量，新实体必须重新装填', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world), target = player(world, armor, { x: 89.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0); world.tick(2000);
    world.setTarget(gunner.id, 0); world.reload(gunner.id, 2800);
    world.disconnect(gunner.id);
    world.reconnect(gunner.id, gunner.conn, 3100);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 7, reloadUntil: null });
    world.leave(gunner.id);
    expect(ammunition(player(world).messages)).toEqual({ rounds: 0, reloadUntil: null });
  });

  it('换弹中的进入视野包含原始截止时间，不会给旁观者重开两秒', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1), gunner = player(world);
    world.tick(0); world.tick(1000);
    const observer = player(world, {}, { x: 82, z: 80.5 }, 'tidebound');
    const entered = observer.messages.flatMap(m => m.t === 'enter' ? m.entities : []);
    expect(entered.find(e => e.id === gunner.id)).toMatchObject({ reloadUntil: 2000 });
  });

  it('直接顶号也会中断换弹，向新连接和观察者发布一致状态', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1), gunner = player(world);
    const target = player(world, armor, { x: 89.5, z: 80.5 }, 'tidebound');
    world.setTarget(gunner.id, target.id); world.tick(0); world.tick(2000);
    world.setTarget(gunner.id, 0); world.reload(gunner.id, 2800);
    const messages: ServerMsg[] = [];
    world.reconnect(gunner.id, { send: msg => messages.push(msg) }, 3100);
    expect(ammunition(messages)).toEqual({ rounds: 7, reloadUntil: null });
    expect(target.messages.filter(m => m.t === 'reloadPose').at(-1))
      .toEqual({ t: 'reloadPose', id: gunner.id, until: null });
    world.tick(4800);
    expect(ammunition(messages)).toEqual({ rounds: 7, reloadUntil: null });
  });

  it.each([['pistol_1', PISTOL_RELOAD_MS], ['pistol_6', 1400]] as const)(
    '%s 使用补给打断换弹，800 毫秒后才按原时长重新装填', (mainHand, reloadMs) => {
      const world = new World(emptyMap(256), () => .9);
      const gunner = player(world, { mainHand }, undefined, undefined, { potion: 1 }, 50);
      const usedAt = POTION_COOLDOWN_MS + 100;
      world.tick(usedAt - 100);
      expect(ammunition(gunner.messages).reloadUntil).toBe(usedAt - 100 + reloadMs);
      expect(world.useItem(gunner.id, 'potion', usedAt)).toBe(true);
      expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: null });
      world.tick(usedAt + 799);
      expect(world.reload(gunner.id, usedAt + 799)).toBe(false);
      expect(ammunition(gunner.messages).reloadUntil).toBeNull();
      world.tick(usedAt + 800);
      const done = usedAt + 800 + reloadMs;
      expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: done });
      world.tick(done - 1);
      expect(ammunition(gunner.messages).rounds).toBe(0);
      world.tick(done);
      expect(ammunition(gunner.messages)).toEqual({ rounds: 8, reloadUntil: null });
    });

  it('有余弹时补给后等待 800 毫秒恢复射击，使用失败不延长等待', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world, { mainHand: 'pistol_1' }, undefined, undefined, { potion: 2 }, 30);
    const target = player(world, {}, { x: 85.5, z: 80.5 }, 'tidebound');
    world.tick(0);
    world.tick(PISTOL_RELOAD_MS);
    const usedAt = POTION_COOLDOWN_MS;
    expect(world.useItem(gunner.id, 'potion', usedAt)).toBe(true);
    world.setTarget(gunner.id, target.id);
    world.tick(usedAt + 799);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(0);
    expect(world.useItem(gunner.id, 'potion', usedAt + 799)).toBe(false);
    world.tick(usedAt + 800);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(1);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 7, reloadUntil: null });
  });

  it('安全区内连 PvE 也不能射击', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const gunner = player(world, { mainHand: 'pistol_1' }, { x: 141.5, z: 128.5 });
    expect(world.inSafeZone(141.5, 128.5)).toBe(true);
    const target = world.spawnMonster(147.5, 128.5);
    world.setTarget(gunner.id, target); world.tick(0); world.tick(2000);
    expect(ammunition(gunner.messages).rounds).toBe(8);
    expect(hits(gunner.messages, gunner.id)).toHaveLength(0);
  });

  it('死亡清空弹量，PvP 保留真实手枪，复活不会获得免费弹匣', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1), gunner = player(world, undefined, undefined, undefined, {}, 12);
    const enemy = player(world, { mainHand: 'sword' }, { x: 81.5, z: 80.5 }, 'tidebound');
    world.tick(0); world.tick(2000);
    world.setTarget(enemy.id, gunner.id); world.tick(2050);
    expect(world.getPlayer(gunner.id)?.dead).toBe(true);
    expect(ammunition(gunner.messages)).toEqual({ rounds: 0, reloadUntil: null });
    const drops = enemy.messages.flatMap(m => m.t === 'enter' ? m.entities : []);
    expect(drops.some(e => e.kind === 'drop' && e.item === 'pistol_1')).toBe(false);
    expect(world.getPlayer(gunner.id)?.equipment).toEqual({ mainHand: 'pistol_1' });
    world.tick(2050 + PLAYER_RESPAWN_MS);
    expect(ammunition(gunner.messages).rounds).toBe(0);
    expect(world.getPlayer(gunner.id)?.equipment).toEqual({ mainHand: 'pistol_1' });
  });
});
