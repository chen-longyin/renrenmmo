import { canStand, type Space } from './world-extension/space';
import { islandBridges, islandRoads, paintValleyRiver, placeIronIsle } from './riverNetwork';
import { bridgeCenter, valleyLayout, VILLAGE_ROAD_OFFSET } from './worldLayout';
import type { Crossing, Discovery } from './worldLayout';
import { paintGeography, scatterNature } from './geography';
import { placeForestry } from './forestry';
import { placeMines, placeStorySites, placeWorldSites, placeDiscoveries } from './worldObjects';
import type { WorldSites } from './worldObjects';
import { LEGACY_MAP_SIZE, MAP_SIZE, VALLEY_V12_SIZE, SPAWN_CLEAR_RADIUS } from './constants';
import type { Point } from './pathfinding';
import { villagePositions } from './villages';
import houseCatalog from './houseCatalog.json';

export const Terrain = {
  Grass: 0,
  Forest: 1,
  Meadow: 2,
  Village: 3,
  Stone: 4,
  Bank: 5,
  Water: 6,
  Road: 7,
  Bridge: 8,
} as const;
export type Terrain = (typeof Terrain)[keyof typeof Terrain];

/** x、z 是最小角所在的格子，w、d 是占的格数。 */
export interface CellRect {
  x: number;
  z: number;
  w: number;
  d: number;
}

export type HouseStyle = 'plaster' | 'wood' | 'stone';
export type HouseSide = 'north' | 'east' | 'south' | 'west';
export interface HouseObstacle extends CellRect {
  kind: 'house';
  h: number;
  houseId: string;
  style: HouseStyle;
  door: HouseSide;
}

export interface SceneryObstacle extends CellRect {
  kind: 'tree' | 'rock' | 'wall' | 'fence' | 'stall';
  h: number;
}
export type Obstacle = HouseObstacle | SceneryObstacle;

interface HouseDesign {
  id: string;
  zone: 'stonewatch' | 'tidebound' | 'outpost_west' | 'outpost_east';
  dx: number; dz: number; w: number; d: number; h: number;
  style: HouseStyle; door: HouseSide;
}
const HOUSE_DESIGNS = houseCatalog as readonly HouseDesign[];

export function houseRoom(house: HouseObstacle): CellRect {
  return { x: house.x + 1, z: house.z + 1, w: house.w - 2, d: house.d - 2 };
}

/** 门洞占两个完整格子，人物和怪物的半径均能通过。 */
export function houseDoorCells(house: HouseObstacle): readonly Point[] {
  const alongX = house.x + Math.floor((house.w - 2) / 2);
  const alongZ = house.z + Math.floor((house.d - 2) / 2);
  switch (house.door) {
    case 'north': return [{ x: alongX, z: house.z }, { x: alongX + 1, z: house.z }];
    case 'south': return [{ x: alongX, z: house.z + house.d - 1 }, { x: alongX + 1, z: house.z + house.d - 1 }];
    case 'west': return [{ x: house.x, z: alongZ }, { x: house.x, z: alongZ + 1 }];
    case 'east': return [{ x: house.x + house.w - 1, z: alongZ }, { x: house.x + house.w - 1, z: alongZ + 1 }];
  }
}

export interface HouseFurniture extends CellRect { kind: 'bed' | 'table' | 'chair' }

/** 大型家具占格与显示都从这里取，余下的过道至少一格宽。 */
export function houseFurniture(house: HouseObstacle): readonly HouseFurniture[] {
  const rearZ = house.door === 'north' ? house.z + house.d - 2 : house.z + 1;
  const rearX = house.door === 'west' ? house.x + house.w - 2 : house.x + 1;
  if (house.door === 'north' || house.door === 'south') {
    const furniture: HouseFurniture[] = [
      { kind: 'bed', x: house.x + 1, z: house.z + 1, w: 1, d: 2 },
      { kind: 'table', x: house.x + house.w - 3, z: rearZ, w: 2, d: 1 },
    ];
    if (house.d > 4) furniture.push({ kind: 'chair', x: house.x + house.w - 2,
      z: house.door === 'north' ? rearZ - 1 : rearZ + 1, w: 1, d: 1 });
    return furniture;
  }
  return [
    { kind: 'bed', x: house.door === 'west' ? rearX - 1 : rearX, z: house.z + 1, w: 2, d: 1 },
    { kind: 'table', x: rearX, z: house.z + house.d - 3, w: 1, d: 2 },
    { kind: 'chair', x: house.door === 'west' ? rearX - 1 : rearX + 1,
      z: house.z + house.d - 2, w: 1, d: 1 },
  ];
}

