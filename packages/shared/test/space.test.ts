import example from '../../../docs/space.example.json';
import { expect, it } from 'vitest';
import { bridgeDecks, canStand, clearSegment, heightAt, isValidMoveTarget, isWalkable,
  mulberry32, nearestStand, parseSpace, Pathfinder, pickGround, spatialMap, spawnPoint, validateSpace } from '../src';

const s = parseSpace(JSON.stringify(example));
const map = spatialMap(20261127, s);

it('不按长边平方分配栅格，出生、外圈、两厘米边界和缺口独立校验', () => {
  expect(map.blocked.byteLength).toBe(0);
  expect(spawnPoint(s, 1)).not.toEqual(spawnPoint(s, 2));
  expect(bridgeDecks(s)).toEqual([{ x: 14077, z: -66, w: 6, d: 4 }]);
  for (const [x, z] of [[-1024, 0], [16384, 0], [16384.02, 0], [16383.98, 0], [-1024.02, 0],
    [14080, -66], [14094, -63], [NaN, 0], [0, Infinity]]) expect(isWalkable(map, x, z)).toBe(false);
  for (const x of [-1023.68, -1023.66, 16383.68, 16383.66]) expect(isWalkable(map, x, 0)).toBe(true);
  expect(nearestStand(s, { x: 14080, z: -88 })).not.toBeNull();
  expect(nearestStand(s, { x: -500, z: -40 })).toBeNull();
  expect(nearestStand(s, { x: 16384, z: 0 })).toBeNull();
  expect(isValidMoveTarget(map, 14074, -64, 14150, -64)).toBe(false);
  for (const spec of [{ ...s, places: [] }, { ...s, blocks: Array(65).fill(s.blocks[0]) },
    { ...s, blocks: [{ x: -1, z: -2, w: 4, d: 0 }] }, { ...s, display: { ...s.display, w: 10 } },
    { ...s, places: [...s.places, s.places[0]] }]) expect(() => validateSpace(spec)).toThrow();
});

it('十万点独立距离参考，合法位置编解码后仍合法', () => {
  const r = mulberry32(20261127);
  let blocked = 0;
  for (let i = 0; i < 100000; i++) {
    const [x, z] = i % 2 ? [14040 + r() * 80, -115 + r() * 110] : [-1100 + r() * 17600, -400 + r() * 800];
    const expected = Math.min(x + 1024, 16384 - x, z + 384, 384 - z) >= .32 && s.blocks.every(b =>
      Math.max(Math.abs(x - b.x - b.w / 2) - b.w / 2, Math.abs(z - b.z - b.d / 2) - b.d / 2) >= .32);
    if (!expected) blocked++;
    if (expected !== isWalkable(map, x, z) ||
        (expected && !isWalkable(map, Math.round(x * 50) / 50, Math.round(z * 50) / 50))) throw Error(String(i));
  }
  expect(blocked).toBeGreaterThan(1000);
});

it('一万条可达短路逐段抽查，跨水绕桥、死路退出和远端断边', () => {
  const finder = new Pathfinder(map), r = mulberry32(771);
  let routed = 0;
  for (let count = 0; count < 10000;) {
    const x = 14056 + r() * 51, z = -84 + r() * 40, a = 14056 + r() * 51, b = -84 + r() * 40;
    if (!canStand(s, x, z) || !canStand(s, a, b)) continue;
    const route = finder.findPath(x, z, a, b);
    if (!route) throw Error('Disconnected ' + [x, z, a, b]);
    if (route.length > 2) routed++;
    for (let j = 1; j < route.length; j++) {
      const start = route[j - 1], end = route[j];
      const n = Math.ceil(Math.hypot(start.x - end.x, start.z - end.z) * 4);
      for (let k = 0; k <= n; k++) {
        if (!canStand(s, start.x + (end.x - start.x) * k / n, start.z + (end.z - start.z) * k / n))
          throw Error('Clipped ' + JSON.stringify(route));
      }
    }
    count++;
  }
  expect(routed).toBeGreaterThan(3000);
  expect(finder.findPath(-900, -50, 15100, -30)?.length).toBeGreaterThan(2);
  expect(finder.findPath(-900, -50, 15600, -30)).toBeNull();
  expect(finder.findPath(14060, -51, 14052, -51)?.length).toBeGreaterThan(2);
  expect(clearSegment(s, 14076, -65.69, 14084, -65.69)).toBe(false);
  expect(clearSegment(s, 14076, -65.68, 14084, -65.68)).toBe(true);
  expect(clearSegment(s, 14086, -64, 14097, -64)).toBe(true);
  expect(clearSegment(s, 14086, -64.7, 14097, -64.7)).toBe(false);
}, 20000);

it('坡面拾取与渲染高度一致，拒绝反向及远景', () => {
  for (const x of [14000, 14100, 14112, 14124, 14150]) {
    const p = pickGround(s, { x: x - 10, y: heightAt(s, x) + 10, z: -10 }, { x: 1, y: -1, z: 1 });
    expect(p?.x).toBeCloseTo(x);
    expect(p?.z).toBeCloseTo(0);
  }
  expect(pickGround(s, { x: 17000, y: 20, z: 0 }, { x: 0, y: -1, z: 0 })).toBeNull();
  expect(pickGround(s, { x: 0, y: 20, z: 0 }, { x: 0, y: 1, z: 0 })).toBeNull();
});
