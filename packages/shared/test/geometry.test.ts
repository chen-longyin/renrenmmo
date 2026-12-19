import { expect, test } from 'vitest';
import {
  INDEX_ROUTE_LIMIT, bindGeometry, blockVillages, canStand, clearSegment, SpaceNavigation, spaceVillages,
  validateSpace, type Geometry, type Space,
} from '../src/world-extension/space';

function fixture() {
  const bounds = { x: 0, z: 0, w: 250, d: 250 };
  const s: Space = { bounds, display: bounds, scenery: bounds, geometry: '1'.repeat(64),
    blocks: [], places: [{ x: 110, z: 120, id: 'a', label: 'A', spawn: true }],
    slope: { start: 0, end: 250, rise: 0 } };
  const g: Geometry = { digest: s.geometry!, stand: (x) => x !== 2,
    visible: (x, _z, tx) => (x - 2) * (tx - 2) > 0,
    route: (a, b) => [a, b], villages: [{ x: 110, z: 120, name: 'A', faction: 'stonewatch' }] };
  return { s: validateSpace(s), g };
}

test('a worker must bind its own matching index before choosing a route', () => {
  const { s, g } = fixture();
  expect(canStand(s, 10, 10)).toBe(false);
  expect(() => bindGeometry(s, { ...g, digest: '0'.repeat(64) })).toThrow();
  expect(() => bindGeometry(s, { ...g, stand: () => false })).toThrow();
  bindGeometry(s, g);
  expect(() => bindGeometry(s, g)).toThrow();
  const clone: Space = JSON.parse(JSON.stringify(s));
  expect(clearSegment(clone, 5, 10, 20, 10)).toBe(false);
  bindGeometry(clone, g);
  expect(canStand(clone, 2, 3)).toBe(false);
  expect(clearSegment(clone, 5, 10, 20, 10)).toBe(true);
  expect(clearSegment(clone, 5, 10, 260, 10)).toBe(false);
});

test('a provider cannot bypass obstruction checks by returning endpoints only', () => {
  const { s, g } = fixture();
  bindGeometry(s, g);
  const finder = new SpaceNavigation(s);
  expect(finder.find({ x: 1, z: 8 }, { x: 4, z: 8 }, 128)).toBeNull();
});

test('long index routes are bounded and revalidated', () => {
  const { s, g } = fixture();
  let count = 544;
  bindGeometry(s, { ...g, visible: (x, _z, tx) => Math.abs(tx - x) < 1,
    route: (a, b) => [a, ...Array.from({ length: count - 2 }, (_, i) => ({
      x: a.x + (i + 1) * (b.x - a.x) / (count - 1), z: a.z,
    })), b] });
  const finder = new SpaceNavigation(s);
  const path = () => finder.find({ x: 5, z: 80 }, { x: 230, z: 80 }, 128);
  expect(path()).toHaveLength(count);
  count = INDEX_ROUTE_LIMIT + 1;
  expect(path()).toBeNull();
});

test('only monsters are excluded from villages, including direct shortcuts', () => {
  const { s, g } = fixture();
  bindGeometry(s, g);
  const monsters = blockVillages(s, spaceVillages(s));
  expect(clearSegment(monsters, 20, 120, 160, 120)).toBe(false);
  expect(canStand(monsters, 110, 120)).toBe(false);
  expect(canStand(s, 110, 120)).toBe(true);
  expect(clearSegment(s, 20, 120, 160, 120)).toBe(true);
  expect(clearSegment(monsters, 20, 50, 160, 50)).toBe(true);
});

test('directional and monster searches pass their budgets through the sanctuary wrapper', () => {
  const { s, g } = fixture();
  const limits: (number | undefined)[] = [];
  bindGeometry(s, { ...g, route(_a, _b, limit) { limits.push(limit); return null; } });
  const player = new SpaceNavigation(s);
  const monster = new SpaceNavigation(blockVillages(s, spaceVillages(s)));
  const a = { x: 1, z: 8 }, b = { x: 4, z: 8 };
  expect(player.find(a, b, 0)).toBeNull();
  expect(player.find(a, b, 256)).toBeNull();
  expect(monster.find(a, b, 500)).toBeNull();
  expect(monster.find(a, b, 1500)).toBeNull();
  expect(player.find(a, b, 4000)).toBeNull();
  expect(limits).toEqual([256, 500, 1500, undefined]);
});