function carveHouses(blocked: Uint8Array, size: number, obstacles: readonly Obstacle[]): void {
  for (const obstacle of obstacles) {
    if (obstacle.kind !== 'house') continue;
    paintRect(blocked, size, houseRoom(obstacle), 0);
    for (const cell of houseDoorCells(obstacle)) paintRect(blocked, size, { ...cell, w: 1, d: 1 }, 0);
    for (const furniture of houseFurniture(obstacle)) paintRect(blocked, size, furniture, 1);
  }
}

export type Bridge = CellRect & Partial<Crossing> & {
  /** 北三桥的四座独立桥面，共用原渡口编号。 */
  span?: 'westMain' | 'eastMain' | 'westSide' | 'eastSide';
};

export interface Landmark extends Point {
  kind: 'village' | 'forest' | 'ruins' | 'meadow' | 'outpost';
  name: string;
}

export interface GameMap {
  readonly snapshot?: 4;
  readonly space?: Space;
  readonly sites?: WorldSites;
  readonly seed: number;
  readonly size: number;
  /** size×size 的网格，1 表示不可行走。下标为 cz * size + cx。 */
  readonly blocked: Uint8Array;
  /** 同一套格子上记录地表，画面和小地图一起使用。 */
  readonly terrain: Uint8Array;
  readonly obstacles: readonly Obstacle[];
  readonly bridges: readonly Bridge[];
  readonly landmarks: readonly Landmark[];
  readonly expansion?: MapExpansion;
}

export interface MapExpansion {
  readonly starters: ReturnType<typeof valleyLayout>['starters'];
  readonly biomes: Uint8Array;
  /** 格点高度，每单位 1/8 米。仅山体所在的不可走格有高度。 */
  readonly elevation: Uint8Array;
  readonly discoveries: readonly Discovery[];
  readonly riverCenters: Uint16Array;
  readonly riverSpans?: Uint16Array;
  readonly relic: Point;
  readonly dragon: Point;
  readonly outposts: readonly Point[];
}

export function inStarterRegion(map: GameMap, x: number, z: number): boolean {
  return map.expansion?.starters.some(r => x >= r.x && x < r.x + r.w && z >= r.z && z < r.z + r.d) ?? false;
}

/** 桥上仍按河道中心分岸；安全区与 PvP 规则不由区域归属决定。 */
export function riverBank(map: GameMap, x: number, z: number): 'west' | 'east' | 'island' {
  const row = Math.max(0, Math.min(map.size - 1, Math.floor(z)));
  const spans = map.expansion?.riverSpans, i = 4 * row;
  if (spans && spans[i + 2]) {
    if (x < spans[i + 1]) return 'west';
    if (x >= spans[i + 2]) return 'east';
    if (map.terrain[row * map.size + Math.floor(x)] !== Terrain.Bridge) return 'island';
  }
  return x < (map.expansion?.riverCenters[row] ?? Math.round(map.size * .702)) ? 'west' : 'east';
}

/** 确定性的伪随机数生成器。同一个种子在前后端产生完全相同的序列。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function emptyMap(size: number = MAP_SIZE, seed = 0): GameMap {
  return {
    seed,
    size,
    blocked: new Uint8Array(size * size),
    terrain: new Uint8Array(size * size),
    obstacles: [],
    bridges: [],
    landmarks: [],
  };
}

/** 先确定河道、桥和地标之间的通路，再放置会挡路的景物。 */
export function generateMap(seed: number, size: number = MAP_SIZE): GameMap {
  return size === MAP_SIZE || size === VALLEY_V12_SIZE ? generateExpandedMap(seed, size) : generateLegacyMap(seed, size);
}

