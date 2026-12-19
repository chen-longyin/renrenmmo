import { describe, expect, it, vi } from 'vitest';
import { CLIENT_MOVE_DISTANCE, parseSpace, Pathfinder, SpaceProjection, spatialMap } from '@mmo/shared';
import type { Point } from '@mmo/shared';
import example from '../../../docs/space.example.json';
import { MoveMarker } from '../src/input';
import { TargetRing } from '../src/effects';
import { Game } from '../src/game';
import { QuestNavigation } from '../src/questNavigation';

const s = parseSpace(JSON.stringify(example));
const finder = new Pathfinder(spatialMap(20261127, s));
const place = (id: string) => s.places.find(p => p.id === id)!;

describe('空间地图', () => {
  it('重复点击和选中目标不会累加山坡高度', () => {
    for (const marker of [new MoveMarker(), new TargetRing()]) {
      const y = marker.mesh.position.y;
      for (let i = 0; i < 120; i++) marker.show(14124, -64, 4);
      expect(marker.mesh.position.y).toBeCloseTo(y + 4);
      marker.show(14080, -64);
      expect(marker.mesh.position.y).toBe(y);
      marker.mesh.geometry.dispose();
      marker.mesh.material.dispose();
    }
  });

  it('全图和局部视口共享投影，负坐标可逆，留白、远景和越界不映射', () => {
    const view = SpaceProjection.overview(s, 720);
    expect(view.unproject(s, { x: 360, z: 50 })).toBeNull();
    expect(view.unproject(s, view.project(s.display))).toBeNull();
    expect(view.unproject(s, { x: 720, z: 360 })).toBeNull();
    expect(view.unproject(s, { x: NaN, z: 360 })).toBeNull();
    expect(new SpaceProjection(place('west'), 720, view.scale).clamp(s)).toEqual(view.center);
    for (const p of s.places) {
      for (const v of [view, new SpaceProjection(p, 256, 4), new SpaceProjection(p, 720, 8)]) {
        const result = v.unproject(s, v.project(p))!;
        expect(result.x).toBeCloseTo(p.x, 8);
        expect(result.z).toBeCloseTo(p.z, 8);
      }
    }
  });

  it('从负坐标到山坡，只向普通移动提交有路可走的短段，抵达准确目标', () => {
    let from: Point = place('origin'), count = 0;
    const move = (x: number, z: number) => {
      expect(Math.hypot(x - from.x, z - from.z)).toBeLessThan(CLIENT_MOVE_DISTANCE);
      expect(finder.findPath(from.x, from.z, x, z)).toBeTruthy();
      from = { x, z };
      return ++count < 500;
    };
    const nav = new QuestNavigation(finder);
    expect(nav.walkTo(from, place('hill'), move)).toBe('moving');
    while (nav.active) nav.update(from, false, move);
    expect(count).toBeGreaterThan(270);
    expect(from).toEqual({ x: 14124, z: -64 });
    expect(nav.walkTo(from, place('islet'), move)).toBe('unreachable');
    expect(nav.walkTo(from, place('west'), () => false)).toBe('rejected');
    expect(nav.active).toBe(false);
  });

  it('改点和服务器纠正使旧的分段路线失效', () => {
    const nav = new QuestNavigation(finder), move = vi.fn(() => true);
    nav.walkTo(place('east'), place('origin'), move);
    nav.walkTo(place('east'), place('west'), move);
    expect(move).toHaveBeenLastCalledWith(14074, -63.5);
    expect(nav.update(place('bridge'), false, move)).toBe('interrupted');
    expect(nav.update(place('west'), false, move)).toBe('idle');
    expect(move).toHaveBeenCalledTimes(2);
  });

  it.each(['attack', 'hit', 'keyboard'])('%s 打断长途导航并清理目标', action => {
    const travel = new QuestNavigation(finder);
    travel.walkTo(place('west'), place('origin'), () => true);
    const game = Object.assign(Object.create(Game.prototype), {
      travel, selfId: 9, net: { send: vi.fn() }, onHit: vi.fn(), hud: { setDestination: vi.fn() },
      marker: { hide: vi.fn() }, stopAutomaticMove: vi.fn(), local: { stopMovement: vi.fn() },
      autoAttack: { manual: vi.fn() }, targeting: { targetId: 0 }, relics: { interrupt: vi.fn() },
      interactions: { close: vi.fn() },
    });
    if (action === 'attack') game.sendAttack(true);
    if (action === 'hit') game.handleMessage({ t: 'hit', from: 1, to: 9, damage: 2 });
    if (action === 'keyboard') game.beginKeyboard();
    expect(travel.active).toBe(false);
    expect(game.hud.setDestination).toHaveBeenCalledOnce();
    expect(game.stopAutomaticMove).toHaveBeenCalledOnce();
  });
});
