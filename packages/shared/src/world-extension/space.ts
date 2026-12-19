import type { SkillPolicy } from './skillSource';
import type { RegularMonsterKind } from '../monsters';
import type { GameMap } from '../map';
import { isFaction, villageAt, type Village } from '../villages';
import { MAX_PATH_EXPANSIONS, SAFE_ZONE_RADIUS } from '../constants';
import type { Point } from '../pathfinding';

/** X 向东、Z 向南，单位米。矩形左闭右开。只有纯数据穿过线程边界。 */
export interface Rect extends Point { w: number; d: number }
export interface Place extends Point { id: string; label: string; spawn?: boolean }
export interface Space {
  bounds: Rect;
  display: Rect;
  scenery: Rect;
  blocks: (Rect & { kind: 'wall' | 'water' | 'closed' })[];
  places: Place[];
  /** Verified digest of an optional deployment-provided spatial index. */
  geometry?: string;
  skillPolicy?: SkillPolicy;
  journal?: 'first-hit-v1';
  /** 仅引用坐标已校验的地点，战斗属性和掉落由宿主决定。 */
  encounters?: { place: string; kind: RegularMonsterKind; level: number }[];
  slope: { start: number; end: number; rise: number };
}

export function inside(r: Rect, x: number, z: number): boolean {
  return x >= r.x && z >= r.z && x < r.x + r.w && z < r.z + r.d;
}

function valid(r: Rect): boolean {
  return !!r && [r.x, r.z, r.w, r.d].every(n => Number.isSafeInteger(n) && Math.abs(n) <= 65536)
    && r.w > 0 && r.d > 0;
}

function contains(a: Rect, b: Rect): boolean {
  return inside(a, b.x, b.z) && b.x + b.w <= a.x + a.w && b.z + b.d <= a.z + a.d;
}

export function validateSpace(s: Space): Space {
  if (!s || ![s.bounds, s.display, s.scenery].every(valid) ||
      Math.ceil(s.bounds.w / 32) * Math.ceil(s.bounds.d / 32) > 131072 ||
      !contains(s.display, s.bounds) || !contains(s.scenery, s.display) ||
      !Array.isArray(s.blocks) || s.blocks.length > 64 || !Array.isArray(s.places) || s.places.length > 256 ||
      !s.slope || ![s.slope.start, s.slope.end, s.slope.rise].every(Number.isFinite) ||
      s.slope.end <= s.slope.start || Math.abs(s.slope.rise) > 20 ||
      s.slope.start < s.bounds.x || s.slope.end > s.bounds.x + s.bounds.w ||
      Math.abs(s.slope.rise) > (s.slope.end - s.slope.start) / 3)
    throw new Error('Invalid space bounds or slope');
  for (const r of s.blocks) {
    if (!valid(r) || !contains(s.bounds, r) || !['wall', 'water', 'closed'].includes(r.kind))
      throw new Error('Invalid obstacle');
  }
  if (s.geometry !== undefined && (typeof s.geometry !== 'string' || !/^[0-9a-f]{64}$/.test(s.geometry) || s.blocks.length))
    throw new Error('Invalid geometry descriptor');
  if (s.journal !== undefined && (s.journal !== 'first-hit-v1' || !s.encounters?.length))
    throw new Error('Unsupported world journal or missing encounters');
  if (s.skillPolicy !== undefined && s.skillPolicy !== 'blade-v1') throw new Error('Unsupported skill policy');
  const ids = new Set<string>();
  for (const p of s.places) {
    if (typeof p?.id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(p.id) || ids.has(p.id) ||
        typeof p.label !== 'string' || !p.label.trim() || p.label.length > 40 ||
        (p.spawn !== undefined && typeof p.spawn !== 'boolean') || !inFreeBounds(s, p.x, p.z))
      throw new Error('Invalid place');
    ids.add(p.id);
  }
  if (!s.places.some(p => p.spawn)) throw new Error('Missing spawn');
  return s;
}

export function parseSpace(json: string): Space {
  if (json.length > 65536) throw new Error('Space too large');
  return validateSpace(JSON.parse(json));
}

export function spatialMap(seed: number, spec: Space): GameMap {
  const space = validateSpace(spec);
  // size 只供旧接口使用。禁止按最长边的平方分配二维数据。
  return { seed, space, snapshot: 4, size: Math.max(space.bounds.w, space.bounds.d),
    terrain: new Uint8Array(), blocked: new Uint8Array(), obstacles: [], bridges: [], landmarks: [],
    sites: { objects: [], props: [], story: [] } };
}

export function spawnPoint(s: Space, id: number): Point {
  const entries = s.places.filter(p => p.spawn);
  const { x, z } = entries[Math.abs(id) % entries.length];
  return { x, z };
}

export function heightAt(s: Space, x: number): number {
  const { start, end, rise } = s.slope;
  return rise * Math.max(0, Math.min(1, (x - start) / (end - start)));
}

// 角色半径 30 厘米，额外留一个网格步长给网络量化。矩形角按外扩方角保守处理。
const clearance = .32;

