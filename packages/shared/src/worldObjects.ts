import { bridgeById, valleyLayout } from './worldLayout';
import type { Biome, Discovery } from './worldLayout';
import type { GameMap } from './map';
import { Terrain, riverBank } from './map';
import type { Point } from './pathfinding';
import { FACTIONS, villagePositions } from './villages';
import type { Faction } from './villages';
import type { ChestKind } from './interactions';
import { SAFE_ZONE_RADIUS } from './constants';
import { STORY_CLUE_IDS } from './story';
import type { StoryClueId } from './story';

export interface WorldObject extends Point {
  id: string;
  kind: 'chest' | 'campfire' | 'forge' | 'mine' | 'timber' | 'hearth';
  mine?: import('./mining').MineKind;
  rockHeight?: number;
  treeHeight?: number;
  name: string;
  model: string;
  at: Point;
  chest?: ChestKind;
  faction?: Faction;
}
export interface SceneProp extends Point {
  model: string;
  height: number;
  yaw: number;
}
export interface WorldSites {
  objects: WorldObject[];
  props: SceneProp[];
  story?: StorySite[];
}

export interface StorySite extends Point {
  id: string;
  faction: Faction;
  clue: StoryClueId;
}

export function isStorySiteId(value: unknown): value is string {
  return typeof value === 'string' && /^story_(stonewatch|tidebound)_(patrol|water)$/.test(value);
}

/** 取水人把河水留样带回本岸警戒线，避免让新手为调查穿过巨龙或遗迹的活动区。 */
export function placeStorySites(map: GameMap): StorySite[] {
  const result: StorySite[] = [];
  const villages = villagePositions(map.size);
  for (const village of villages) {
    const seen = new Uint8Array(map.size * map.size), queue: number[] = [];
    const visit = (x: number, z: number) => {
      if (x < 1 || z < 1 || x >= map.size - 1 || z >= map.size - 1) return;
      const key = z * map.size + x;
      if (seen[key] || map.blocked[key] || map.terrain[key] === Terrain.Water || map.terrain[key] === Terrain.Bridge) return;
      // 只在警戒线内寻找点位和路线，不能借桥绕到另一岸。
      if (Math.hypot(x + .5 - village.x, z + .5 - village.z) >= SAFE_ZONE_RADIUS - .5) return;
      seen[key] = 1; queue.push(key);
    };
    visit(Math.floor(village.x), Math.floor(village.z));
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const key = queue[cursor], x = key % map.size, z = Math.floor(key / map.size);
      visit(x - 1, z); visit(x + 1, z); visit(x, z - 1); visit(x, z + 1);
    }
    for (const clue of STORY_CLUE_IDS) {
      const towardRiver = village.faction === 'stonewatch' ? 1 : -1;
      const anchor = { x: village.x + towardRiver * (clue === 'water' ? 9 : -7), z: village.z + (clue === 'water' ? 8 : -10) };
      const points = queue.map(key => ({ x: key % map.size + .5, z: Math.floor(key / map.size) + .5 }))
        .filter(p => result.every(other => Math.hypot(p.x - other.x, p.z - other.z) >= 4)
          && (map.sites?.objects ?? []).every(other => Math.hypot(p.x - other.at.x, p.z - other.at.z) >= 3));
      points.sort((a, b) => Math.hypot(a.x - anchor.x, a.z - anchor.z) - Math.hypot(b.x - anchor.x, b.z - anchor.z)
        || a.z - b.z || a.x - b.x);
      const point = points[0];
      if (point) result.push({ ...point, id: `story_${village.faction}_${clue}`, faction: village.faction, clue });
    }
  }
  // 小地图两阵营共用同一村址；仍保留各自的个人调查编号，不能让另一阵营卡在调查步骤。
  if (villages.length === 1) for (const faction of FACTIONS) {
    if (faction === villages[0].faction) continue;
    result.push(...result.filter(site => site.faction === villages[0].faction)
      .map(site => ({ ...site, faction, id: `story_${faction}_${site.clue}` })));
  }
  return result;
}

