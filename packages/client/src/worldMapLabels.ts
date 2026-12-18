import { mapFont } from './mapFonts';
import { IRON_ISLE, bridgeCenter, habitatCenter, LAKES, MOUNTAINS, villageAt, villagePositions } from '@mmo/shared';
import type { GameMap, Point } from '@mmo/shared';
import type { QuestMarker } from './minimap';
import { isSilver, type MineMarker } from './mineMarkers';
import * as art from './worldMapArt';

interface Bounds extends Point { rx: number; rz: number }
type Position = 'above' | 'below' | 'left' | 'right' | 'center';
type Placement = 'fixed' | 'nearby';

// 只给桥、村庄留出额外候选，优先沿原方向避开同址的任务或玩家，其次左右错开。
const fixedOffsets = [{ push: 0, slide: 0 }];
const nearbyOffsets = [0, 2, 4, 6, 8, 10, 12, 14].flatMap(push =>
  [0, -3, 3, -6, 6, -12, 12, -18, 18].map(slide => ({ push, slide })))
  .sort((a, b) => a.push + Math.abs(a.slide) - b.push - Math.abs(b.slide));

/** 坐标、文字宽度和边距都用 CSS 像素，避免手机上按桌面比例缩小文字。 */
export class MapLabels {
  private readonly boxes: Bounds[] = [];
  constructor(private readonly side: number) {}

  reserve(x: number, z: number, rx: number, rz = rx): void {
    this.boxes.push({ x, z, rx, rz });
  }

  tryReserve(x: number, z: number, rx: number, rz: number): boolean {
    if (this.boxes.some(b => Math.abs(b.x - x) < rx + b.rx && Math.abs(b.z - z) < rz + b.rz)) return false;
    this.reserve(x, z, rx, rz);
    return true;
  }

  place(point: Point, width: number, height: number, positions: Position[], gap: number,
    mode: Placement = 'fixed'): Point | null {
    if (point.x < 0 || point.z < 0 || point.x > this.side || point.z > this.side) return null;
    const offsets = mode === 'nearby' ? nearbyOffsets : fixedOffsets;
    const padding = mode === 'nearby' ? 1.5 : 2;
    const rx = width / 2 + padding, rz = height / 2 + padding;
    for (const { push, slide } of offsets) for (const position of positions) {
      const dx = position === 'left' ? -1 : position === 'right' ? 1 : 0;
      const dz = position === 'above' ? -1 : position === 'below' ? 1 : 0;
      const x = point.x + (dx ? dx * (gap + rx + push) : slide);
      const z = point.z + (dz ? dz * (gap + rz + push) : slide);
      if (x < rx + 2 || z < rz + 2 || x + rx + 2 > this.side || z + rz + 2 > this.side) continue;
      if (this.tryReserve(x, z, rx, rz)) return { x, z };
    }
    return null;
  }
}

