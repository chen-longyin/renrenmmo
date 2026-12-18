import { bridgeCenter, isWalkable, riverBank, VILLAGE_ROAD_OFFSET, villageAt, villagePositions } from '@mmo/shared';
import type { GameMap, Pathfinder, Point } from '@mmo/shared';

const GRID = 32;
const CONNECT_RADIUS = 70;
const DETOUR_EXPANSIONS = 512;
interface Graph { points: Point[]; links: { to: number; cost: number }[][]; anchorCount: number }
const graphs = new WeakMap<GameMap, Graph>();
type Finder = Pick<Pathfinder, 'findPath' | 'lineOfSight'>;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

function walkableNear(map: GameMap, at: Point): Point | null {
  const x = Math.floor(at.x), z = Math.floor(at.z);
  for (let radius = 0; radius <= 8; radius++) for (let dz = -radius; dz <= radius; dz++)
    for (let dx = -radius; dx <= radius; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
      const point = { x: x + dx + .5, z: z + dz + .5 };
      if (isWalkable(map, point.x, point.z)) return point;
    }
  return null;
}

function graphFor(map: GameMap, finder: Finder): Graph {
  const previous = graphs.get(map);
  if (previous) return previous;
  const points: Point[] = [], links: Graph['links'] = [], grid = new Map<string, number>();
  const parent: number[] = [], blockedPairs: [number, number][] = [];
  const add = (point: Point) => {
    const id = points.length;
    points.push(point); links.push([]); parent.push(id);
    return id;
  };
  // 并查集只在建图时使用，先连通所有可直达的相邻节点，再处理被山林隔开的区域。
  const component = (id: number) => {
    while (parent[id] !== id) {
      parent[id] = parent[parent[id]];
      id = parent[id];
    }
    return id;
  };
  const link = (a: number, b: number) => {
    const cost = distance(points[a], points[b]);
    links[a].push({ to: b, cost }); links[b].push({ to: a, cost });
    parent[component(a)] = component(b);
  };
  const connect = (a: number, b: number) => {
    if (finder.lineOfSight(points[a].x, points[a].z, points[b].x, points[b].z)) link(a, b);
    else blockedPairs.push([a, b]);
  };
  for (let z = GRID / 2; z < map.size; z += GRID) for (let x = GRID / 2; x < map.size; x += GRID) {
    const point = walkableNear(map, { x, z });
    if (point) grid.set(`${Math.floor(x / GRID)}:${Math.floor(z / GRID)}`, add(point));
  }
  for (let z = 0; z < Math.ceil(map.size / GRID); z++) for (let x = 0; x < Math.ceil(map.size / GRID); x++) {
    const a = grid.get(`${x}:${z}`);
    if (a === undefined) continue;
    for (const [dx, dz] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
      const b = grid.get(`${x + dx}:${z + dz}`);
      if (b !== undefined) connect(a, b);
    }
  }
  // 跨河只通过桥面连通；网格节点不会凭空跨过水格。
  for (const bridge of map.bridges) {
    const z = bridge.z + bridge.d / 2;
    const before = points.length;
    const ids = [
      walkableNear(map, { x: bridge.x - 4, z }),
      walkableNear(map, { x: bridge.x + bridge.w / 2, z }),
      walkableNear(map, { x: bridge.x + bridge.w + 4, z }),
    ].map(point => point && add(point));
    if (ids[0] !== null && ids[1] !== null) connect(ids[0], ids[1]);
    if (ids[1] !== null && ids[2] !== null) connect(ids[1], ids[2]);
    for (const id of ids) if (id !== null) for (let other = 0; other < before; other++) {
      if (distance(points[id], points[other]) <= CONNECT_RADIUS) connect(id, other);
    }
  }
  // 只为仍不连通的邻点尝试短途寻路。逐段加入拐点，往返路径和代价都沿实际路线计算。
  // 拐点只在路网内部使用，避免挤占起终点附近的候选入口。
  const anchorCount = points.length;
  for (const [a, b] of blockedPairs) {
    if (component(a) === component(b)) continue;
    const from = points[a], to = points[b];
    const path = finder.findPath(from.x, from.z, to.x, to.z, DETOUR_EXPANSIONS);
    if (!path) continue;
    let last = a;
    for (let i = 1; i < path.length - 1; i++) {
      const turn = add(path[i]);
      link(last, turn);
      last = turn;
    }
    link(last, b);
  }
  const graph = { points, links, anchorCount };
  graphs.set(map, graph);
  return graph;
}

