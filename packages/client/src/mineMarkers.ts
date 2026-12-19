import { FOREST_SITES, IRON_ISLE, MINES, type ChestState, type Point, type WorldObject } from '@mmo/shared';

export const isSilver = (node: WorldObject) => !!node.mine && MINES[node.mine].item === 'refined_iron';
export const MINE_BADGE = { x: 10, z: 6, radius: 7.5 };
export const NORMAL_DETAIL_SCALE = .75;
const DETAIL_SCALE = 1.45;

export type ResourceFilter = 'all' | 'mines' | 'normal' | 'rich' | 'refined' | 'timber' | 'hearth';

/** 总览用树群标示整片林场。展开林场后同时标出树木和可操作的火塘。 */
export function mapResources(objects: readonly WorldObject[], scale: number, filter: ResourceFilter = 'all') {
  return objects.filter(o => {
    switch (filter) {
      case 'all': return !!o.mine || o.kind === 'timber' || (o.kind === 'hearth' && scale >= DETAIL_SCALE);
      case 'mines': return !!o.mine;
      case 'refined': return isSilver(o);
      case 'normal': case 'rich': return o.mine === filter;
      case 'timber': case 'hearth': return o.kind === filter;
    }
  });
}

export function resourceActive(node: WorldObject, state: ChestState | undefined, now: number) {
  if (node.kind === 'hearth') return state?.phase === 'cooldown' && state.until > now;
  return !state || state.phase === 'ready' || (state.phase === 'cooldown' && state.until <= now);
}

interface MarkerPosition extends Point { iconScale?: number }