function generateLegacyMap(seed: number, size: number): GameMap {
  const { terrain, blocked } = emptyMap(size, seed);
  const rand = mulberry32(seed);
  const reserved = new Uint8Array(size * size);
  const obstacles: Obstacle[] = [];
  const center = size / 2;
  const c = Math.floor(center);
  const scale = size / LEGACY_MAP_SIZE;
  const landmarks: Landmark[] = [];
  const bridges: Bridge[] = [];

  function place(obstacle: Obstacle, setback = 0): void {
    const { x, z, w, d } = obstacle;
    if (x - setback < 1 || x + w + setback >= size || z - setback < 1 || z + d + setback >= size) return;
    for (let cz = z - setback; cz < z + d + setback; cz++) {
      for (let cx = x - setback; cx < x + w + setback; cx++) {
        const index = cz * size + cx;
        if (blocked[index] || reserved[index]) return;
      }
    }
    paintRect(blocked, size, obstacle, 1);
    obstacles.push(obstacle);
  }

  // 多留半格余量，安全区边缘的模型也不会压到圆圈里。
  paintEllipse(reserved, size, center, center, SPAWN_CLEAR_RADIUS + 0.5, SPAWN_CLEAR_RADIUS + 0.5, 1);

  if (size >= 128) {
    const [westVillage, eastVillage] = villagePositions(size);
    const village: Landmark = { ...westVillage, kind: 'village' };
    const forest: Landmark = { kind: 'forest', name: '松影林', x: Math.round(size * 0.25), z: Math.round(size * 0.26) };
    const ruins: Landmark = { kind: 'ruins', name: '东岸遗迹', x: Math.round(size * 0.84), z: c };
    const meadow: Landmark = { kind: 'meadow', name: '南风草甸', x: Math.round(size * 0.37), z: Math.round(size * 0.76) };
    landmarks.push(village, forest, ruins, meadow);
    if (eastVillage) {
      landmarks.push({ ...eastVillage, kind: 'village' }, { kind: 'outpost', name: '西岸旧哨站', x: c + 18, z: c });
      paintEllipse(reserved, size, eastVillage.x, eastVillage.z, SPAWN_CLEAR_RADIUS + 0.5, SPAWN_CLEAR_RADIUS + 0.5, 1);
    }

    paintEllipse(terrain, size, forest.x, forest.z, 47 * scale, 37 * scale, Terrain.Forest);
    paintEllipse(terrain, size, forest.x + 28 * scale, forest.z - 18 * scale, 33 * scale, 22 * scale, Terrain.Forest);
    paintEllipse(terrain, size, forest.x - 17 * scale, forest.z + 18 * scale, 28 * scale, 32 * scale, Terrain.Forest);
    paintEllipse(terrain, size, meadow.x, meadow.z, 44 * scale, 33 * scale, Terrain.Meadow);
    paintEllipse(terrain, size, meadow.x + 24 * scale, meadow.z + 14 * scale, 29 * scale, 22 * scale, Terrain.Meadow);
    paintEllipse(terrain, size, ruins.x, ruins.z, 17 * scale, 14 * scale, Terrain.Stone);
    paintEllipse(terrain, size, c, c, Math.max(16, 22 * scale), Math.max(15, 19 * scale), Terrain.Village);
    if (eastVillage) paintEllipse(terrain, size, eastVillage.x, eastVillage.z, 16, 19, Terrain.Village);
    paintEllipse(reserved, size, forest.x, forest.z, 4, 4, 1);
    paintEllipse(reserved, size, meadow.x, meadow.z, 7 * scale, 5 * scale, 1);
    paintEllipse(reserved, size, ruins.x, ruins.z, 4 * scale, 4 * scale, 1);

    bridges.push(...paintRiver(terrain, blocked, reserved, size, rand));
    const west = Math.round(size * 0.607);
    const east = Math.round(size * 0.785);
    const north = bridges[0].z + 2.5;
    const middle = bridges[1].z + 2.5;
    const south = bridges[2].z + 2.5;
    const road = (width: number, ...points: Point[]) => paintRoad(terrain, reserved, size, width, points);
    road(2.35, { x: c, z: middle }, { x: ruins.x + 4 * scale, z: middle });
    if (eastVillage) {
      road(2.35, { x: ruins.x + 4 * scale, z: middle }, eastVillage);
      road(1.45, { x: east, z: north }, { x: eastVillage.x, z: (north + middle) / 2 }, eastVillage);
      road(1.45, { x: east, z: south }, { x: eastVillage.x, z: (middle + south) / 2 }, eastVillage);
    }
    road(1.55, village, { x: c - 22 * scale, z: c - 6 * scale }, { x: forest.x + 22 * scale, z: forest.z + 13 * scale }, forest);
    road(1.65, village, { x: c - 7 * scale, z: c + 24 * scale }, { x: meadow.x + 10 * scale, z: meadow.z - 9 * scale }, meadow);
    road(1.45, forest, { x: forest.x + 28 * scale, z: north - 6 * scale }, { x: west, z: north });
    road(1.45, meadow, { x: meadow.x + 29 * scale, z: south + 6 * scale }, { x: west, z: south });
    road(1.45, { x: west, z: north }, { x: west + 4 * scale, z: (north + middle) / 2 }, { x: west, z: middle },
      { x: west - 5 * scale, z: (middle + south) / 2 }, { x: west, z: south });
    road(1.45, { x: east, z: north }, { x: east + 4 * scale, z: (north + middle) / 2 }, { x: east, z: middle },
      { x: east + 5 * scale, z: (middle + south) / 2 }, { x: east, z: south });
    for (const z of [north, south]) road(1.7, { x: west, z }, { x: east, z });

    // 房屋入口朝向聚落空地；西北角旧位置与出生空地相交，向北挪一格补齐第四栋。
    for (const design of HOUSE_DESIGNS) {
      if (design.zone === 'stonewatch') place({ kind: 'house', houseId: design.id,
        style: design.style, door: design.door, x: c + design.dx, z: c + design.dz,
        w: design.w, d: design.d, h: design.h });
      if (eastVillage && design.zone === 'tidebound') place({ kind: 'house', houseId: design.id,
        style: design.style, door: design.door, x: eastVillage.x + design.dx, z: c + design.dz,
        w: design.w, d: design.d, h: design.h });
    }
    place({ kind: 'stall', x: c + 10, z: c - 14, w: 4, d: 3, h: 2.3 });
    place({ kind: 'stall', x: c + 15, z: c - 9, w: 3, d: 3, h: 2.1 });
    place({ kind: 'fence', x: c - 18, z: c + 10, w: 1, d: 6, h: 0.95 });
    place({ kind: 'fence', x: c + 10, z: c + 18, w: 7, d: 1, h: 0.95 });
    place({ kind: 'fence', x: c - 15, z: c - 15, w: 1, d: 5, h: 0.95 });
    if (eastVillage) {
      const x = eastVillage.x;
      place({ kind: 'stall', x: x - 16, z: c + 10, w: 4, d: 3, h: 2.3 });
      place({ kind: 'stall', x: x + 7, z: c + 16, w: 3, d: 3, h: 2.1 });
      place({ kind: 'fence', x: x + 7, z: c + 14, w: 6, d: 1, h: 0.95 });
      place({ kind: 'wall', x: c + 15, z: c - 5, w: 7, d: 2, h: 2.5 });
      place({ kind: 'wall', x: c + 15, z: c + 4, w: 7, d: 2, h: 2.1 });
    }
    if (size >= 200) placeRuins(ruins, place);
    else {
      place({ kind: 'wall', x: ruins.x - 3, z: ruins.z - 5, w: 6, d: 1, h: 2.6 });
      place({ kind: 'wall', x: ruins.x - 3, z: ruins.z + 5, w: 6, d: 1, h: 2.1 });
    }
  }

  const sites = placeWorldSites({ seed, size, terrain, blocked, obstacles, bridges, landmarks }, reserved);

  for (let i = 0; i < Math.floor(size * size / 80); i++) {
    const x = 1 + Math.floor(rand() * (size - 2));
    const z = 1 + Math.floor(rand() * (size - 2));
    const surface = terrain[z * size + x];
    if (surface === Terrain.Village || surface === Terrain.Stone || surface === Terrain.Bank) continue;
    if (size >= 128 && Math.hypot(x - center, z - center) < 23) continue;
    if (surface === Terrain.Meadow && rand() > 0.16) continue;
    if (surface === Terrain.Grass && rand() > 0.63) continue;
    const tree = surface === Terrain.Forest || (size >= 128 && rand() < 0.47);
    const w = tree ? 1 : 1 + Math.floor(rand() * 3);
    const d = tree ? 1 : 1 + Math.floor(rand() * 2);
    place({ kind: tree ? 'tree' : 'rock', x, z, w, d, h: tree ? 3.8 + rand() * 2.9 : 0.8 + rand() * 2.3 }, 1);
  }

  const forest = landmarks.find((site) => site.kind === 'forest');
  if (forest) {
    // 林区按小片取样，留出林间空隙和主路的视野。
    for (let i = 0; i < size * 2; i++) {
      const x = Math.floor(forest.x + (rand() - 0.5) * 100 * scale);
      const z = Math.floor(forest.z + (rand() - 0.5) * 80 * scale);
      if (x < 0 || x >= size || z < 0 || z >= size || terrain[z * size + x] !== Terrain.Forest) continue;
      place({ kind: 'tree', x, z, w: 1, d: 1, h: 4.1 + rand() * 3.05 }, 1);
    }
  }

  keepLandConnected(blocked, size, c * size + c, obstacles);
  carveHouses(blocked, size, obstacles);
  // 最后叠加无阻挡调查点，不占用原有布局的随机数或改变宝箱与怪物候选地形。
  sites.story = placeStorySites({ seed, size, terrain, blocked, obstacles, bridges, landmarks, sites });
  return { seed, size, terrain, blocked, obstacles, bridges, landmarks, sites };
}