/** 点位和阻挡一起生成；固定遍历顺序使前后端、寻路线程得到相同布局。 */
export function placeWorldSites(map: GameMap, reserved: Uint8Array): WorldSites {
  const objects: WorldObject[] = [],
    props: SceneProp[] = [];
  if (map.size < 200) return { objects, props };
  const villages = villagePositions(map.size);
  const free = (x: number, z: number, r: number, wild: boolean) => {
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        const cx = x + dx,
          cz = z + dz,
          i = cz * map.size + cx;
        if (
          cx < 2 ||
          cz < 2 ||
          cx >= map.size - 2 ||
          cz >= map.size - 2 ||
          map.blocked[i] ||
          map.terrain[i] === Terrain.Road ||
          map.terrain[i] === Terrain.Bridge ||
          map.terrain[i] === Terrain.Water ||
          (wild && villages.some((v) => Math.hypot(cx + 0.5 - v.x, cz + 0.5 - v.z) < 19))
        )
          return false;
      }
    return true;
  };
  const locate = (anchor: Point, r: number, wild: boolean): Point | null => {
    for (let ring = 0; ring <= 24; ring++) {
      for (let dz = -ring; dz <= ring; dz++)
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const x = Math.floor(anchor.x) + dx,
            z = Math.floor(anchor.z) + dz;
          if (free(x, z, r, wild) && !reserved[z * map.size + x]) return { x: x + 0.5, z: z + 0.5 };
        }
    }
    return null;
  };
  const block = (x: number, z: number) => {
    map.blocked[Math.floor(z) * map.size + Math.floor(x)] = 1;
  };
  const add = (spec: Omit<WorldObject, 'x' | 'z' | 'at'>, anchor: Point, camp = false) => {
    const r = camp ? 5 : 2;
    // 铁砧沿用村庄摊位的阻挡，不向出生空地增加障碍。
    const point = spec.kind === 'forge' ? anchor : locate(anchor, r, true);
    if (!point) throw new Error(`地图无法安置交互点：${spec.id}`);
    const { x, z } = point;
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        const i = (Math.floor(z) + dz) * map.size + Math.floor(x) + dx;
        reserved[i] = 1;
      }
    block(x, z);
    objects.push({ ...spec, x, z, at: { x, z: z + 1.5 } });
    if (camp) {
      const models = ['Wagon', 'Crate_Wooden', 'Barrel_Dark', 'Bench', 'Pot_2', 'Rope_1', 'CampfireTripod'];
      models.forEach((model, i) => {
        const offsets = [
          [-3, -3],
          [0, -3],
          [3, -3],
          [-3, 0],
          [3, 0],
          [-3, 3],
          [3, 3],
        ];
        const px = x + offsets[i][0],
          pz = z + offsets[i][1];
        props.push({
          model,
          x: px,
          z: pz,
          height: model === 'Wagon' ? 1.2 : model === 'CampfireTripod' ? 1 : 0.65,
          yaw: i * 0.6,
        });
        const radius = model === 'Wagon' ? 1 : 0;
        for (let dx = -radius; dx <= radius; dx++)
          for (let dz = -radius; dz <= radius; dz++) block(px + dx, pz + dz);
      });
    }
  };
  for (const v of villages) {
    const stall = map.obstacles
      .filter((o) => o.kind === 'stall')
      .sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z))[0];
    if (!stall) throw new Error('村庄缺少铁匠摊位');
    add(
      { id: `forge_${v.faction}`, kind: 'forge', name: '村庄铁匠', model: 'Anvil_Log', faction: v.faction },
      { x: stall.x + stall.w / 2, z: stall.z + stall.d - 0.5 },
    );
  }
  for (const kind of ['forest', 'meadow', 'outpost', 'ruins'] as const) {
    const site = map.landmarks.find((s) => s.kind === kind);
    if (site)
      add(
        { id: `camp_${kind}`, kind: 'campfire', name: '营火休息处', model: 'FirePit' },
        { x: site.x - 6, z: site.z + 7 },
        true,
      );
  }
  const north = bridgeById(map, 'north1'), south = bridgeById(map, 'south1');
  const boxes: [string, Point | undefined, ChestKind][] = [
    ['forest', map.landmarks.find((s) => s.kind === 'forest'), 'supply'],
    ['meadow', map.landmarks.find((s) => s.kind === 'meadow'), 'supply'],
    ['outpost', map.landmarks.find((s) => s.kind === 'outpost'), 'iron'],
    ['north', north && { x: north.x - 7, z: north.z - 7 }, 'iron'],
    ['ruins', map.landmarks.find((s) => s.kind === 'ruins'), 'treasure'],
    [
      'south',
      south && { x: south.x + south.w + 7, z: south.z + 7 },
      'treasure',
    ],
  ];
  for (const [id, point, chest] of boxes)
    if (point)
      add(
        {
          id: `chest_${id}`,
          kind: 'chest',
          chest,
          name: { supply: '补给箱', iron: '铁锁箱', treasure: '珍藏箱' }[chest],
          model: chest === 'treasure' ? 'Chest_Legendary' : 'Chest_Wood',
        },
        point,
      );
  return { objects, props };
}

export interface ChestState {
  id: string;
  phase: 'ready' | 'opening' | 'settling' | 'cooldown';
  generation: number;
  until: number;
}
export interface InteractionState {
  objectId: string;
  phase: 'opening' | 'resting' | 'mining' | 'chopping' | 'splitting' | 'settling';
  until: number;
}
export type InteractionError =
  | 'invalid'
  | 'dead'
  | 'distance'
  | 'busy'
  | 'key'
  | 'combat'
  | 'faction'
  | 'level'
  | 'input'
  | 'gold'
  | 'materials'
  | 'pickaxe' | 'bagFull' | 'depleted' | 'extinguished' | 'burning'
  | 'conflict';

