import { describe, expect, it } from 'vitest';
import {
  bridgeById, bridgeCenter, LAKES, MOUNTAINS, PASS_OFFSETS, patrolSites, PONDS,
  expeditionSites, FACTIONS, generateMap, guideLampPosition, inStarterRegion, isWalkable, LEGACY_MAP_SIZE,
  MAP_SIZE, VALLEY_V12_SIZE, merchantPosition, Pathfinder, riverBank, SHOP_RANGE, SPAWN_CLEAR_RADIUS, Terrain, villageAt, villagePositions,
} from '../src/index';
import type { GameMap } from '../src/index';

function reachable({ size, blocked }: GameMap, start: number, canVisit = (i: number) => blocked[i] === 0) {
  const visited = new Uint8Array(size * size);
  const queue = new Uint32Array(size * size);
  let count = 0;
  const visit = (i: number) => {
    if (visited[i] || !canVisit(i)) return;
    visited[i] = 1;
    queue[count++] = i;
  };
  visit(start);
  for (let index = 0; index < count; index++) {
    const i = queue[index];
    const x = i % size;
    if (x > 0) visit(i - 1);
    if (x < size - 1) visit(i + 1);
    if (i >= size) visit(i - size);
    if (i < size * (size - 1)) visit(i + size);
  }
  return { size: count, has: (i: number) => visited[i] === 1 };
}