/** 迁移 027 的目标和 035 的来源必须是同一张原始 724 格地图。 */
export function generateValley14(seed: number): GameMap {
  return generateExpandedMap(seed, MAP_SIZE, false);
}

/** 标准世界以两村和七个渡口为锚点，小地图仍走原有生成器。 */
function generateExpandedMap(seed: number, size: number, island = size === MAP_SIZE): GameMap {
  const { center: mid, scale, axis, length, point, crossings, mountains, passes, starters } = valleyLayout(size);
  const ground = emptyMap(size, seed);
  const { terrain, blocked } = ground;
  const reserved = new Uint8Array(size * size);
  const riverCenters = new Uint16Array(size);
  const obstacles: Obstacle[] = [];
  const villages = villagePositions(size);
  const outposts = [point(320, 820), point(800, 820)];
  const forest = point(272, 440), meadow = point(284, 596);
  // 中桥集结区、沿河路和两侧遗址整体保留，缩短外围道路，避免道路切掉遗迹墙体。
  const oldPost = { x: mid - 64, z: mid - 24 }, ruins = { x: mid + 64, z: mid - 24 };
  const landmarks: Landmark[] = [
    ...villages.map(v => ({ ...v, kind: 'village' as const })),
    { ...forest, kind: 'forest', name: '松影林' }, { ...meadow, kind: 'meadow', name: '南风草甸' },
    { ...ruins, kind: 'ruins', name: '东岸遗迹' }, { ...oldPost, kind: 'outpost', name: '西岸旧哨站' },
    { ...outposts[0], kind: 'outpost', name: '西境哨站' }, { ...outposts[1], kind: 'outpost', name: '东境哨站' },
  ];

  const riverSpans = island ? paintValleyRiver(ground, reserved, riverCenters, crossings) : undefined;
  const phase = mulberry32(seed ^ 0x45789)() * Math.PI * 2;
  if (!island) for (let z = 0; z < size; z++) {
    const nearest = Math.min(...crossings.map(b => Math.abs(z - b.row)));
    const bend = Math.min(1, Math.max(0, nearest - 18) / 36);
    const row = z / scale;
    const center = mid + Math.round(bend * scale * (17 * Math.sin(row / 61 + phase) + 7 * Math.sin(row / 23)));
    riverCenters[z] = center;
    const half = Math.max(4 + Math.round(Math.sin(row / 37 + phase)), 9 - Math.floor(Math.abs(z - mid) / 6));
    for (let x = center - half - 2; x <= center + half + 2; x++) {
      const i = z * size + x, water = Math.abs(x - center) <= half;
      terrain[i] = water ? Terrain.Water : Terrain.Bank;
      if (water) blocked[i] = 1;
      reserved[i] = 1;
    }
  }
  const bridges: Bridge[] = crossings.flatMap((b): Bridge[] => {
    if (riverSpans && b.id === 'north3') {
      const spans = islandBridges(b, riverSpans);
      for (const span of spans) {
        paintRect(terrain, size, span, Terrain.Bridge);
        paintRect(blocked, size, span, 0);
        const at = bridgeCenter(span);
        paintEllipse(reserved, size, at.x, at.z, 22, 12, 1);
      }
      return spans;
    }
    const middle = b.id === 'middle', half = middle ? 13 : 8;
    const bridge = { ...b, x: mid - half, z: b.row - (middle ? 7 : 2), w: half * 2, d: middle ? 15 : 5 };
    paintRect(terrain, size, bridge, Terrain.Bridge);
    paintRect(blocked, size, bridge, 0);
    paintRect(reserved, size, bridge, 1);
    // 主桥集结区、巨龙预警及物资守卫活动面不能被树石占用。
    paintEllipse(reserved, size, mid, b.row, middle ? 43 : 32, middle ? 23 : 19, 1);
    return [bridge];
  });
  const centerOf = (id: Crossing['id']) => bridgeCenter(bridges.find(b => b.id === id)!);
  const road = (radius: number, ...points: Point[]) => paintRoad(terrain, reserved, size, radius, points);
  for (const v of villages) {
    paintEllipse(terrain, size, v.x, v.z, 23, 22, Terrain.Village);
    paintEllipse(reserved, size, v.x, v.z, 24, 23, 1);
  }
  paintEllipse(terrain, size, ruins.x, ruins.z, 17, 15, Terrain.Stone);
  for (const p of [oldPost, ruins, ...outposts]) paintEllipse(reserved, size, p.x, p.z, 22, 22, 1);
  road(3.49, ...villages.map(v => ({ x: v.x, z: mid + .5 })));
  for (const sign of [-1, 1]) {
    const village = villages[sign < 0 ? 0 : 1];
    const bank = mid + sign * 44, northSouth = village.x - sign * VILLAGE_ROAD_OFFSET;
    const at = (z: number, x = northSouth) => ({ x, z: axis(z) + .5 });
    const outer = (z: number, offset: number) => at(z, mid + sign * length(offset));
    road(2.4, at(72), at(912), at(964, northSouth + sign * length(35)));
    if (island) islandRoads(sign, road);
    road(1.65, at(island ? 240 : 112, bank), at(912, bank));
    for (const b of bridges) {
      if (b.span) continue;
      if (b.id !== 'middle') {
        const z = b.row! + .5;
        road(2.49, { x: mid, z }, { x: northSouth + sign * length(30), z });
        continue;
      }
      for (let d = 0; d < 25; d++) {
        const width = 7 - Math.floor(d / 6);
        const x = mid + sign * (13 + d);
        if (terrain[mid * size + x] === Terrain.Bridge) continue;
        const apron = { x, z: mid - width, w: 1, d: 2 * width + 1 };
        paintRect(terrain, size, apron, Terrain.Road);
        paintRect(reserved, size, apron, 1);
      }
    }
    const site = sign < 0 ? oldPost : ruins;
    road(1.45, { x: site.x, z: mid + .5 }, site, { x: bank, z: site.z + .5 });
    // 村口直到最后一栋房子以外保持直行。
    road(1.45, at(512, village.x), at(512, village.x + sign * 29),
      outer(471, 212), outer(440, 240), outer(384, 197), at(384));
    road(1.45, at(512, village.x + sign * 28), outer(560, 204), outer(596, 228), outer(640, 190), at(640));
    const fort = outposts[sign < 0 ? 0 : 1];
    road(2.39, at(640), outer(718, 196), at(784, fort.x), fort, at(855, fort.x), at(912));
    road(1.45, at(820), fort, outer(820, 400), outer(904, 420));
    road(1.45, at(240), outer(240, 232), outer(225, 348), outer(176, 411));
    road(1.45, at(112), outer(75, 232), outer(75, 420));
  }
  // 每组山脉两处贯通山口，山脚小径连接南北两端。
  for (const m of mountains) {
    const north = m.z < mid;
    const start = axis(north ? 75 : 820), end = axis(north ? 225 : 1012);
    for (const offset of passes) {
      const x = m.x + offset;
      road(1.45, { x, z: start }, { x, z: end });
    }
    road(1.45, ...passes.map(offset => ({ x: m.x + offset, z: end })));
  }
  const { biomes, elevation } = paintGeography(ground, reserved, riverCenters);
  const place = (o: Obstacle) => {
    paintRect(blocked, size, o, 1);
    obstacles.push(o);
  };
  const centers = { stonewatch: villages[0], tidebound: villages[1], outpost_west: outposts[0], outpost_east: outposts[1] };
  for (const { zone, dx, dz, id, ...design } of HOUSE_DESIGNS) {
    const v = centers[zone];
    place({ kind: 'house', houseId: id, ...design, x: v.x + dx, z: v.z + dz });
  }
  const [west, east] = villages;
  for (const [v, dx, dz, w, d] of [[west, 10, -14, 4, 3], [west, 15, -9, 3, 3],
    [east, -16, 10, 4, 3], [east, 7, 16, 3, 3]] as const)
    place({ kind: 'stall', x: v.x + dx, z: v.z + dz, w, d, h: 2.3 });
  for (const v of villages) {
    const side = v === west ? 1 : -1;
    for (const dz of [-16, 15]) place({ kind: 'fence', x: v.x + side * 20, z: v.z + dz, w: 1, d: 5, h: .95 });
  }
  for (const dz of [-5, 4]) place({ kind: 'wall', x: oldPost.x - 4, z: oldPost.z + dz, w: 8, d: 2, h: 2.4 });
  placeRuins(ruins, o => {
    for (let z = o.z; z < o.z + o.d; z++) for (let x = o.x; x < o.x + o.w; x++)
      if (terrain[z * size + x] === Terrain.Road) return;
    place(o);
  });
  const expansion: MapExpansion = { starters, riverCenters, riverSpans, biomes, elevation,
    relic: centerOf('north2'), dragon: centerOf('south3'), outposts, discoveries: [] };
  const map = { ...ground, obstacles, bridges, landmarks, expansion };
  const sites = placeWorldSites(map, reserved);
  for (const [i, p] of outposts.entries()) {
    const x = p.x + 5, z = p.z - 5;
    blocked[z * size + x] = 1;
    sites.objects.push({ id: i === 0 ? 'camp_outer_west' : 'camp_outer_east', kind: 'campfire',
      name: '边境营火', model: 'FirePit', x, z, at: { x, z: z + 1.5 } });
  }
  const discoveries = placeDiscoveries(map, sites, reserved);
  if (island) placeIronIsle(sites, place, ground);
  scatterNature(ground, reserved, biomes, obstacles);
  keepLandConnected(blocked, size, west.z * size + west.x, obstacles);
  carveHouses(blocked, size, obstacles);
  sites.story = placeStorySites({ ...map, sites });
  if (size === MAP_SIZE) {
    placeMines(map,sites,discoveries);
    if (island) placeForestry(map,sites,discoveries);
  }
  return { ...map, sites, expansion: { ...expansion, discoveries } };
}

