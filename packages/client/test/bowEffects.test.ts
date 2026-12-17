import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BowDraw } from '../src/bowEffects';
import { EntityView } from '../src/entities';
import { Game } from '../src/game';
import { MageEffects } from '../src/mageEffects';
import { HitSparks } from '../src/meleeEffects';
import { mountBowRelease } from '../src/professionPose';

afterEach(() => { vi.restoreAllMocks(); });

function setup(selfId = 1) {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const root = new THREE.Group(), hand = new THREE.Group(), bow = new THREE.Group();
  root.add(hand); hand.add(bow); scene.add(root);
  hand.position.set(.2, 1.34, .5);
  const archer: EntityView = Object.assign(Object.create(EntityView.prototype), {
    root, equipment: { mainHand: 'bow_1' }, shieldSocket: hand, bowRelease: mountBowRelease(bow),
  });
  const targets = [2,3,4].map(id => {
    const node = new THREE.Group();
    node.position.set(id, 0, 10);
    scene.add(node);
    return { root: node, height: 2, headY: 2, flash: vi.fn(), reactToHit: vi.fn(), alive: true };
  });
  const sparks = new HitSparks(scene);
  const fx = new MageEffects(scene, { load(_url, ready) {
    const texture = new THREE.Texture<HTMLImageElement>(); ready?.(texture); return texture;
  }});
  const sound = vi.fn(), cancel = vi.fn(), spawn = vi.fn(), release = vi.fn();
  fx.bows.onRelease = (id, pos) => release(id, pos.clone());
  fx.bows.onCancel = cancel;
  const game: Game = Object.assign(Object.create(Game.prototype), {
    selfId, selectedId: 2, viewOf: (id: number) => id === 1 ? archer : targets[id-2],
    playAt: sound, sparks, mageEffects: fx, floating: { spawn },
    skillEffects: { impact: vi.fn() }, net: { serverNow: () => 10_000 + now },
  });
  const target = targets[0].root.position;
  const shot = { origin: { x: -3, z: -2 }, target, bow: true as const, interval: 900 };
  const hit = (to = 2, technique?: 'powerShot' | 'multiShot' | 'flurry', flurryIndex?: number) =>
    game.handleMessage({ t: 'hit', from: 1, to, damage: 20, shot: technique ? undefined : shot,
      skillFx: { crit: true, technique, flurryIndex } });
  const start = (skill: 'powerShot' | 'multiShot' | 'flurry') =>
    game.handleMessage({ t: 'technique', skill, weapon: 'bow', at: 9900, center: target, id: 1, target: 2 });
  const frame = (ms: number, low = false, selectedId = 2) => {
    now = ms;
    game['selectedId'] = selectedId;
    sparks.update(.016);
    fx.update(10_000 + ms, camera, selfId, selectedId, low);
    // 从批次的实际顶点反算光点中心，连同镜头偏移一起检查。
    const batch = fx['batch']['batches'].get('light_01')!;
    const points = [];
    for (let i=0; i<batch.count; ++i) {
      const at = new THREE.Vector3().fromBufferAttribute(batch.positions, 4*i);
      points.push(at.lerp(new THREE.Vector3().fromBufferAttribute(batch.positions, 4*i+2), .5));
    }
    return points;
  };
  const other = (from: number, to = 0) => fx.bows.fire(from, {
    bowDraw: new BowDraw('attack'), bowPosition: out => out.set(from, 1, 0),
  }, to, undefined, { x: 0, z: 1 });
  return { archer, game, fx, sparks, root, hand, bow, targets, start, hit, shot, release, spawn, sound, cancel, frame, other };
}