/** 野外陈设使用营地包中的真实模型。占地与画面来自同一批坐标，避开道路和交互落脚格。 */
export function placeDiscoveries(map: GameMap, sites: WorldSites, reserved: Uint8Array): Discovery[] {
  const { size, blocked } = map;
  const layouts = [
    ['Crate_Wooden', 'Barrel_Dark', 'Rope_1', 'Bench'],
    ['Bench', 'Pot_2', 'Crate_Wooden', 'Barrel_Dark'],
    ['Wagon', 'Crate_Wooden', 'Rope_1', 'Barrel_Dark'],
    ['Bench', 'CampfireTripod', 'Pot_2', 'Crate_Wooden'],
    ['Wagon', 'Barrel_Dark', 'Crate_Wooden', 'Rope_1'],
    ['Bench', 'Rope_1', 'Barrel_Dark', 'Pot_2'],
    ['Crate_Wooden', 'Bench', 'Pot_2', 'Rope_1'],
    ['CampfireTripod', 'Barrel_Dark', 'Bench', 'Pot_2'],
  ];
  return valleyLayout(size).exploration.map(([name, cx, cz], index) => {
    const biome = Math.floor(index / 3) as Biome;
    for (let r = 0; r <= 40; r++) for (let dz = -r; dz <= r; dz++) {
      candidate: for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = cx + dx, z = cz + dz;
        if (x < 5 || x >= size - 5 || z < 5 || z >= size - 5) continue;
        for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) {
          const i = (z + a) * size + x + b;
          if (blocked[i] || reserved[i]) continue candidate;
        }
        for (let row = z - 4; row <= z + 4; row++) reserved.fill(1, row * size + x - 4, row * size + x + 5);
        layouts[biome].forEach((model, i) => {
          const px = x + (i % 2 ? 2 : -2), pz = z + (i < 2 ? -2 : 2);
          const radius = model === 'Wagon' ? 1 : 0;
          for (let a = -radius; a <= radius; a++) for (let b = -radius; b <= radius; b++)
            blocked[(pz + a) * size + px + b] = 1;
          sites.props.push({ x: px + .5, z: pz + .5, model, height: radius ? 1.25 : .72, yaw: index * .7 + i * .85 });
        });
        return { x, z, name, biome };
      }
    }
    throw new Error('无法安置野外景观 ' + name);
  });
}

/** 复用已有岩石，不改变地形阻挡。先确定两岸各自的路线，再取最近且有相邻落脚格的岩石。 */
export function placeMines(map: GameMap, sites: WorldSites, discoveries: Discovery[]): void {
  const rocks = map.obstacles.filter(o => o.kind === 'rock' &&
    (!map.expansion?.riverSpans || riverBank(map, o.x + .5, o.z + .5) !== 'island')).map(o => ({
    x: o.x + o.w / 2, z: o.z + o.d / 2, height: o.h,
  }));
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
  for (const home of villagePositions(map.size)) {
    const west = home.faction === 'stonewatch', sign = west ? -1 : 1;
    const rich = west ? ['霜顶矿道', '裂隙石阵'] : ['风蚀石门', '红岩采石场'];
    const targets = [[32,-32],[55,-118],[-55,-118],[-32,-32],[-32,32],[-55,118],[55,118],[32,32]]
      .map(([x,z]) => ({ x: home.x + sign * x, z: home.z + z }));
    for (const name of rich) targets.push(discoveries.find(d => d.name === name)!);
    const candidates = rocks.filter(r => sign * (r.x - map.size / 2) > 0 && distance(r, home) > 24 &&
      sites.objects.every(o => distance(r, o) > 5) && sites.story?.every(o => distance(r, o) > 5));
    const selected: Point[] = [];
    for (const [i, target] of targets.entries()) {
      let best: typeof rocks[number] | undefined, at: Point | undefined, min = Infinity;
      for (const rock of candidates) {
        const d = distance(rock, target);
        if (d >= min || selected.some(p => distance(p, rock) <= 15)) continue;
        const point = [[0,1],[0,-1],[1,0],[-1,0],[0,2],[0,-2],[2,0],[-2,0]]
          .map(([dx,dz]) => ({x: Math.floor(rock.x) + .5 + dx, z: Math.floor(rock.z) + .5 + dz}))
          .find(p => !map.blocked[Math.floor(p.z) * map.size + Math.floor(p.x)]);
        if (point) { at = point; best = rock; min = d; }
      }
      if (!best || !at) throw new Error('矿脉缺少落脚格');
      selected.push(best);
      sites.objects.push({ id: 'mine_' + home.faction + '_' + String.fromCharCode(97 + i),
        kind: 'mine', mine: i < 8 ? 'normal' : 'rich', name: i < 8 ? '铁矿脉' : '富铁矿脉',
        model: 'Mineral', x: best.x, z: best.z, rockHeight: best.height, at });
    }
  }
}
