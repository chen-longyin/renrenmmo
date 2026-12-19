import { describe, expect, it, vi } from 'vitest';
import { emptyMap, parseSpace, spatialMap } from '@mmo/shared';
import sample from '../../../docs/wild.example.json';
import { contentFor } from '../src/world-extension/worldContent';
import { World } from '../src/world';

const make = () => spatialMap(20261127, parseSpace(JSON.stringify(sample)));
describe('世界内容', () => {
  it('保留默认入口，空地图与外部地点均拒绝河谷交互', () => {
    const map = make();
    const source = contentFor(map);
    expect(source.points).toHaveLength(8);
    expect(source.accepts('target')).toBe(true);
    for (const tag of ['interact', 'buy', 'relic', 'storyClaim', 'smith', 'warehouse'] as const) {
      expect(contentFor(emptyMap(128)).accepts(tag)).toBe(true);
      expect(source.accepts(tag)).toBe(false);
    }
    delete map.space!.encounters;
    expect(contentFor(map).points).toEqual([]);
  });

  it('生成前拒绝非法地点、出生点、重叠、越权、非法等级与超额', () => {
    for (const patch of [{ place: 'unknown' }, { place: 'east' }, { place: 'camp-1' },
      { kind: 'ancientDragon' }, { kind: 'constructor' }, { level: 4 }, { level: 1.5 }, { drop: 'sword' }]) {
      const map = make();
      Object.assign(map.space!.encounters![0], patch);
      expect(() => contentFor(map)).toThrow();
    }
    const map = make();
    map.space!.encounters!.length = 65;
    expect(() => contentFor(map)).toThrow();
  });

  it('由官方生成和结算，空间图停用河谷定时更新', () => {
    const map = make();
    const world = new World(map);
    const timers = [vi.spyOn(world.interactions, 'tick'), vi.spyOn(world.relics, 'tick'),
      vi.spyOn(world, 'updateDragonSchedule' as never)];
    for (const p of contentFor(map).points) {
      const id = world.spawnMonster(p.x, p.z, p.kind, p.level);
      expect(world.getMonster(id)).toMatchObject({ x: p.x, z: p.z });
    }
    for (let i = 1; i <= 65; i++) world.tick(i * 50);
    for (const timer of timers) expect(timer).not.toHaveBeenCalled();
  });
});
