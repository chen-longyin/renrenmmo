import {
  bridgeById, ELITE_MONSTER_COUNT, habitatCenter, inStarterRegion, isWalkable, patrolSites, QUEST_INTERACTION_RANGE,
  MONSTER_AGGRO_RADIUS, MONSTER_AMBIENT, MONSTERS, MONSTER_HABITAT_RADIUS, MONSTER_SPAWN_OBJECT_MARGIN, MONSTER_SPAWN_SAFE_MARGIN, MONSTER_SPAWN_SPACING,
  mulberry32, REGULAR_MONSTER_KINDS, SAFE_ZONE_RADIUS, STARTER_DISTANCE_BAND, STARTER_HIGH_LEVEL_MARGIN,
  STARTER_MONSTERS, STARTER_SECTOR_OFFSET, Terrain, villageAt, villagePositions, riverBank, WILD_MONSTER_COUNT,
} from '@mmo/shared';
import type { Faction, GameMap, HouseObstacle, Point, RegularMonsterKind, Village } from '@mmo/shared';

const baseRoster = REGULAR_MONSTER_KINDS.flatMap(kind => Array.from({ length: MONSTERS[kind].baseCount }, () => kind));
const housesByMap = new WeakMap<GameMap, readonly HouseObstacle[]>();
function houseFootprints(map: GameMap): readonly HouseObstacle[] {
  let houses = housesByMap.get(map);
  if (!houses) {
    houses = map.obstacles.filter((obstacle): obstacle is HouseObstacle => obstacle.kind === 'house');
    housesByMap.set(map, houses);
  }
  return houses;
}

export interface MonsterSpawn extends Point {
  kind: RegularMonsterKind;
  level: number;
  /** 仅用于生成规划和验收，不进入实体协议或存档。 */
  starterVillage?: Faction;
  habitatId?: string;
  elite?: true;
}

/** 固定候选区域不随驻点移动，避免连续重生后逐渐漂出生态区。 */
export interface MonsterHabitat {
  readonly id: string;
  readonly points: readonly Point[];
  readonly starterVillage?: Faction;
}

export interface MonsterSpawnPlan {
  spawns: MonsterSpawn[];
  habitats: ReadonlyMap<string, MonsterHabitat>;
}

/** 初始化阶段计算陆路连通区域；不允许把跨桥练级点算作村外补充。 */
function reachableLand(map: GameMap, village: Village): Uint8Array {
  const { size } = map;
  const seen = new Uint8Array(size * size);
  const queue = new Int32Array(size * size);
  let read = 0, write = 0;
  const visit = (x: number, z: number) => {
    if (x < 0 || z < 0 || x >= size || z >= size) return;
    const key = z * size + x;
    if (seen[key] || !isWalkable(map, x + .5, z + .5) || map.terrain[key] === Terrain.Bridge || map.terrain[key] === Terrain.Water) return;
    seen[key] = 1;
    queue[write++] = key;
  };
  visit(Math.floor(village.x), Math.floor(village.z));
  while (read < write) {
    const key = queue[read++], x = key % size, z = Math.floor(key / size);
    visit(x - 1, z); visit(x + 1, z); visit(x, z - 1); visit(x, z + 1);
  }
  return seen;
}