function paintRect(grid: Uint8Array, size: number, { x, z, w, d }: CellRect, value: number): void {
  for (let row = z; row < z + d; row++) grid.fill(value, row * size + x, row * size + x + w);
}

function paintEllipse(grid: Uint8Array, size: number, x: number, z: number, rx: number, rz: number, value: number): void {
  for (let row = Math.max(0, Math.floor(z - rz)); row < Math.min(size, z + rz); row++) {
    for (let col = Math.max(0, Math.floor(x - rx)); col < Math.min(size, x + rx); col++) {
      if (((col + 0.5 - x) / rx) ** 2 + ((row + 0.5 - z) / rz) ** 2 <= 1) grid[row * size + col] = value;
    }
  }
}

function paintRiver(
  terrain: Uint8Array,
  blocked: Uint8Array,
  reserved: Uint8Array,
  size: number,
  random: () => number,
): Bridge[] {
  const center = Math.round(size * 0.702);
  const amplitude = Math.round(size * 0.026);
  const bends = Array.from({ length: 7 }, (_, i) => (i % 2 ? 1 : -1) * Math.round(amplitude * (0.45 + 0.55 * random())));
  const left = new Int16Array(size);
  const right = new Int16Array(size);
  for (let z = 0; z < size; z++) {
    const segment = (z * (bends.length - 1)) / (size - 1);
    const from = Math.min(bends.length - 2, Math.floor(segment));
    const x = center + Math.round(bends[from] + (bends[from + 1] - bends[from]) * (segment - from));
    left[z] = x - 3;
    right[z] = x + 3;
    for (let col = left[z] - 2; col <= right[z] + 2; col++) {
      const wet = col >= left[z] && col <= right[z];
      const index = z * size + col;
      terrain[index] = wet ? Terrain.Water : Terrain.Bank;
      blocked[index] = wet ? 1 : 0;
    }
  }

  return [Math.floor(size * 0.2), Math.floor(size / 2), Math.floor(size * 0.8)].map((row) => {
    const z = row - 2;
    const d = 5;
    const x = Math.min(...left.subarray(z, z + d)) - 2;
    const end = Math.max(...right.subarray(z, z + d)) + 3;
    const bridge = { x, z, w: end - x, d };
    paintRect(terrain, size, bridge, Terrain.Bridge);
    paintRect(blocked, size, bridge, 0);
    paintRect(reserved, size, bridge, 1);
    return bridge;
  });
}

