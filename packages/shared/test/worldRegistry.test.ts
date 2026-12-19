import { expect, it } from 'vitest';
import { selectWorld, worldApi, WorldLifetime } from '../src/world-extension/worldRegistry';

const a = { id: 'a', instance: 'one', label: 'A', seed: 77, version: '1.0.0',
  sdk: { major: 1, minMinor: 0 }, required: ['valley'], optional: ['later'],
  revision: 'valley-16', digest: 'a'.repeat(64) };
const b = { ...a, id: 'b' };

it('无配置保留河谷种子和接口，已配置却缺少目标时不隐式切服', () => {
  const w = selectWorld(undefined, undefined, 42);
  expect(w.manifest.seed).toBe(42);
  expect(worldApi('/api', w.binding)).toBe('/api');
  for (const json of ['[]', '{}', 'x', '', ' '.repeat(65537)]) expect(() => selectWorld(json, 'a')).toThrow();
  expect(() => selectWorld('[]')).toThrow();
  expect(() => selectWorld(undefined, 'a')).toThrow();
});

it('同名同种子的两个世界不会混用绑定，未知可选能力不阻塞入场', () => {
  const json = JSON.stringify([a, b]);
  const first = selectWorld(json, 'a');
  const other = selectWorld(json, 'b');
  expect(first.binding).not.toBe(other.binding);
  expect(Object.isFrozen(first.manifest.required)).toBe(true);
  expect(worldApi('/api', first.binding)).toContain(first.binding);
  expect(() => selectWorld(json, 'c')).toThrow();
  expect(() => selectWorld(JSON.stringify([a, a]), 'a')).toThrow();
});

it.each([
  { id: '../file' }, { id: 'default' }, { instance: '' }, { sdk: { major: 2, minMinor: 0 } },
  { sdk: { major: 1, minMinor: 1 } }, { seed: -1 }, { version: 'latest' }, { revision: '../' },
  { digest: 'short' }, { required: ['other'] }, { optional: ['valley'] }, { optional: null },
  { url: 'file:///untrusted' }, { label: '' },
])('拒绝无效清单 %j', patch => {
  expect(() => selectWorld(JSON.stringify([{ ...a, ...patch }, b]), 'b')).toThrow();
});

it('退出后旧加载失效，失败重试和重复退出只清理一次', async () => {
  const life = new WorldLifetime();
  const closed: number[] = [];
  const first = life.enter(() => closed.push(1));
  const late = Promise.resolve().then(first);
  const second = life.enter(() => closed.push(2));
  expect(await late).toBe(false);
  expect(second()).toBe(true);
  life.leave();
  life.leave();
  expect(second()).toBe(false);
  expect(closed).toEqual([1, 2]);
});