// 林场允许追击和阵营冲突。初始驻点与重生候选要给正在劳动的玩家留出巡逻和索敌距离。
const workMargin = MONSTER_AGGRO_RADIUS + Math.max(...Object.values(MONSTER_AMBIENT).map(a => a.radius)) + 1;
function validSpawn(map: GameMap, villages: readonly Village[], point: Point): boolean {
  const terrain = map.terrain[Math.floor(point.z) * map.size + Math.floor(point.x)];
  return isWalkable(map, point.x, point.z)
    && riverBank(map, point.x, point.z) !== 'island'
    && (!map.expansion || Math.abs(point.x - map.size / 2) > 96 ||
      map.bridges.every(b => Math.hypot(point.x - b.x - b.w / 2, point.z - b.z - b.d / 2) >= (b.id === 'middle' ? 46 : 28)))
    && !houseFootprints(map).some(house => point.x >= house.x && point.x < house.x + house.w
      && point.z >= house.z && point.z < house.z + house.d)
    && terrain !== Terrain.Road && terrain !== Terrain.Village && terrain !== Terrain.Bridge && terrain !== Terrain.Water
    && villages.every(v => Math.hypot(point.x - v.x, point.z - v.z) >= SAFE_ZONE_RADIUS + MONSTER_SPAWN_SAFE_MARGIN)
    && (map.sites?.objects ?? []).every(o => {
      const margin = o.kind === 'hearth' || o.kind === 'timber' ? workMargin : MONSTER_SPAWN_OBJECT_MARGIN;
      return (point.x - o.at.x) ** 2 + (point.z - o.at.z) ** 2 >= margin ** 2;
    });
}

function starterSpawns(map: GameMap, villages: readonly Village[], limit: number, seed: number): MonsterSpawn[] {
  const placed: MonsterSpawn[] = [];
  if (limit <= 0) return placed;
  for (const village of villages) {
    const reachable = reachableLand(map, village);
    const random = mulberry32(seed ^ (village.faction === 'stonewatch' ? 17 : 31));
    for (const config of STARTER_MONSTERS) for (const side of [-1, 1]) {
      const quota = Math.min(config.perVillage / 2, limit - placed.length);
      if (quota <= 0) return placed;
      const candidates: (Point & { distance: number; priority: number; random: number })[] = [];
      for (let z = Math.max(0, Math.floor(village.z - config.maxRadius)); z < Math.min(map.size, village.z + config.maxRadius); z++) {
        for (let x = Math.max(0, Math.floor(village.x - config.maxRadius)); x < Math.min(map.size, village.x + config.maxRadius); x++) {
          const point = { x: x + .5, z: z + .5 };
          const distance = Math.hypot(point.x - village.x, point.z - village.z);
          const northSouth = (point.z - village.z) * side;
          const terrain = map.terrain[z * map.size + x];
          if (!reachable[z * map.size + x] || distance < config.minRadius || distance > config.maxRadius
            || northSouth < STARTER_SECTOR_OFFSET || terrain === Terrain.Road || terrain === Terrain.Village
            || !validSpawn(map, villages, point)) continue;
          candidates.push({ ...point, distance,
            priority: distance <= config.preferredRadius && northSouth >= distance * .5 ? 0 : 1,
            random: random(),
          });
        }
      }
      // 先用南北扇区和近距离分层，再用种子随机挑点，避免填满配额却把怪都放到远处。
      candidates.sort((a, b) => a.priority - b.priority
        || Math.floor(a.distance / STARTER_DISTANCE_BAND) - Math.floor(b.distance / STARTER_DISTANCE_BAND)
        || a.random - b.random || a.z - b.z || a.x - b.x);
      const definition = MONSTERS[config.kind];
      const levels = definition.maxLevel - definition.minLevel + 1;
      const perLevel = config.perVillage / 2 / levels;
      let selected = 0;
      // 先给各等级留出完整距离带，避免三档都挤在最内圈，重生时只剩一格可选。
      for (let offset = 0; offset < levels && selected < quota; offset++) {
        const min = config.minRadius + (config.maxRadius - config.minRadius) * offset / levels;
        const max = config.minRadius + (config.maxRadius - config.minRadius) * (offset + 1) / levels;
        let inLevel = 0;
        for (const point of candidates) {
          if (point.distance < min || point.distance > max
            || placed.some(p => distance(p, point) < MONSTER_SPAWN_SPACING)) continue;
          placed.push({ x: point.x, z: point.z, kind: config.kind,
            level: definition.minLevel + offset, starterVillage: village.faction });
          selected++;
          if (++inLevel === perLevel || selected === quota) break;
        }
      }
    }
  }
  return placed;
}