function paintRoad(terrain: Uint8Array, reserved: Uint8Array, size: number, radius: number, points: readonly Point[]): void {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    for (let z = Math.max(0, Math.floor(Math.min(a.z, b.z) - radius)); z < Math.min(size, Math.max(a.z, b.z) + radius); z++) {
      for (let x = Math.max(0, Math.floor(Math.min(a.x, b.x) - radius)); x < Math.min(size, Math.max(a.x, b.x) + radius); x++) {
        const index = z * size + x;
        if (terrain[index] === Terrain.Water || terrain[index] === Terrain.Bridge) continue;
        const u = x + 0.5 - a.x;
        const v = z + 0.5 - a.z;
        const t = lengthSquared > 0 ? Math.max(0, Math.min(1, (u * dx + v * dz) / lengthSquared)) : 0;
        if ((u - dx * t) ** 2 + (v - dz * t) ** 2 <= radius ** 2) {
          terrain[index] = Terrain.Road;
          reserved[index] = 1;
        }
      }
    }
  }
}

function placeRuins(site: Point, place: (obstacle: Obstacle) => void): void {
  const wall = (x: number, z: number, w: number, d: number, h: number) =>
    place({ kind: 'wall', x: site.x + x, z: site.z + z, w, d, h });
  wall(-11, -8, 2, 6, 2.55);
  wall(-11, 3, 2, 5, 2.85);
  wall(-9, -9, 7, 2, 3.15);
  wall(-2, -9, 5, 2, 2.15);
  wall(5, -9, 5, 2, 2.65);
  wall(10, -9, 2, 7, 3.3);
  wall(10, 1, 2, 8, 2.4);
  wall(-10, 8, 7, 2, 2.35);
  wall(1, 8, 9, 2, 2.8);
  for (const [x, z, h] of [[-5, -4, 3.2], [5, -4, 2.45], [-5, 4, 2.4], [5, 4, 3.2]]) wall(x, z, 2, 2, h);
}