/** x、z 是画布上的 CSS 像素。放大用真实地图中心，导航始终用原矿点。 */
export interface MineMarker extends MarkerPosition {
  anchor: Point;
  nodes: WorldObject[];
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const radius = (nodes: WorldObject[]) => nodes.length > 1 ? 18 : 12;
const centerOf = (nodes: WorldObject[]) => ({
  x: nodes.reduce((sum, n) => sum + n.x, 0) / nodes.length,
  z: nodes.reduce((sum, n) => sum + n.z, 0) / nodes.length,
});

export function markerBounds(p: MarkerPosition, nodes: WorldObject[]) {
  const k = p.iconScale ?? 1;
  if (nodes.length > 1) return { x: p.x + 3 * k, z: p.z + k, rx: 15 * k, rz: 14 * k };
  const r = (nodes[0].mine === 'normal' ? 9 : nodes[0].mine === 'rich' ? 11 : 13) * k;
  return { x: p.x, z: p.z, rx: r, rz: r };
}

// 密集处先在同种矿脉间合并。林场、火塘和其他矿种用附近空位，绝不混入同一角标。
const offsets = Array.from({ length: 25 }, (_, i) => 4 * (i + 1)).flatMap(r =>
  Array.from({ length: 32 }, (_, i) => ({ x: r * Math.cos(i * Math.PI / 16), z: r * Math.sin(i * Math.PI / 16) })));

/** 点开一组时给最远的矿点留出边距，倍率单位与排版一致，均为 CSS 像素/米。 */
function groupFit(anchor: Point, nodes: WorldObject[], side: number) {
  const extent = Math.max(...nodes.map(n => Math.max(Math.abs(n.x - anchor.x), Math.abs(n.z - anchor.z))));
  return (side / 2 - 18) / extent;
}

export function mineGroupScale({ anchor, nodes }: MineMarker, side: number, scale: number) {
  return Math.max(scale * 1.25, Math.min(groupFit(anchor, nodes, side), Math.max(2, scale * 2)));
}

export function layoutMineMarkers(mines: WorldObject[], player: Point, center: Point, scale: number, side: number,
  isFree: (bounds: ReturnType<typeof markerBounds>, ignoreText?: boolean) => boolean = () => true, earlier: readonly MineMarker[] = []) {
  const project = (p: Point) => ({
    x: side / 2 + (p.x - center.x) * scale,
    z: side / 2 + (p.z - center.z) * scale,
  });
  const visible = ({ x, z }: Point) => x >= 0 && x <= side && z >= 0 && z <= side;
  const arrow = project(player);
  const near = (p: Point) => Math.abs(p.x - arrow.x) < 26 && Math.abs(p.z - arrow.z) < 22;
  const groups: Pick<MineMarker, 'nodes' | 'anchor'>[] = [];
  const isle = scale < DETAIL_SCALE && visible(project(IRON_ISLE)) ? mines.filter(isSilver) : [];
  if (isle.length > 1) groups.push({ anchor: IRON_ISLE, nodes: isle });
  // 总览按林场聚合，防止把相邻两片林木合成一个跨区图标。放大后允许引线错开紧邻的树。
  const forests = new Set<WorldObject>();
  if (scale < DETAIL_SCALE && mines.some(o => o.kind === 'timber')) {
    for (const [site] of FOREST_SITES) {
      const nodes = mines.filter(o => o.id.startsWith('timber_' + site + '_') && visible(project(o)));
      if (nodes.length < 2) continue;
      for (const n of nodes) forests.add(n);
      groups.push({ nodes, anchor: centerOf(nodes) });
    }
  }
  for (const node of mines) {
    if (forests.has(node)) continue;
    if (isle.length > 1 && isSilver(node)) continue;
    if (visible(project(node))) groups.push({ anchor: node, nodes: [node] });
  }
  // 先保留不需要避让箭头的原位，避免移动后的图标抢占别的矿点。
  groups.sort((a, b) => {
    const p = project(a.anchor), q = project(b.anchor);
    if (near(p) && near(q)) return distance(q, arrow) - distance(p, arrow);
    return Number(near(p)) - Number(near(q));
  });
  const placed: MineMarker[] = [];
  const riverX = project(IRON_ISLE).x;
  // 极窄视口的可用空间可能只比角标宽一像素。按真实外框找空隙，始终避开任务、箭头和其他图标。
  const findGap = (target: Point, nodes: WorldObject[], bank: number, canMerge: boolean,
    fits: (p: Point) => boolean): MarkerPosition | undefined => {
    const occupied = [...earlier, ...placed].map(m => markerBounds(m, m.nodes));
    for (const iconScale of [1, .8]) {
      const { x: dx, z: dz, rx, rz } = markerBounds({ x: 0, z: 0, iconScale }, nodes);
      const minX = Math.ceil(rx - dx), maxX = side - rx - dx;
      const minZ = Math.ceil(rz - dz), maxZ = side - rz - dz;
      const step = iconScale === 1 ? 2 : 1;
      let best = Infinity, spot: MarkerPosition | undefined;
      for (let x = minX; x <= maxX; x += step) {
        if (bank && (x - riverX) * bank <= 0) continue;
        for (let z = minZ; z <= maxZ; z += step) {
          const d = (x - target.x) ** 2 + (z - target.z) ** 2;
          if (d >= best || near({ x, z })) continue;
          const b = { x: x + dx, z: z + dz, rx, rz };
          if (!isFree(b, true)) continue;
          if (occupied.some(o => Math.abs(b.x - o.x) < rx + o.rx && Math.abs(b.z - o.z) < rz + o.rz)) continue;
          // 同尺寸优先保留地名。可以合并时先合并，否则才允许挪动地名、缩小图标。
          const moveText = !isFree(b);
          if (moveText && canMerge) continue;
          // 有宽松位置时保留正常的触控间距，再考虑只能容纳图标外框的窄缝。
          const priority = moveText ? 2 : fits({ x, z }) ? 0 : 1;
          const score = d + priority * 2 * side * side;
          if (score < best) { best = score; spot = { x, z, iconScale }; }
        }
      }
      if (spot || canMerge) return spot;
    }
  };
  for (let { anchor, nodes } of groups) {
    const bank = isSilver(nodes[0]) ? 0 : Math.sign(anchor.x - IRON_ISLE.x);
    let mergedFrom: MineMarker | undefined;
    for (;;) {
      const p = project(anchor);
      const r = radius(nodes);
      const margin = Math.max(r, markerBounds(p, nodes).rx);
      const clamp = (v: number) => Math.max(margin, Math.min(side - margin, v));
      const x = clamp(p.x), z = clamp(p.z);
      const spots: Point[] = [];
      if (near({ x, z })) {
        const gap = r + 16;
        const dx = x < arrow.x ? -gap : gap, dz = z < arrow.z ? -gap : gap;
        for (const sign of [1, -1]) {
          spots.push({ x: arrow.x + sign * dx, z }, { x, z: arrow.z + sign * dz });
        }
        spots.sort((a, b) => distance(a, p) - distance(b, p));
      } else {
        // 小幅错开足够时优先保留单点，避免在小屏上把整条采矿路线合并。
        spots.push({ x, z });
        // 让图标和右侧的数量角标整体居中，放进两座桥之间。
        if (nodes.length > 1) spots.push({ x: x - 3, z });
        spots.push({ x: x - 8, z }, { x: x + 8, z }, { x, z: z - 8 }, { x, z: z + 8 });
      }
      const clear = (at: Point, others: readonly MineMarker[]) => others.every(other => {
        const gap = r + radius(other.nodes);
        return (at.x - other.x) ** 2 + (at.z - other.z) ** 2 >= gap * gap;
      });
      const fits = (at: Point) => at.x >= margin && at.x <= side - margin && at.z >= margin && at.z <= side - margin && !near(at) &&
        (!bank || (at.x - riverX) * bank >= 12) &&
        clear(at, placed) && clear(at, earlier) && isFree(markerBounds(at, nodes));
      const free = spots.find(fits);
      // 仅在总览合并同岸相邻的普通矿。放大后每个独立目标都要能点到。
      const closest = !free && scale < NORMAL_DETAIL_SCALE && nodes[0].mine === 'normal' && placed
        .filter(m => {
          if (m.nodes[0].mine !== 'normal' || Math.sign(m.anchor.x - IRON_ISLE.x) !== bank) return false;
          const merged = [...m.nodes, ...nodes];
          return groupFit(centerOf(merged), merged, side) >= NORMAL_DETAIL_SCALE;
        })
        .sort((a, b) => distance(a.anchor, anchor) - distance(b.anchor, anchor))[0];
      if (!closest || distance(closest.anchor, anchor) * scale >= 42) {
        let at: MarkerPosition | undefined = free;
        if (!at) for (const offset of offsets) {
          const spot = { x: x + offset.x, z: z + offset.z };
          if (fits(spot)) { at = spot; break; }
        }
        at ??= findGap({ x, z }, nodes, bank, !!closest, fits);
        // 如果整组连紧凑位置都放不下，复用合并前已经验证过的空位，不能连原有矿点一起丢掉。
        if (!at && !closest && mergedFrom) {
          const slot = markerBounds(mergedFrom, mergedFrom.nodes);
          const group = markerBounds({ x: 0, z: 0 }, nodes);
          const k = Math.min(slot.rx / group.rx, slot.rz / group.rz);
          at = { x: slot.x - group.x * k, z: slot.z - group.z * k, iconScale: k };
        }
        if (at) { placed.push({ ...at, anchor, nodes }); break; }
        if (!closest) break;
      }
      // 合并后图标更大，按真实中心重新检查。每轮至少移除一个已放置的图标。
      mergedFrom = closest;
      placed.splice(placed.indexOf(closest), 1);
      nodes = [...closest.nodes, ...nodes];
      anchor = centerOf(nodes);
    }
  }
  return placed;
}

/** 只在已绘制的图标中命中，触控容差相交时选择最近的一个。 */
export function hitMineMarker(markers: readonly MineMarker[], tap: Point) {
  let best: MineMarker | undefined, nearest = Infinity;
  for (const marker of markers) {
    // 数量角标在右下方，靠近相邻单矿时也属于本组。
    const k = marker.iconScale ?? 1;
    if (marker.nodes.length > 1 && Math.hypot(tap.x - marker.x - MINE_BADGE.x * k,
      tap.z - marker.z - MINE_BADGE.z * k) <= MINE_BADGE.radius * k + 1) return marker;
    const d = distance(marker, tap);
    if (d < nearest && d <= (marker.nodes.length > 1 ? 21 : 16)) {
      best = marker;
      nearest = d;
    }
  }
  return best;
}