export function paintMapLabels(ctx: CanvasRenderingContext2D, map: GameMap, side: number, scale: number,
  center: Point, player: Point, yaw: number, quests: readonly QuestMarker[], oreMarkers: readonly MineMarker[] = []) {
  const project = (p: Point) => ({ x: side / 2 + (p.x - center.x) * scale, z: side / 2 + (p.z - center.z) * scale });
  const zoom = scale * map.size / side;
  const small = side < 420, unit = small ? .76 : 1;
  const size = small ? 12 : 14;
  const labels = new MapLabels(side);
  const villages = villagePositions(map.size);
  const icon = (p: Point, draw: (c: CanvasRenderingContext2D) => void, factor = unit) => {
    ctx.save(); ctx.translate(p.x, p.z); ctx.scale(factor, factor); draw(ctx); ctx.restore();
  };
  const label = (p: Point, text: string, color = '#4d301c', font = size,
    positions: Position[] = ['center', 'below', 'above'], gap = 2,
    mode: Placement = 'fixed', badge?: typeof art.cargo) => {
    ctx.font = mapFont('display', font);
    const extra = badge ? 28 * unit : 0;
    const width = ctx.measureText(text).width;
    const at = labels.place(p, width + extra, badge ? 24 * unit : font, positions, gap, mode);
    if (!at) return false;
    if (badge) icon({ x: at.x - width / 2, z: at.z }, badge);
    const x = at.x + extra / 2;
    ctx.lineWidth = small ? 2.5 : 3.2;
    ctx.strokeStyle = '#fae9bfea'; ctx.strokeText(text, x, at.z);
    ctx.fillStyle = color; ctx.fillText(text, x, at.z);
    return true;
  };
  ctx.save();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineCap = ctx.lineJoin = 'round';
  const self = project(player);
  const roseScale = small ? .63 : 1;
  const rose = { x: side - 36 * roseScale, z: 49 * roseScale };
  if ([self, ...quests.map(project)].some(p => Math.hypot(p.x - rose.x, p.z - rose.z) < 48 * roseScale)) rose.x = 36 * roseScale;
  labels.reserve(rose.x, rose.z, 29 * roseScale, 32 * roseScale);
  labels.reserve(self.x, self.z, 12 * Math.max(.88, unit));
  for (const q of quests) {
    const p = project(q);
    labels.reserve(p.x, p.z, 6 * unit, 8 * unit);
  }
  if (map.expansion) {
    for (const region of map.expansion.starters) {
      const p = project(region);
      const west = region.faction === 'stonewatch';
      ctx.fillStyle = west ? '#ce5a231a' : '#0b837821';
      ctx.strokeStyle = west ? '#a34421' : '#186460';
      ctx.lineWidth = small ? 1.1 : 1.5; ctx.setLineDash([5, 4]);
      ctx.fillRect(p.x, p.z, region.w * scale, region.d * scale);
      ctx.strokeRect(p.x, p.z, region.w * scale, region.d * scale);
    }
    ctx.setLineDash([]);
    // 先保留所有桥和村庄的真实位置，再排文字，避免先排的地名压到相邻图标。
    for (const { x, z, nodes } of oreMarkers) {
      if (nodes.length > 1) labels.reserve(x + 3, z, 16, 15);
      else if (isSilver(nodes[0])) labels.reserve(x, z - 5, 15, 16);
      else labels.reserve(x, z, 8, 10);
    }
    const crossings = map.bridges.filter(b => !b.span?.endsWith('Side') || scale >= .6).map(bridge => {
      const p = project(bridgeCenter(bridge));
      const k = Math.max(unit, Math.min(2, bridge.w * scale / 22));
      icon(p, c => art.crossing(c, bridge.style !== 'timber'), k);
      labels.reserve(p.x, p.z, 12 * k, 5 * k);
      return { bridge, p, k };
    });
    const towns = villages.map(v => {
      const p = project(v);
      const color = v.faction === 'stonewatch' ? '#8a3216' : '#104e4b';
      icon(p, c => art.settlement(c, color));
      labels.reserve(p.x, p.z - 6 * unit, 16 * unit, 17 * unit);
      return { v, p, color };
    });
    // 村庄与巡逻点挤在中桥两侧，先排中间几座桥，外围较宽的活动标注可以向两岸让位。
    crossings.sort((a, b) => Math.abs(a.bridge.z - map.size / 2) - Math.abs(b.bridge.z - map.size / 2));
    for (const { bridge, p, k } of crossings) {
      if (!bridge.name || (bridge.span && bridge.span !== 'westMain')) continue;
      const badge = bridge.id === 'north2' ? art.cargo : bridge.id === 'south3' ? art.dragon : undefined;
      const suffix = badge === art.cargo ? ' · 物资' : badge ? ' · 巨龙' : '';
      const color = badge ? '#852a17' : '#4c2c14';
      const positions: Position[] = bridge.id === 'south1'
        ? ['below', 'above', 'right', 'left'] : ['above', 'below', 'right', 'left'];
      if (!label(p, bridge.name + suffix, color, size + 1, positions, 5 * k + 1, 'nearby', badge)) {
        label(p, bridge.name, color, size, positions, 5 * k + 1, 'nearby', badge);
      }
    }
    for (const { v, p, color } of towns) {
      const positions: Position[] = ['below', 'above', 'left', 'right'];
      if (!label(p, v.name + ' 1–10', color, size + 1, positions, 13 * unit, 'nearby')) {
        label(p, v.name, color, size, positions, 13 * unit, 'nearby');
      }
    }
    if (map.expansion.riverSpans) {
      const p = project(IRON_ISLE);
      const positions: Position[] = ['above', 'below', 'right', 'left'];
      const showingIsle = oreMarkers.some(m => m.nodes.some(isSilver));
      if (!showingIsle && labels.tryReserve(p.x, p.z, 11 * unit, 11 * unit)) icon(p, art.picks);
      label(p, IRON_ISLE.name, '#572960', size + 1, positions, showingIsle ? 23 : 12 * unit, 'nearby');
    }
    // 次要图标不能遮住已排好的桥名、村名和任务。
    const sites = [];
    for (const site of map.landmarks) {
      if (site.kind === 'outpost') sites.push({ site, draw: art.outpost });
      else if (zoom >= 1.6 && site.kind !== 'village') sites.push({ site, draw: site.kind === 'ruins' ? art.ruins : undefined });
    }
    if (zoom >= 1.6) {
      for (const site of map.sites?.objects ?? []) if (site.kind === 'campfire') sites.push({ site, draw: art.campfire });
      for (const site of map.expansion.discoveries) sites.push({ site, draw: undefined });
    }
    for (const { site, draw } of sites) {
      if (!draw) continue;
      const p = project(site);
      if (p.x < 0 || p.z < 0 || p.x > side || p.z > side) continue;
      if (labels.tryReserve(p.x, p.z, 9 * unit, 10 * unit)) icon(p, draw);
    }
    for (const m of MOUNTAINS) {
      const p = project(m);
      if (!label(p, m.name, '#52321b', size, ['below', 'above', 'center'], 9 * unit)) {
        label(p, m.name, '#52321b', size, ['below', 'above', 'left', 'right'], 21 * unit);
      }
    }
    for (const l of LAKES) label(project(l), l.name, '#174956');
    for (const v of villages) {
      label(project(habitatCenter(v, 'ghost', 14)), '11–20 级', '#4d301c', size, ['above', 'center', 'below'], 6 * unit);
      const north = project(habitatCenter(v, 'demon', 21));
      if (!label(north, '21–25 级', '#7b311f', size, ['above', 'below', 'center'], 14 * unit)) {
        label(north, '21–25 级', '#7b311f', size, ['left', 'right'], 36 * unit);
      }
      label(project(habitatCenter(v, 'demon', 26)), '26–30 级', '#7b311f', size, ['above', 'below', 'center'], 12 * unit);
    }
    for (const { site, draw } of sites) {
      label(project(site), site.name, draw === art.campfire ? '#8a371a' : '#50311b', size,
        draw ? ['above', 'below', 'left', 'right'] : ['center', 'above', 'below'], draw ? 12 * unit : 2);
    }
  }
  icon(rose, art.compass, roseScale);
  for (const marker of quests) {
    const home = marker.home ?? !!villageAt(villages, marker.x, marker.z);
    icon(project(marker), c => art.waypoint(c, home));
  }
  icon(self, c => { c.rotate(Math.PI - yaw); art.playerArrow(c); }, Math.max(.88, unit));
  ctx.restore();
}