function monsterAnchors(map: GameMap): Record<RegularMonsterKind, Point> {
  const landmark = (kind: 'forest' | 'meadow' | 'ruins' | 'outpost', fallback: Point) =>
    map.landmarks.find(site => site.kind === kind) ?? fallback;
  const size = map.size;
  const forest = landmark('forest', { x: size * .25, z: size * .25 });
  const meadow = landmark('meadow', { x: size * .35, z: size * .75 });
  const ruins = landmark('ruins', { x: size * .84, z: size * .5 });
  const outpost = landmark('outpost', { x: size * .58, z: size * .5 });
  return {
    wolf: forest, slime: { x: meadow.x + 28, z: meadow.z - 18 },
    mushroom: { x: forest.x + 20, z: forest.z + 20 }, bull: meadow,
    ghost: ruins, skullGhost: { x: ruins.x - 15, z: ruins.z + 34 },
    demon: { x: outpost.x + 20, z: outpost.z - 45 },
  };
}

/** 陆路连通性和静态候选格只在初始化时计算，安全区边界与怪物寻路一致。 */
export class MonsterHabitatPlanner {
  private readonly villages: Village[];
  private readonly land: Int32Array;
  private readonly points: Point[] = [];

  constructor(private readonly map: GameMap) {
    this.villages = villagePositions(map.size);
    this.land = new Int32Array(map.size * map.size);
    const depot = map.bridges.length ? patrolSites(map).northBridge : null;
    // 普通怪的最远巡逻点与箱边之间仍留出索敌距离。这里照常允许追击和 PvP。
    const depotMargin = QUEST_INTERACTION_RANGE + workMargin;
    const queue = new Int32Array(this.land.length);
    for (let key = 0; key < this.land.length; key++) {
      const x = key % map.size, z = Math.floor(key / map.size);
      if (!isWalkable(map, x + .5, z + .5) || map.terrain[key] === Terrain.Water || map.terrain[key] === Terrain.Bridge
        || villageAt(this.villages, x + .5, z + .5)) this.land[key] = -1;
      else if (!map.expansion && (!depot || Math.hypot(x + .5 - depot.x, z + .5 - depot.z) >= depotMargin) &&
        validSpawn(map, this.villages, { x: x + .5, z: z + .5 })) this.points.push({ x: x + .5, z: z + .5 });
    }
    let component = 0;
    for (let key = 0; key < this.land.length; key++) {
      if (this.land[key] !== 0) continue;
      component++;
      let read = 0, write = 1;
      queue[0] = key; this.land[key] = component;
      const visit = (x: number, z: number) => {
        if (x < 0 || z < 0 || x >= map.size || z >= map.size) return;
        const next = z * map.size + x;
        if (this.land[next] !== 0) return;
        this.land[next] = component; queue[write++] = next;
      };
      while (read < write) {
        const current = queue[read++], x = current % map.size, z = Math.floor(current / map.size);
        visit(x - 1, z); visit(x + 1, z); visit(x, z - 1); visit(x, z + 1);
      }
    }
  }

  private component(point: Point): number {
    if (point.x < 0 || point.z < 0 || point.x >= this.map.size || point.z >= this.map.size) return -1;
    return this.land[Math.floor(point.z) * this.map.size + Math.floor(point.x)];
  }