/** 以相同河宽、局部连续的水岸间隙标出桥面，不修改碰撞。 */
export function bridgeDecks(s: Space): Rect[] {
  const water = s.blocks.filter(r => r.kind === 'water').sort((a, b) => a.z - b.z);
  const decks: Rect[] = [];
  for (const r of water) {
    const z = r.z + r.d;
    const next = water.find(b => b.z > z && b.x === r.x && b.w === r.w);
    if (next && next.z - z <= 12 && clearSegment(s, r.x, (next.z + z) / 2, r.x + r.w, (next.z + z) / 2))
      decks.push({ x: r.x, z, w: r.w, d: next.z - z });
  }
  return decks;
}
/** Bounds routing work even for dense, multi-kilometre navigation indices. */
export const INDEX_ROUTE_LIMIT = 1024;

export interface Geometry {
  readonly digest: string;
  readonly villages?: readonly Village[];
  stand(x: number, z: number): boolean;
  visible(x: number, z: number, tx: number, tz: number): boolean;
  // Bounded requests (steering, monster AI) must not expand a whole region.
  route(a: Point, b: Point, maxExpansions?: number): Point[] | null;
}

const bindings = new WeakMap<Space, Geometry>();

/** Rebind on each worker after structured clone. A missing index never becomes empty land. */
export function bindGeometry(s: Space, geo: Geometry): void {
  if (!s.geometry || s.geometry !== geo.digest || bindings.has(s) ||
      geo.villages?.some(v => !isFaction(v.faction) || !v.name || !inFreeBounds(s, v.x, v.z) || !geo.stand(v.x, v.z)) ||
      s.places.some(p => !geo.stand(p.x, p.z))) throw new Error('Incompatible map index');
  bindings.set(s, geo);
}

export function spaceVillages(s: Space): Village[] {
  return bindings.get(s)?.villages?.map(v => ({ ...v })) ?? [];
}

/** A second pathfinder for monsters only. Keep the player's geometry unchanged. */
export function blockVillages(s: Space, villages: readonly Village[]): Space {
  const source = bindings.get(s);
  if (!source || !villages.length) return s;
  const copy = { ...s };
  bindings.set(copy, {
    digest: source.digest,
    stand: (x, z) => !villageAt(villages, x, z) && source.stand(x, z),
    route: (a, b, limit) => source.route(a, b, limit),
    visible(x, z, tx, tz) {
      if (!source.visible(x, z, tx, tz)) return false;
      const dx = tx - x, dz = tz - z;
      for (const v of villages) {
        const t = Math.max(0, Math.min(1, ((v.x - x) * dx + (v.z - z) * dz) / (dx * dx + dz * dz || 1)));
        // Only visit cells along segments near this small sanctuary.
        if (Math.hypot(v.x - x - t * dx, v.z - z - t * dz) > SAFE_ZONE_RADIUS + 1) continue;
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) * 2));
        for (let i = 0; i <= steps; i++) {
          if (villageAt(villages, x + i * dx / steps, z + i * dz / steps)) return false;
        }
        break;
      }
      return true;
    },
  });
  return copy;
}

export function canStand(s: Space, x: number, z: number): boolean {
  return inFreeBounds(s, x, z) && (!s.geometry || bindings.get(s)?.stand(x, z) === true);
}

function inFreeBounds(s: Space, x: number, z: number): boolean {
  const b = s.bounds;
  if (!Number.isFinite(x) || !Number.isFinite(z) ||
      x < b.x + clearance || z < b.z + clearance ||
      x > b.x + b.w - clearance || z > b.z + b.d - clearance) return false;
  return !s.blocks.some(r => x > r.x - clearance && x < r.x + r.w + clearance &&
    z > r.z - clearance && z < r.z + r.d + clearance);
}

/** 线段与外扩矩形做连续相交检测，长途、跳跃也不能从两次采样之间穿墙。 */
function hits(r: Rect, x: number, z: number, dx: number, dz: number): boolean {
  let lo = 0, hi = 1;
  const left = r.x - clearance, right = r.x + r.w + clearance;
  const top = r.z - clearance, bottom = r.z + r.d + clearance;
  if (!dx) {
    if (x <= left || x >= right) return false;
  } else {
    lo = Math.max(lo, ((dx > 0 ? left : right) - x) / dx);
    hi = Math.min(hi, ((dx > 0 ? right : left) - x) / dx);
  }
  if (!dz) {
    if (z <= top || z >= bottom) return false;
  } else {
    lo = Math.max(lo, ((dz > 0 ? top : bottom) - z) / dz);
    hi = Math.min(hi, ((dz > 0 ? bottom : top) - z) / dz);
  }
  return lo < hi;
}

export function clearSegment(s: Space, x: number, z: number, tx: number, tz: number): boolean {
  if (s.geometry) return inFreeBounds(s, x, z) && inFreeBounds(s, tx, tz)
    && bindings.get(s)?.visible(x, z, tx, tz) === true;
  return canStand(s, x, z) && canStand(s, tx, tz) &&
    !s.blocks.some(r => hits(r, x, z, tx - x, tz - z));
}

