import { FOREST_SITES, IRON_ISLE, MINES, type Point, type WorldObject } from '@mmo/shared';

export const isSilver = (node: WorldObject) => !!node.mine && MINES[node.mine].item === 'refined_iron';
export const MINE_BADGE = { x: 10, z: 6, radius: 7.5 };

/** x、z 是画布上的 CSS 像素。放大用真实地图中心，导航始终用原矿点。 */
export interface MineMarker extends Point {
  anchor: Point;
  nodes: WorldObject[];
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const radius = (nodes: WorldObject[]) => nodes.length > 1 ? 18 : 12;

/** 点开一组时给最远的矿点留出边距，倍率单位与排版一致，均为 CSS 像素/米。 */
export function mineGroupScale({ anchor, nodes }: MineMarker, side: number, scale: number) {
  const extent = Math.max(...nodes.map(n => Math.max(Math.abs(n.x - anchor.x), Math.abs(n.z - anchor.z))));
  const fit = (side / 2 - 18) / extent;
  return Math.max(scale * 1.25, Math.min(fit, Math.max(2, scale * 2)));
}

export function layoutMineMarkers(mines: WorldObject[], player: Point, center: Point, scale: number, side: number) {
  const project = (p: Point) => ({
    x: side / 2 + (p.x - center.x) * scale,
    z: side / 2 + (p.z - center.z) * scale,
  });
  const visible = ({ x, z }: Point) => x >= 0 && x <= side && z >= 0 && z <= side;
  const arrow = project(player);
  const near = (p: Point) => Math.abs(p.x - arrow.x) < 26 && Math.abs(p.z - arrow.z) < 22;
  const groups: Pick<MineMarker, 'nodes' | 'anchor'>[] = [];
  const isle = scale < 1.45 && visible(project(IRON_ISLE)) ? mines.filter(isSilver) : [];
  if (isle.length > 1) groups.push({ anchor: IRON_ISLE, nodes: isle });
  // 总览按林场聚合，防止把相邻两片林木合成一个跨区图标。放大后允许引线错开紧邻的树。
  const forests = new Set<WorldObject>();
  if (scale<1.45 && mines.some(o=>o.kind==='timber')) {
    for (const [site] of FOREST_SITES) {
      const nodes=mines.filter(o=>o.id.startsWith('timber_'+site+'_') && visible(project(o)));
      if (nodes.length<2) continue;
      for (const n of nodes) forests.add(n);
      groups.push({ nodes, anchor:{
        x:nodes.reduce((sum,n)=>sum+n.x,0)/nodes.length,
        z:nodes.reduce((sum,n)=>sum+n.z,0)/nodes.length,
      } });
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
  for (let { anchor, nodes } of groups) {
    for (;;) {
      const r = radius(nodes);
      const clamp = (v: number) => Math.max(r, Math.min(side - r, v));
      const p = project(anchor);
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
        spots.push({ x, z }, { x: x - 8, z }, { x: x + 8, z }, { x, z: z - 8 }, { x, z: z + 8 });
      }
      const forest = nodes[0].kind==='timber' || nodes[0].kind==='hearth';
      if (forest) {
        for (const radius of [14,26,38,52,68]) for (let i=0;i<12;i++) {
          const angle=i*Math.PI/6;
          spots.push({ x:x+radius*Math.cos(angle), z:z+radius*Math.sin(angle) });
        }
        spots.sort((a,b)=>distance(a,p)-distance(b,p));
      }
      // 先排除画布外的位置。边角处至少保留最近的可见候选，平时不把图标挪到箭头远端。
      const candidates = spots.filter(at => at.x >= r && at.x <= side - r && at.z >= r && at.z <= side - r && !near(at));
      const free = candidates.find((at, i) => (forest || i === 0 || distance(at, p) <= r + 21) &&
        placed.every(other => distance(at, other) >= r + radius(other.nodes)));
      if (free) {
        placed.push({ ...free, anchor, nodes });
        break;
      }
      // 合并后图标更大，按真实中心重新检查。每轮至少移除一个已放置的图标。
      if (!placed.length) {
        placed.push({ x, z, anchor, nodes });
        break;
      }
      const closest = placed.reduce((a, b) => distance(a, p) <= distance(b, p) ? a : b);
      placed.splice(placed.indexOf(closest), 1);
      nodes = [...closest.nodes, ...nodes];
      anchor = {
        x: nodes.reduce((sum, n) => sum + n.x, 0) / nodes.length,
        z: nodes.reduce((sum, n) => sum + n.z, 0) / nodes.length,
      };
    }
  }
  return placed;
}

/** 只在已绘制的图标中命中，触控容差相交时选择最近的一个。 */
export function hitMineMarker(markers: readonly MineMarker[], tap: Point) {
  let best: MineMarker | undefined, nearest = Infinity;
  for (const marker of markers) {
    // 数量角标在右下方，靠近相邻单矿时也属于本组。
    if (marker.nodes.length > 1 && Math.hypot(tap.x - marker.x - MINE_BADGE.x,
      tap.z - marker.z - MINE_BADGE.z) <= MINE_BADGE.radius + 1) return marker;
    const d = distance(marker, tap);
    if (d < nearest && d <= (marker.nodes.length > 1 ? 21 : 16)) {
      best = marker;
      nearest = d;
    }
  }
  return best;
}