  /** 手动放置的怪物也使用固定区域，不能把每次重生的新驻点当成区域中心。 */
  local(point: Point): MonsterHabitat {
    if (this.map.expansion) {
      const side = riverBank(this.map, point.x, point.z);
      const core = inStarterRegion(this.map, point.x, point.z);
      const points: Point[] = [];
      for (let z = Math.max(1, Math.floor(point.z - MONSTER_HABITAT_RADIUS));
        z <= Math.min(this.map.size - 2, point.z + MONSTER_HABITAT_RADIUS); z++) {
        for (let x = Math.max(1, Math.floor(point.x - MONSTER_HABITAT_RADIUS));
          x <= Math.min(this.map.size - 2, point.x + MONSTER_HABITAT_RADIUS); x++) {
          const candidate = { x: x + .5, z: z + .5 };
          if (distance(candidate, point) <= MONSTER_HABITAT_RADIUS &&
            inStarterRegion(this.map, candidate.x, candidate.z) === core &&
            this.component(candidate) === this.component(point) && this.component(point) > 0 &&
            riverBank(this.map, candidate.x, candidate.z) === side && validSpawn(this.map, this.villages, candidate))
            points.push(candidate);
        }
      }
      return { id: `local:${point.x}:${point.z}`, points: shuffled(points, mulberry32(this.map.seed ^ 0x6a09e667)) };
    }
    const component = this.component(point);
    return { id: `local:${point.x}:${point.z}`, points: shuffled(this.points.filter(p => component > 0
      && this.component(p) === component && distance(p, point) <= MONSTER_HABITAT_RADIUS), mulberry32(this.map.seed ^ 0x6a09e667)) };
  }

  plan(count: number, seed = this.map.seed): MonsterSpawnPlan {
    if (!Number.isSafeInteger(count) || count <= 0) return { spawns: [], habitats: new Map() };
    if (this.map.expansion) return this.planExpanded(count, seed);
    const habitats = new Map<string, MonsterHabitat>();
    const roster = baseRoster.slice(0, count);
    const starters = starterSpawns(this.map, this.villages, count - roster.length, seed);
    const placed: Point[] = [...starters], wild: MonsterSpawn[] = [];
    const anchors = monsterAnchors(this.map), random = mulberry32(seed ^ 0x9e3779b9);
    let rosterIndex = 0;
    for (const kind of REGULAR_MONSTER_KINDS) {
      const quota = roster.filter(entry => entry === kind).length;
      if (!quota) continue;
      const definition = MONSTERS[kind];
      const candidates = shuffled(this.points.filter(p => distance(p, anchors[kind]) <= MONSTER_HABITAT_RADIUS), random);
      const regions = new Map<number, Point[]>();
      for (const point of candidates) {
        const component = this.component(point);
        if (!regions.has(component)) regions.set(component, []);
        regions.get(component)!.push(point);
      }
      for (const [component, points] of regions) {
        const id = `wild:${kind}:${component}`;
        habitats.set(id, { id, points });
      }
      let selected = 0;
      for (const point of candidates) {
        if (placed.some(p => distance(p, point) < MONSTER_SPAWN_SPACING)
          || (definition.minLevel >= 7 && starters.some(p => distance(p, point) < STARTER_HIGH_LEVEL_MARGIN))) continue;
        placed.push(point);
        wild.push({ ...point, kind, level: definition.minLevel + (rosterIndex + selected) % (definition.maxLevel - definition.minLevel + 1),
          habitatId: `wild:${kind}:${this.component(point)}` });
        if (++selected === quota) break;
      }
      rosterIndex += quota;
    }

    for (const village of this.villages) for (const config of STARTER_MONSTERS) for (const side of [-1, 1]) {
      const own = starters.filter(p => p.starterVillage === village.faction && p.kind === config.kind && Math.sign(p.z - village.z) === side);
      const levels = [...new Set(own.map(p => p.level))].sort((a, b) => a - b);
      const ranges = levels.map(level => {
        const distances = own.filter(p => p.level === level).map(p => distance(p, village));
        return { min: Math.min(...distances), max: Math.max(...distances) };
      });
      for (const [i, level] of levels.entries()) {
        const min = i === 0 ? config.minRadius : (ranges[i - 1].max + ranges[i].min) / 2;
        const max = i === levels.length - 1 ? config.maxRadius : (ranges[i].max + ranges[i + 1].min) / 2;
        const members = own.filter(p => p.level === level);
        for (const component of new Set(members.map(p => this.component(p)))) {
          const id = `starter:${village.faction}:${config.kind}:${side}:${level}:${component}`;
          const points = shuffled(this.points.filter(p => this.component(p) === component && component > 0
            && (p.z - village.z) * side >= STARTER_SECTOR_OFFSET && distance(p, village) >= min && distance(p, village) <= max), random);
          habitats.set(id, { id, points, starterVillage: village.faction });
          for (const member of members) if (this.component(member) === component) member.habitatId = id;
        }
      }
    }
    const elites: MonsterSpawn[] = [];
    const eliteLimit = count - wild.length - starters.length;
    const bridge = bridgeById(this.map, 'middle');
    if (this.villages.length === 2 && bridge && eliteLimit > 0) {
      const groups = [
        { side: 'west', band: 25, anchor: { x: Math.round(this.map.size * .64), z: Math.round(this.map.size * .2) } },
        { side: 'east', band: 25, anchor: { x: Math.round(this.map.size * .78), z: Math.round(this.map.size * .2) } },
        { side: 'west', band: 30, anchor: { x: Math.round(this.map.size * .64), z: Math.round(this.map.size * .8) } },
        { side: 'east', band: 30, anchor: { x: Math.round(this.map.size * .78), z: Math.round(this.map.size * .8) } },
      ] as const;
      for (const group of groups) {
        const candidates = shuffled(this.points.filter(point =>
          distance(point, group.anchor) <= 28 &&
          this.villages.every(v => distance(point, v) >= 84) &&
          (group.side === 'west' ? point.x < bridge.x - 3 : point.x > bridge.x + bridge.w + 3)), random);
        let level = group.band - 4;
        for (const point of candidates) {
          if (elites.length >= eliteLimit || level > group.band) break;
          if (placed.some(other => distance(other, point) < MONSTER_SPAWN_SPACING)) continue;
          const component = this.component(point);
          const kind: RegularMonsterKind = group.band === 25
            ? (level % 2 ? 'ghost' : 'skullGhost')
            : (level % 2 ? 'skullGhost' : 'demon');
          const habitatId = `elite:${group.side}:${group.band}:${component}`;
          if (!habitats.has(habitatId)) habitats.set(habitatId, { id: habitatId,
            points: candidates.filter(candidate => this.component(candidate) === component) });
          placed.push(point);
          elites.push({ ...point, kind, level, habitatId, elite: true });
          level++;
        }
      }
    }
    return { spawns: [...wild, ...starters, ...elites], habitats };
  }