describe('探索地图', () => {
  it.each([20261127, 99, 12345, 777, 11057, ...Array.from({ length: 16 }, (_, i) => i)])('种子 %i 的空地都能从村庄到达', (seed) => {
    const map = generateMap(seed);
    const c = map.size / 2;
    const land = map.blocked.reduce((total, value) => total + (value === 0 ? 1 : 0), 0);
    const walkable = reachable(map, c * map.size + villagePositions(map.size)[0].x);
    expect(walkable.size).toBe(land);
    const { discoveries, elevation, biomes } = map.expansion!;
    expect(discoveries).toHaveLength(24);
    expect(new Set(discoveries.map(p => p.name)).size).toBe(24);
    expect(new Set(biomes).size).toBe(8);
    for (const site of discoveries) expect(walkable.has(site.z * map.size + site.x), site.name).toBe(true);
    for (const [x, z] of [...PONDS, ...LAKES.map(l => [l.x, l.z])]) {
      expect(map.terrain[z * map.size + x]).toBe(Terrain.Water);
    }
    const finder = new Pathfinder(map);
    for (const m of MOUNTAINS) {
      expect(elevation[m.z * (map.size + 1) + m.x]).toBeGreaterThanOrEqual(8 * 8);
      expect(isWalkable(map, m.x, m.z)).toBe(false);
      for (const dx of PASS_OFFSETS) {
        expect(finder.lineOfSight(m.x + dx, m.z - 40, m.x + dx, m.z + 40), m.name).toBe(true);
      }
    }
  });

  it('中桥十五格宽，北三桥四座桥面和其他五座桥连通河岸和铁心洲，桥外的水面不可走', () => {
    const map = generateMap(20261127);
    const c = map.size / 2;
    const pathfinder = new Pathfinder(map);
    expect(map.bridges).toHaveLength(10);
    expect(map.bridges.map(b => b.z + Math.floor(b.d / 2))).toEqual([79, 79, 45, 45, 170, 271, 362, 453, 554, 645]);
    expect([...new Set(map.bridges.map(b => b.name))]).toEqual(['北三桥', '北二桥', '北一桥', '中桥', '南一桥', '南二桥', '南三桥']);
    for (const { x, z, w, d, id, span } of map.bridges) {
      expect(d).toBe(id === 'middle' ? 15 : span?.endsWith('Main') ? 9 : 5);
      for (let row = z; row < z + d; row++) {
        expect(pathfinder.lineOfSight(x + 0.5, row + 0.5, x + w - 0.5, row + 0.5)).toBe(true);
        for (let col = x; col < x + w; col++) expect(map.terrain[row * map.size + col]).toBe(Terrain.Bridge);
      }
    }
    const badWater = map.terrain.findIndex((surface, i) => surface === Terrain.Water && map.blocked[i] === 0);
    expect(badWater).toBe(-1);
    const westBank = reachable(map, c * map.size + villagePositions(map.size)[0].x, (i) => map.blocked[i] === 0 && map.terrain[i] !== Terrain.Bridge);
    expect(westBank.has(c * map.size + villagePositions(map.size)[0].x)).toBe(true);
    expect(westBank.has(c * map.size + villagePositions(map.size)[1].x)).toBe(false);
  });

  it('中桥两侧各 25 米的桥头道路从十五格渐缩到七格，南三桥东西两岸都有集结空间', () => {
    const map = generateMap(20261127);
    const middle = bridgeById(map, 'middle')!, dragon = bridgeById(map, 'south3')!;
    for (const east of [false, true]) {
      const widths: number[] = [];
      for (let i = 0; i < 25; i++) {
        const col = east ? middle.x + middle.w + i : middle.x - i - 1;
        let width = 0;
        for (let z = middle.z; z < middle.z + middle.d; z++) {
          if (map.terrain[z * map.size + col] === Terrain.Road && isWalkable(map, col, z)) width++;
        }
        widths.push(width);
      }
      expect(widths[0]).toBe(15);
      expect(widths[24]).toBe(7);
      expect(widths).toEqual([...widths].sort((a, b) => b - a));
      for (let x = 0; x < 25; x++) for (let z = dragon.z; z < dragon.z + dragon.d; z++) {
        expect(isWalkable(map, east ? dragon.x + dragon.w + x : dragon.x - 1 - x, z)).toBe(true);
      }
    }
  });

  it('标准世界面积减半，村庄、哨站建筑、交互对象、北三桥以外的桥面和原有景点完整保留', () => {
    const map = generateMap(20261127), old = generateMap(map.seed, VALLEY_V12_SIZE);
    expect(map.size).toBe(724);
    expect(map.size ** 2 / old.size ** 2).toBeCloseTo(.5, 3);
    const features = (m: GameMap) => ({
      landmarks: m.landmarks.map(l => l.name),
      bridges: m.bridges.filter(b => b.id !== 'north3').map(({ id, w, d, style }) => ({ id, w, d, style })),
      objects: m.sites!.objects.filter(o => !o.mine && o.kind!=='timber' && o.kind!=='hearth').map(o => [o.id, o.model, o.chest]),
      story: m.sites!.story!.map(o => o.id),
      props: m.sites!.props.filter(p => riverBank(m, p.x, p.z) !== 'island').map(o => [o.model, o.height]),
      discoveries: m.expansion!.discoveries.map(d => d.name),
      buildings: m.obstacles.filter(o => o.kind !== 'tree' && o.kind !== 'rock').map(o => {
        const anchor = m.landmarks.filter(l => l.kind !== 'forest' && l.kind !== 'meadow')
          .sort((a, b) => Math.hypot(a.x - o.x, a.z - o.z) - Math.hypot(b.x - o.x, b.z - o.z))[0];
        return { ...o, x: o.x - anchor.x, z: o.z - anchor.z, anchor: anchor.name };
      }),
    });
    expect(features(map)).toEqual(features(old));
  });

  it('主路连接村庄、林地、遗迹和草甸，也通往每座桥', () => {
    const map = generateMap(20261127);
    const c = map.size / 2;
    expect(map.size).toBe(MAP_SIZE);
    expect(map.landmarks.map((site) => site.kind)).toEqual([
      'village', 'village', 'forest', 'meadow', 'ruins', 'outpost', 'outpost', 'outpost',
    ]);
    const roads = reachable(map, c * map.size + c, (i) =>
      map.blocked[i] === 0 && (map.terrain[i] === Terrain.Road || map.terrain[i] === Terrain.Bridge));
    for (const site of map.landmarks) expect(roads.has(site.z * map.size + site.x), site.name).toBe(true);
    for (const bridge of map.bridges) expect(roads.has(bridge.row! * map.size + bridge.x)).toBe(true);
    for (const kind of ['tree', 'rock', 'house', 'stall', 'fence', 'wall']) {
      expect(map.obstacles.some((o) => o.kind === kind), kind).toBe(true);
    }
  });

  it('两块新手区分居两岸，重排桥梁不会改变巡逻、运输或巨龙地点', () => {
    const map = generateMap(20261127);
    expect(generateMap(map.seed, LEGACY_MAP_SIZE).bridges).toHaveLength(3);
    expect(map.expansion!.starters).toEqual([
      { x: 158, z: 271, w: 182, d: 182, faction: 'stonewatch' },
      { x: 384, z: 271, w: 182, d: 182, faction: 'tidebound' },
    ]);
    for (const [i, v] of villagePositions(map.size).entries()) {
      expect(inStarterRegion(map, v.x, v.z)).toBe(true);
      expect(riverBank(map, v.x, v.z)).toBe(i ? 'east' : 'west');
      expect(Math.abs(v.x - map.expansion!.riverCenters[v.z])).toBe(113);
    }
    expect(inStarterRegion(map, map.size / 2, map.size / 2)).toBe(false);
    const shuffled = { ...map, bridges: [...map.bridges].reverse() };
    expect(patrolSites(shuffled)).toEqual(patrolSites(map));
    expect(map.expansion!.relic).toEqual(bridgeCenter(bridgeById(shuffled, 'north2')!));
    expect(map.expansion!.dragon).toEqual(bridgeCenter(bridgeById(shuffled, 'south3')!));
  });

  it('出生区域和商人的交易范围留空', () => {
    const map = generateMap(20261127);
    for (const { x: cx, z: cz, faction } of villagePositions(map.size)) {
      const merchant = merchantPosition(map.size, faction);
      for (let z = cz - SPAWN_CLEAR_RADIUS; z <= cz + SPAWN_CLEAR_RADIUS; z++) {
        for (let x = cx - SPAWN_CLEAR_RADIUS; x <= cx + SPAWN_CLEAR_RADIUS; x++) {
          if (Math.hypot(x + 0.5 - cx, z + 0.5 - cz) <= SPAWN_CLEAR_RADIUS ||
            Math.hypot(x + 0.5 - merchant.x, z + 0.5 - merchant.z) <= SHOP_RANGE) {
            expect(isWalkable(map, x + 0.5, z + 0.5)).toBe(true);
          }
        }
      }
    }
  });

  it.each([1, 99, 12345, 20261127])('种子 %i 的寻火点在两村之外，且都能步行到达', (seed) => {
    const map = generateMap(seed);
    const villages = villagePositions(map.size);
    for (const faction of FACTIONS) {
      const home = guideLampPosition(map.size, faction);
      expect(villageAt(villages, home.x, home.z)?.faction).toBe(faction);
      const land = reachable(map, Math.floor(home.z) * map.size + Math.floor(home.x));
      const spots = expeditionSites(map, faction);
      expect(spots).toHaveLength(4);
      for (const { x, z, name } of spots) {
        expect(villageAt(villages, x, z), name).toBeUndefined();
        expect(land.has(Math.floor(z) * map.size + Math.floor(x)), name).toBe(true);
      }
    }
  });
});
