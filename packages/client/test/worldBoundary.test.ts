import { afterEach, expect, it, vi } from 'vitest';
import { parseSpace, TICK_MS } from '@mmo/shared';
import { worldBuild } from '../config/world-extension/worldBuild';
import { prepareMap } from '../src/prepareMap';
import { RegionMovementClock } from '../src/world-extension/regionMovementClock';
import sample from '../../../docs/space.example.json';
import catalog from '../../../docs/worlds.example.json';

afterEach(() => vi.unstubAllGlobals());

it('河谷默认和仅命名的空扩展都不改模块解析，宿主动作包参数由宿主控制', () => {
  const valley = worldBuild({});
  const named = worldBuild({ MMO_WORLD: 'brook', MMO_WORLDS: JSON.stringify(catalog) });
  expect(valley.resolve).toBeUndefined();
  expect(named.resolve).toBeUndefined();
  expect(valley.define['import.meta.env.WORLD_ENTRY']).toBe('null');
  expect(JSON.parse(named.define['import.meta.env.WORLD_ENTRY'])).toMatchObject({ seed: 20261127 });
  expect(valley.define).not.toHaveProperty('import.meta.env.HAS_COMBAT_PACK');
});

it('未知世界、空目录和无对应几何的模块都要拒绝', () => {
  expect(() => worldBuild({ MMO_WORLD: 'bad', MMO_WORLDS: JSON.stringify(catalog) })).toThrow();
  expect(() => worldBuild({ MMO_WORLD: 'brook', MMO_WORLDS: '[]' })).toThrow();
  expect(() => worldBuild({ MMO_CLIENT_MODULE: 'unknown' })).toThrow();
});

it('小空间不创建河谷生成线程，中断后同种子可以重新装入，不能复用旧空间', async () => {
  const worker = vi.fn();
  vi.stubGlobal('Worker', worker);
  vi.stubGlobal('OffscreenCanvas', class {});
  const space = parseSpace(JSON.stringify(sample));
  const c = new AbortController();
  const pending = prepareMap(42, c.signal, space);
  c.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  const first = await prepareMap(42, undefined, space);
  const second = await prepareMap(42, undefined, { ...space, places: space.places.slice().reverse() });
  expect(second.map.space?.places).toEqual(first.map.space?.places.slice().reverse());
  expect(first.map.terrain).toHaveLength(0);
  expect(worker).not.toHaveBeenCalled();
});

it('慢帧的时间不能跨角色、换向或复活沿用', () => {
  const a = new RegionMovementClock(), b = new RegionMovementClock();
  const from = { x: 0, z: 0 }, to = { x: 1, z: 0 };
  const end = 3 * TICK_MS;
  a.start(0, end, false);
  expect(b.start(end, end + 10, false)).toBe(end);
  expect(a.start(end, end + 10, false)).toBeLessThan(end);
  a.redirect(from, to, from, end, end + 10, false, 0);
  expect(a.start(end, end + 10, false)).toBe(end);
  a.start(0, end, false);
  a.reset();
  expect(a.start(end, end + 10, false)).toBe(end);
});