  private planExpanded(count: number, seed: number): MonsterSpawnPlan {
    const habitats = new Map<string, MonsterHabitat>();
    const starters = starterSpawns(this.map, this.villages, Math.max(0, count - WILD_MONSTER_COUNT), seed);
    for (const s of starters) {
      const v = this.villages.find(v => v.faction === s.starterVillage)!;
      const config = STARTER_MONSTERS.find(c => c.kind === s.kind)!;
      const side = Math.sign(s.z - v.z);
      const id = s.habitatId = ['starter', v.faction, s.kind, side, s.level].join(':');
      if (habitats.has(id)) continue;
      const def = MONSTERS[s.kind];
      const step = (config.maxRadius - config.minRadius) / (def.maxLevel - def.minLevel + 1);
      const min = config.minRadius + (s.level - def.minLevel) * step;
      const points = this.candidates(v, config.maxRadius, p => (p.z - v.z) * side >= STARTER_SECTOR_OFFSET &&
        distance(p, v) >= min && distance(p, v) <= min + step && this.component(p) === this.component(s));
      const members = starters.filter(t => t.starterVillage === v.faction && t.level === s.level && (t.z - v.z) * side > 0);
      habitats.set(id, { id, starterVillage: v.faction,
        points: [...members.map(({ x, z }) => ({ x, z })), ...shuffled(points, mulberry32(seed ^ hashId(id))).slice(0, 160)]
          .filter((p, i, list) => list.findIndex(q => q.x === p.x && q.z === p.z) === i) });
    }

    const spawns: MonsterSpawn[] = [];
    const turns = new Map<number, number>();
    const cursors = new Map<string, number>();
    const place = (kind: RegularMonsterKind, level: number, elite = false) => {
      // 8、9 级各五只，奇数余量交给不同的岸。
      const turn = turns.get(level) ?? (level === 9 ? 1 : 0);
      turns.set(level, turn + 1);
      const bank = turn % 2, v = this.villages[bank];
      const side = bank ? 'east' : 'west';
      const anchor = habitatCenter(v, kind, level);
      const band = elite ? 'elite:' + (level <= 25 ? 25 : 30) : kind;
      const id = [level <= 10 ? 'valley' : 'frontier', band, side].join(':');
      let habitat = habitats.get(id);
      if (!habitat) {
        const points = this.candidates(anchor, level <= 10 ? 32 : MONSTER_HABITAT_RADIUS, p =>
          riverBank(this.map, p.x, p.z) === side && this.component(p) > 0 &&
          (level <= 10 ? inStarterRegion(this.map, p.x, p.z) : distanceFromStarter(this.map, p) >= 60));
        const candidates = shuffled(points, mulberry32(seed ^ hashId(id)));
        const component = candidates.length ? this.component(candidates[0]) : -1;
        habitat = { id, points: candidates.filter(p => this.component(p) === component).slice(0, 640) };
        habitats.set(id, habitat);
      }
      for (let i = cursors.get(id) ?? 0; i < habitat.points.length; i++) {
        const point = habitat.points[i];
        if (starters.some(s => distance(s, point) < (level >= 7 ? STARTER_HIGH_LEVEL_MARGIN : MONSTER_SPAWN_SPACING)) ||
          spawns.some(s => distance(s, point) < MONSTER_SPAWN_SPACING)) continue;
        cursors.set(id, i + 1);
        spawns.push({ ...point, kind, level, habitatId: id, ...(elite && { elite: true as const }) });
        return;
      }
      throw new Error('无法安置怪物 ' + id);
    };

    // 等级顺序保持原有逐级配额，不再生成小图后平移旧驻点。
    for (const [i, kind] of baseRoster.entries()) {
      const def = MONSTERS[kind];
      const level = def.minLevel + i % (def.maxLevel - def.minLevel + 1);
      for (let copy = 0; copy < def.count / def.baseCount && spawns.length < count; copy++) place(kind, level);
    }
    spawns.push(...starters);
    for (let level = 21; level <= 30; level++) {
      const kind = level <= 25 ? (level % 2 ? 'ghost' : 'skullGhost') : (level % 2 ? 'skullGhost' : 'demon');
      for (let copy = 0; copy < ELITE_MONSTER_COUNT / 10 && spawns.length < count; copy++) place(kind, level, true);
    }
    return { spawns, habitats };
  }

