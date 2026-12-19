import { regionView } from './regionView';
import { bridgeDecks, SpaceProjection, type Point, type Rect, type Space } from '@mmo/shared';
import { mapFont } from '../mapFonts';

export function drawSpace(ctx: CanvasRenderingContext2D, s: Space, view: SpaceProjection,
    player?: Point, yaw = 0, destination?: Point) {
  const { side, scale } = view;
  const area = (rect: Rect, color: string) => {
    const p = view.project(rect);
    ctx.fillStyle = color;
    ctx.fillRect(p.x, p.z, rect.w * scale, rect.d * scale);
  };
  ctx.save();
  ctx.fillStyle = '#3b382d';
  ctx.fillRect(0, 0, side, side);
  if (s.geometry) {
    const p = view.project(s.bounds);
    ctx.drawImage(regionView(s).atlas, p.x, p.z, s.bounds.w * scale, s.bounds.d * scale);
  } else {
    area(s.bounds, '#abb680');
    area({ ...s.bounds, x: s.slope.start, w: s.slope.end - s.slope.start }, '#c4b272');
  }
  for (const r of s.blocks) area(r, r.kind === 'water' ? '#38788b' : r.kind === 'wall' ? '#72422a' : '#524b3c');
  for (const r of bridgeDecks(s)) area(r, '#ecd393');
  ctx.font = mapFont('hud', 14);
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  const used: Point[] = [];
  for (const place of s.places) {
    if (scale < .5 && s.encounters?.some(row => row.place === place.id)) continue;
    const p = view.project(place);
    if (p.x < 0 || p.z < 0 || p.x >= side || p.z >= side) continue;
    ctx.fillStyle = place.spawn ? '#fff4c8' : '#a8642b';
    ctx.strokeStyle = '#403120';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(p.x, p.z, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (!player || used.some(a => Math.abs(p.x - a.x) < 62 && Math.abs(p.z - a.z) < 22)) continue;
    ctx.lineWidth = 3;
    ctx.fillStyle = '#fff8dc';
    ctx.strokeText(place.label, p.x, p.z - 10); ctx.fillText(place.label, p.x, p.z - 10);
    used.push(p);
  }
  if (destination) {
    const d = view.project(destination);
    ctx.strokeStyle = '#a02b1d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(d.x, d.z, 7, 0, Math.PI * 2); ctx.stroke();
  }
  if (player) {
    const p = view.project(player);
    ctx.translate(p.x, p.z); ctx.rotate(Math.PI - yaw);
    ctx.fillStyle = '#fff2b4'; ctx.strokeStyle = '#362a19'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(7, 8); ctx.lineTo(0, 5); ctx.lineTo(-7, 8);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}