export function nearestStand(s: Space, target: Point, range = 8): Point | null {
  if (!inside(s.bounds, target.x, target.z) || !Number.isFinite(range) || range < 0 || range > 32) return null;
  if (canStand(s, target.x, target.z)) return { x: target.x, z: target.z };
  // 数据库 real 可能把紧贴墙边的合法坐标读成墙内不到一毫米，优先恢复原量化格。
  const rounded = { x: Math.round(target.x * 50) / 50, z: Math.round(target.z * 50) / 50 };
  if (Math.hypot(rounded.x - target.x, rounded.z - target.z) <= range && canStand(s, rounded.x, rounded.z))
    return rounded;
  let best: Point | null = null, distance = range;
  const n = Math.ceil(range);
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
    const x = Math.floor(target.x) + i + .5, z = Math.floor(target.z) + j + .5;
    const d = Math.hypot(x - target.x, z - target.z);
    if (d <= distance && canStand(s, x, z)) { best = { x, z }; distance = d; }
  }
  return best;
}

/** 外部几何与异步 worker 均只提供候选路径。调用者必须用自己的当前空间复核每段。 */
export function validSpaceRoute(space: Space, path: readonly Point[], from: Point, to: Point): boolean {
  if (path.length < 2 || path.length > (space.geometry ? INDEX_ROUTE_LIMIT : 258)) return false;
  const last = path[path.length - 1];
  if (path[0].x !== from.x || path[0].z !== from.z || last.x !== to.x || last.z !== to.z) return false;
  return path.every((p, i) => !i || clearSegment(space, path[i - 1].x, path[i - 1].z, p.x, p.z));
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

/** 稀疏矩形地图使用可见图。每个线程按同一份数据惰性建立一次，成本只取决于障碍数。 */
export class SpaceNavigation {
  private readonly nodes: Point[] = [];
  private readonly edges: number[][] = [];

  constructor(private readonly space: Space) {
    for (const r of space.blocks) {
      for (const x of [r.x - .36, r.x + r.w + .36]) for (const z of [r.z - .36, r.z + r.d + .36]) {
        if (canStand(space, x, z)) this.nodes.push({ x, z });
      }
    }
    for (const a of this.nodes) {
      const edges: number[] = [];
      this.nodes.forEach((b, i) => {
        if (a !== b && clearSegment(space, a.x, a.z, b.x, b.z)) edges.push(i);
      });
      this.edges.push(edges);
    }
  }

  find(start: Point, goal: Point, limit: number): Point[] | null {
    const s = this.space;
    if (!canStand(s, start.x, start.z) || !canStand(s, goal.x, goal.z)) return null;
    if (clearSegment(s, start.x, start.z, goal.x, goal.z)) return [start, goal];
    if (s.geometry) {
      if (!(limit > 0)) return null;
      const path = bindings.get(s)?.route(start, goal, limit < MAX_PATH_EXPANSIONS ? limit : undefined);
      return path && validSpaceRoute(s, path, start, goal) ? path : null;
    }
    const n = this.nodes.length, prev = new Int32Array(n).fill(-1);
    const g = this.nodes.map(p => clearSegment(s, start.x, start.z, p.x, p.z) ? distance(start, p) : Infinity);
    const h = this.nodes.map(p => distance(goal, p)), closed = new Uint8Array(n);
    for (let step = 0; step < Math.min(limit, n); step++) {
      let best = Infinity, at = -1;
      for (let i = 0; i < n; i++) {
        if (!closed[i] && g[i] + h[i] < best) { best = g[i] + h[i]; at = i; }
      }
      if (at < 0) break;
      const p = this.nodes[at];
      if (clearSegment(s, p.x, p.z, goal.x, goal.z)) {
        const path = [goal];
        for (let i = at; i !== -1; i = prev[i]) path.push({ ...this.nodes[i] });
        path.push(start);
        return path.reverse();
      }
      closed[at] = 1;
      for (const i of this.edges[at]) {
        const alt = g[at] + distance(p, this.nodes[i]);
        if (alt < g[i]) { g[i] = alt; prev[i] = at; }
      }
    }
    return null;
  }
}

type Vector = Point & { y: number };

/** 依次求与两个平面和斜面的交点，返回射线上最近且落在对应区间的点。 */
export function pickGround(s: Space, origin: Vector, direction: Vector): Point | null {
  const { start, end, rise } = s.slope;
  let best = Infinity;
  function check(lo: number, hi: number, k: number, h: number) {
    const den = direction.y - k * direction.x;
    if (Math.abs(den) < 1e-10) return;
    const t = (h + k * origin.x - origin.y) / den;
    const x = origin.x + direction.x * t;
    if (t >= 0 && t < best && x >= lo && x <= hi) best = t;
  }
  const k = rise / (end - start);
  check(-Infinity, start, 0, 0);
  check(start, end, k, -k * start);
  check(end, Infinity, 0, rise);
  if (!Number.isFinite(best)) return null;
  const x = origin.x + best * direction.x, z = origin.z + best * direction.z;
  return inside(s.bounds, x, z) ? { x, z } : null;
}