  private candidates(center: Point, radius: number, accepts: (p: Point) => boolean): Point[] {
    const points: Point[] = [];
    for (let z = Math.floor(center.z - radius); z <= center.z + radius; z++) {
      for (let x = Math.floor(center.x - radius); x <= center.x + radius; x++) {
        const point = { x: x + .5, z: z + .5 };
        if (distance(center, point) <= radius && accepts(point) && validSpawn(this.map, this.villages, point)) points.push(point);
      }
    }
    return points;
  }
}

function distanceFromStarter(map: GameMap, p: Point): number {
  return Math.min(...map.expansion!.starters.map(r => Math.hypot(
    Math.max(r.x - p.x, 0, p.x - r.x - r.w), Math.max(r.z - p.z, 0, p.z - r.z - r.d))));
}

function hashId(id: string): number {
  let value = 2166136261;
  for (const char of id) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return value >>> 0;
}

function distance(a: Point, b: Point): number { return Math.hypot(a.x - b.x, a.z - b.z); }

function shuffled(points: Point[], random: () => number): Point[] {
  for (let i = points.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [points[i], points[j]] = [points[j], points[i]];
  }
  return points;
}

/** 不足的配额如实返回，不跨生态区或河流补点。 */
export function planMonsterSpawns(map: GameMap, count: number, seed = map.seed): MonsterSpawn[] {
  if (!Number.isSafeInteger(count) || count <= 0) return [];
  return new MonsterHabitatPlanner(map).plan(count, seed).spawns;
}