function nearConnections(graph: Graph, finder: Finder, at: Point): { id: number; path: Point[] }[] {
  const nearby: { id: number; distance: number }[] = [];
  for (let id = 0; id < graph.anchorCount; id++) {
    const d = distance(graph.points[id], at);
    if (d <= CONNECT_RADIUS) nearby.push({ id, distance: d });
  }
  nearby.sort((a, b) => a.distance - b.distance);
  const result: { id: number; path: Point[] }[] = [];
  for (const { id } of nearby.slice(0, 12)) {
    const point = graph.points[id];
    const path = finder.findPath(at.x, at.z, point.x, point.z);
    if (path) result.push({ id, path });
    if (result.length >= 4) break;
  }
  return result;
}

function graphPath(graph: Graph, start: number, goal: number): number[] | null {
  const count = graph.points.length;
  const cost = new Float64Array(count).fill(Infinity);
  const parent = new Int32Array(count).fill(-1);
  const visited = new Uint8Array(count);
  const open = [start]; cost[start] = 0;
  while (open.length) {
    let best = 0, bestScore = Infinity;
    for (let i = 0; i < open.length; i++) {
      const id = open[i];
      const score = cost[id] + distance(graph.points[id], graph.points[goal]);
      if (score < bestScore) { bestScore = score; best = i; }
    }
    const current = open.splice(best, 1)[0];
    if (current === goal) {
      const route: number[] = [];
      for (let id = goal; id !== -1; id = parent[id]) route.push(id);
      return route.reverse();
    }
    if (visited[current]) continue;
    visited[current] = 1;
    for (const link of graph.links[current]) {
      const next = cost[current] + link.cost;
      if (next >= cost[link.to]) continue;
      cost[link.to] = next; parent[link.to] = current; open.push(link.to);
    }
  }
  return null;
}

/** 两岸从村庄至桥头沿同一套主路行走，避免稀疏路网随机绕林造成护送路程不公平。 */
export function bridgeRoute(map: GameMap, finder: Finder, from: Point, target: Point): Point[] | null {
  if (!map.expansion) return null;
  const villages = villagePositions(map.size);
  const source = villageAt(villages, from.x, from.z);
  const home = source ?? villageAt(villages, target.x, target.z);
  if (!home) return null;
  const start = source ? from : target, goal = source ? target : from;
  const island = riverBank(map, goal.x, goal.z) === 'island';
  const west = home.faction === 'stonewatch';
  const entrances = map.bridges.filter(b => island
    ? b.span?.startsWith(west ? 'west' : 'east')
    : distance(bridgeCenter(b), goal) < 4);
  if (!entrances.length) return null;
  const x = home.x + (west ? VILLAGE_ROAD_OFFSET : -VILLAGE_ROAD_OFFSET);
  const turn = { x, z: home.z + .5 };
  const approach = finder.findPath(start.x, start.z, x, turn.z);
  if (!approach) return null;
  // 先沿本岸干道走到桥头。岛上目标经实际桥面接入短途寻路，主桥封闭仍可绕侧桥。
  for (const b of entrances.sort((a, b) => b.d - a.d)) {
    const z = bridgeCenter(b).z;
    if (!finder.lineOfSight(x, turn.z, x, z)) continue;
    const path = approach.slice();
    if (turn.z !== z) path.push({ x, z });
    if (island) {
      const end = west ? b.x + b.w + 2 : b.x - 2;
      if (!finder.lineOfSight(x, z, end, z)) continue;
      path.push({ x: end, z });
    }
    const last = path.at(-1)!;
    const crossing = finder.findPath(last.x, z, goal.x, goal.z);
    if (!crossing) continue;
    path.push(...crossing.slice(1));
    return source ? path : path.reverse();
  }
  return null;
}

/** 大地图导航的稀疏路网；每一段仍须使用普通寻路和 moveTo。 */
export function longRoute(map: GameMap, finder: Finder, from: Point, target: Point): Point[] | null {
  if (!map.expansion) return null;
  const graph = graphFor(map, finder);
  const starts = nearConnections(graph, finder, from);
  const ends = nearConnections(graph, finder, target);
  let result: Point[] | null = null, best = Infinity;
  for (const start of starts) for (const end of ends) {
    const ids = graphPath(graph, start.id, end.id);
    if (!ids) continue;
    const middle = ids.map(id => graph.points[id]);
    const path = [...start.path, ...middle.slice(1, -1), ...end.path.slice().reverse()];
    const length = path.reduce((sum, p, index) => index ? sum + distance(path[index - 1], p) : 0, 0);
    if (length < best) { best = length; result = path; }
  }
  return result;
}