/** 障碍物围出死胡同时，只拆掉贴着那片孤立空地的障碍，避免误删别处的景物。 */
function keepLandConnected(blocked: Uint8Array, size: number, start: number, obstacles: Obstacle[]): void {
  if (blocked.length === 0) return;
  const reached = new Uint8Array(blocked.length);
  const queue = new Int32Array(blocked.length);
  for (;;) {
    reached.fill(0);
    let count = 0;
    const visit = (index: number) => {
      if (!blocked[index] && !reached[index]) {
        reached[index] = 1;
        queue[count++] = index;
      }
    };
    visit(start);
    for (let i = 0; i < count; i++) {
      const index = queue[i];
      const x = index % size;
      if (x > 0) visit(index - 1);
      if (x < size - 1) visit(index + 1);
      if (index >= size) visit(index - size);
      if (index < blocked.length - size) visit(index + size);
    }
    if (!blocked.some((value, index) => !value && !reached[index])) return;

    const stranded = (x: number, z: number) => {
      const index = z * size + x;
      return !blocked[index] && !reached[index];
    };
    const opensPocket = ({ x, z, w, d }: Obstacle) => {
      for (let col = x; col < x + w; col++) if (stranded(col, z - 1) || stranded(col, z + d)) return true;
      for (let row = z; row < z + d; row++) if (stranded(x - 1, row) || stranded(x + w, row)) return true;
      return false;
    };
    const removable = obstacles.filter(o => ((size !== MAP_SIZE && size !== VALLEY_V12_SIZE) || o.kind === 'tree' || o.kind === 'rock') && opensPocket(o));
    if (removable.length === 0) {
      const i = blocked.findIndex((b, cell) => !b && !reached[cell]);
      throw new Error('地图上存在桥也无法连通的陆地 ' + i % size + ',' + Math.floor(i / size));
    }
    for (const obstacle of removable) paintRect(blocked, size, obstacle, 0);
    const removed = new Set(removable);
    const remaining = obstacles.filter((obstacle) => !removed.has(obstacle));
    obstacles.splice(0, obstacles.length, ...remaining);
  }
}

/** 世界坐标 (x, z) 是否在地图内且可行走。 */
export function isWalkable(map: GameMap, x: number, z: number): boolean {
  if (map.space) return canStand(map.space, x, z);
  const cx = Math.floor(x);
  const cz = Math.floor(z);
  if (!(cx >= 0 && cz >= 0 && cx < map.size && cz < map.size)) return false;
  return map.blocked[cz * map.size + cx] !== 1;
}