describe('游侠松弦与弹道', () => {
  it('忽略服务器旧起点，抬弓跟随移动与转身，离弓后不随射手和目标移动', () => {
    const { bow, root, targets, frame, hit, release, spawn, sound, sparks } = setup();
    hit();
    expect(spawn).toHaveBeenCalledOnce();
    expect(sound.mock.calls[0][0]).toBe('crit');
    expect(sound.mock.calls[0][5]).toBeCloseTo(.31);
    expect(sparks.timeToImpact(targets[0].root)).toBeCloseTo(.31);
    for (const ms of [0, 81, 149, 150]) {
      root.position.set(ms*.00648,0,1);
      root.rotation.y = ms*.005;
      targets[0].root.position.x = ms*.01;
      const points = frame(ms);
      expect(points).toHaveLength(1);
      expect(points[0].distanceTo(bow.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-5);
      expect(release).toHaveBeenCalledTimes(ms < 150 ? 0 : 1);
    }
    const origin = bow.getWorldPosition(new THREE.Vector3());
    root.position.x = 5;
    targets[0].root.position.x = 7;
    expect(frame(167).at(-1)!.distanceTo(origin)).toBeLessThan(1e-5);
    const expected = origin.clone().lerp(new THREE.Vector3(1.5,1.1,10), .5);
    expect(frame(230,true)[0].distanceTo(expected)).toBeLessThan(1e-5);
    frame(309);
    expect(targets[0].flash).not.toHaveBeenCalled();
    expect(frame(310)).toEqual([]);
    expect(targets[0].flash).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

  it('低画质慢帧跨过松弦时刻，首帧拖尾仍接在当前握点', () => {
    const { bow, root, frame, hit, release } = setup();
    hit(); frame(90, true);
    root.position.x = 1.4;
    const points = frame(220, true);
    expect(points).toHaveLength(3);
    const grip = bow.getWorldPosition(new THREE.Vector3());
    expect(points[0].distanceTo(grip)).toBeGreaterThan(1);
    expect(points.at(-1)!.distanceTo(grip)).toBeLessThan(1e-5);
    expect(release).toHaveBeenCalledOnce();
  });

  it('空射在松弦帧从左手沿原方向飞，不安排命中', () => {
    const { archer, game, frame, root, hand, shot, sound, spawn } = setup();
    archer['bowRelease'] = undefined;
    game.handleMessage({ t: 'attackMiss', id: 1, direction: { x: 0, z: 1 }, shot });
    root.position.x = 4;
    const at = hand.getWorldPosition(new THREE.Vector3());
    expect(frame(150)[0].distanceTo(at)).toBeLessThan(1e-5);
    expect(frame(230)[0].distanceTo(at.add(new THREE.Vector3(0,0,5)))).toBeLessThan(1e-5);
    expect(sound).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('对怪普攻落空只显示未命中，照常松弦，不播放受击或清除目标', () => {
    const { game, frame, shot, targets, release, spawn } = setup();
    game.handleMessage({ t: 'attackMiss', id: 1, targetId: 2, direction: { x: 0, z: 1 }, shot });
    expect(game['selectedId']).toBe(2);
    frame(150);
    frame(320);
    expect(spawn).toHaveBeenCalledExactlyOnceWith(2, 2.3, 10, '未命中', 'damage-text missed');
    expect(release).toHaveBeenCalledOnce();
    expect(targets[0].flash).not.toHaveBeenCalled();
    expect(targets[0].reactToHit).not.toHaveBeenCalled();
  });

  it('其他玩家射向本人选中的怪物时，保留松弦和弹道，不显示对方的未命中飘字', () => {
    const { game, frame, shot, release, spawn } = setup(3);
    game.handleMessage({ t: 'attackMiss', id: 1, targetId: 2, direction: { x: 0, z: 1 }, shot });
    expect(frame(150)).toHaveLength(1);
    expect(release).toHaveBeenCalledOnce();
    expect(spawn).not.toHaveBeenCalled();
    expect(game['selectedId']).toBe(2);
  });

  it('强力射击的起手和伤害共用一支箭，命中等待扣除两条消息间的时间', () => {
    const { start, hit, frame, release, targets, sound } = setup();
    start('powerShot');
    frame(30);
    hit(2,'powerShot');
    expect(sound.mock.calls[0][5]).toBeCloseTo(.31);
    expect(frame(180)).toHaveLength(1);
    expect(release).toHaveBeenCalledOnce();
    expect(frame(340)).toEqual([]);
    expect(targets[0].flash).toHaveBeenCalledOnce();
  });

  it('多重射击共用一次松弦，三支箭飞向各自目标，目标离场只移除对应箭', () => {
    const { start, hit, frame, fx, release, targets } = setup();
    start('multiShot');
    for (const id of [2,3,4]) hit(id,'multiShot');
    const points = frame(150);
    expect(points).toHaveLength(3);
    expect(points[0]).toEqual(points[2]);
    expect(release).toHaveBeenCalledOnce();
    fx.remove(3);
    const flying = frame(230,true);
    expect(flying).toHaveLength(6);
    expect(Math.abs(flying[0].x-flying[3].x)).toBeCloseTo(1);
    frame(310);
    expect(targets.map(t => t.flash.mock.calls.length)).toEqual([1,0,1]);
  });

  it.each([true,false])('连射各段重新采样，不补发缺少的命中，第二段收到 %s', second => {
    const { start, hit, frame, root, release } = setup();
    start('flurry');
    for (const ms of [0,400,800]) {
      frame(ms);
      root.position.x = ms/200;
      if (ms !== 400 || second) hit(2,'flurry');
      frame(ms+119);
      frame(ms+120);
      frame(ms+281);
    }
    const positions = release.mock.calls.map(([,at])=>at.x);
    expect(positions).toEqual(second ? [.2,2.2,4.2] : [.2,4.2]);
  });

  it.each([true, false])('连射第二段迟到 220 毫秒仍和第三段各自松弦与命中，带段号 %s', indexed => {
    const { start, hit, frame, root, release, sound, targets } = setup();
    start('flurry');
    for (const [i, ms] of [0, 620, 800].entries()) {
      frame(ms);
      root.position.x = i;
      hit(2, 'flurry', indexed ? i : undefined);
      frame(Math.max(ms, 120 + 400*i));
      expect(release).toHaveBeenCalledTimes(i+1);
      expect(sound.mock.calls[i][5]).toBeCloseTo((280 + i*400 - ms)/1000);
      frame(279 + i*400);
      expect(targets[0].flash).toHaveBeenCalledTimes(i);
      frame(280 + i*400);
      expect(targets[0].flash).toHaveBeenCalledTimes(i+1);
    }
    expect(release.mock.calls.map(([,at]) => at.x)).toEqual([.2,1.2,2.2]);
  });

  it('连射的末段提前到达时不占缺失的第二段，也不提前出现蓄力光点', () => {
    const { start, hit, frame, release, sound } = setup();
    start('flurry');
    hit(2, 'flurry', 0);
    frame(120);
    frame(620);
    hit(2, 'flurry', 2);
    expect(frame(630)).toHaveLength(0);
    expect(sound.mock.calls[1][5]).toBeCloseTo(.46);
    expect(frame(800)).toHaveLength(1);
    frame(920);
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('已过落点的第二段不挪到第三段，保留服务器确认的伤害数字', () => {
    const { start, hit, frame, release, spawn } = setup();
    start('flurry');
    frame(701);
    hit(2, 'flurry', 1);
    expect(frame(920)).toHaveLength(0);
    expect(release).not.toHaveBeenCalled();
    expect(spawn).toHaveBeenCalledOnce();
  });

  it.each([true, false])('同屏拥挤时自己和选中目标先显示，换目标后实时调整，低画质 %s', low => {
    const { other, hit, frame, release } = setup();
    const limit = low ? 10 : 24;
    for (let i = 0; i < limit; ++i) other(i + 10);
    other(60);
    other(61, 1);
    other(62, 60);
    other(63);
    hit();
    const heads = (selected: number) => frame(150, low, selected).map(p => +p.x.toFixed(1));
    expect(heads(60)).toHaveLength(limit);
    expect(heads(60)).toEqual(expect.arrayContaining([.2, 60, 61, 62]));
    expect(heads(60)).not.toContain(63);
    expect(heads(63)).toContain(63);
    expect(heads(63)).not.toContain(60);
    expect(release).toHaveBeenCalledTimes(limit + 5);
  });

  it('两帧之间切换目标后弹道池饱和，保留本人多重射击和新选中的射手', () => {
    const { other, start, hit, frame, game } = setup();
    frame(0, true, 0);
    game['selectedId'] = 60;
    other(60);
    start('multiShot');
    for (const id of [2,3,4]) hit(id,'multiShot');
    for (let i=0; i<50; ++i) other(100+i);
    const heads = frame(150, true, 60);
    expect(heads).toHaveLength(10);
    expect(heads.filter(p => Math.abs(p.x-.2)<1e-5)).toHaveLength(3);
    expect(heads.some(p => p.x===60)).toBe(true);
  });

  it('未锁敌时空射的目标编号 0 不挤占本人受击的优先级', () => {
    const { other, frame } = setup();
    for (let i = 0; i < 12; ++i) other(10+i);
    other(50, 1);
    expect(frame(150, true, 0).some(p => p.x === 50)).toBe(true);
  });

  it('起手被打断时撤销对应的命中反馈，已发射的箭继续飞行', () => {
    const { hit, frame, archer, targets, release, sound, cancel } = setup();
    hit(); frame(100);
    archer.performTechnique('backstep', 0, 0);
    expect(cancel).toHaveBeenCalledWith(sound.mock.calls[0][4]);
    expect(frame(320)).toEqual([]);
    expect(release).not.toHaveBeenCalled();
    expect(targets[0].flash).not.toHaveBeenCalled();
    hit(); frame(470);
    archer.performTechnique('backstep', 0, 0);
    expect(frame(530).length).toBeGreaterThan(0);
    frame(630);
    expect(targets[0].flash).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

  it('射手离场或跨过整段飞行时间后不补播', () => {
    const { frame, hit, fx, release } = setup();
    hit(); frame(70); fx.remove(1);
    expect(frame(160)).toEqual([]);
    hit();
    expect(frame(2000)).toEqual([]);
    expect(release).not.toHaveBeenCalled();
  });
});
