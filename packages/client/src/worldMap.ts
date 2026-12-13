import { bridgeCenter, habitatCenter, LAKES, MOUNTAINS, villagePositions } from '@mmo/shared';
import type { GameMap, Point } from '@mmo/shared';
import type { QuestMarker } from './minimap';

const SIDE = 720;

/** 全图只绘制已有地形底图；移动和寻路仍由游戏画面发起。 */
export class WorldMapPanel {
  readonly element = document.createElement('section');
  readonly canvas = document.createElement('canvas');
  onClose: (() => void) | null = null;
  private map: GameMap | null = null;
  private atlas: HTMLCanvasElement | ImageBitmap | null = null;
  private readonly ctx = this.canvas.getContext('2d');
  private questMarkers: readonly QuestMarker[] = [];
  private player: Point = { x: 512, z: 512 };
  private yaw = 0;
  private lastPlayerPaint = 0;
  private center: Point = { x: 512, z: 512 };
  private scale = 1;
  private readonly pointers = new Map<number, Point>();
  private lastPinch = 0;
  private lastMid: Point | null = null;

  constructor() {
    this.element.className = 'world-map game-panel';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', '世界地图');
    const header = document.createElement('div');
    header.className = 'world-map-header';
    const title = document.createElement('strong'); title.textContent = '人人大陆 · 世界地图';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = '×';
    close.setAttribute('aria-label', '关闭世界地图'); close.onclick = () => this.onClose?.();
    header.append(title, close);
    this.canvas.width = this.canvas.height = SIDE;
    this.canvas.setAttribute('aria-label', '可拖动查看世界地图，滚轮或双指缩放');
    const frame = document.createElement('div'); frame.className = 'world-map-frame';
    frame.append(this.canvas);
    const note = document.createElement('p');
    note.className = 'world-map-note';
    note.textContent = '方框标出两岸新手区。放大可查看营地和野外景点。';
    const controls = document.createElement('div'); controls.className = 'world-map-controls';
    for (const [label, direction, action] of [
      ['◀', 'left', () => this.pan(-96, 0)], ['▲', 'up', () => this.pan(0, -96)],
      ['▼', 'down', () => this.pan(0, 96)], ['▶', 'right', () => this.pan(96, 0)],
      ['－', 'out', () => this.zoom(.8)], ['＋', 'in', () => this.zoom(1.25)],
      ['定位', 'locate', () => { this.center = { ...this.player }; this.clamp(); this.draw(); }],
    ] as const) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
      button.className = `world-map-control-${direction}`;
      button.setAttribute('aria-label', label === '＋' ? '放大地图' : label === '－' ? '缩小地图' : label === '定位' ? '定位本人' : `地图${label}移动`);
      button.onclick = action; controls.append(button);
    }
    this.element.append(header, frame, note, controls);
    this.canvas.addEventListener('pointerdown', event => {
      event.preventDefault(); this.canvas.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, this.pointer(event));
      this.lastPinch = 0; this.lastMid = null;
    });
    this.canvas.addEventListener('pointermove', event => {
      const previous = this.pointers.get(event.pointerId);
      if (!previous) return;
      const current = this.pointer(event);
      this.pointers.set(event.pointerId, current);
      if (this.pointers.size === 1) {
        this.center.x -= (current.x - previous.x) / this.scale;
        this.center.z -= (current.z - previous.z) / this.scale;
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const distance = Math.hypot(a.x - b.x, a.z - b.z);
        const midpoint = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
        if (this.lastPinch) this.zoom(distance / this.lastPinch, midpoint);
        if (this.lastMid) {
          this.center.x -= (midpoint.x - this.lastMid.x) / this.scale;
          this.center.z -= (midpoint.z - this.lastMid.z) / this.scale;
        }
        this.lastPinch = distance; this.lastMid = midpoint;
      }
      this.clamp(); this.draw();
    });
    const end = (event: PointerEvent) => { this.pointers.delete(event.pointerId); this.lastPinch = 0; this.lastMid = null; };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
    this.canvas.addEventListener('wheel', event => {
      event.preventDefault(); this.zoom(Math.exp(-event.deltaY * .001), this.pointer(event));
    }, { passive: false });
  }

  get open(): boolean { return !this.element.hidden; }

  setMap(map: GameMap, atlas: HTMLCanvasElement | ImageBitmap | null): void {
    this.map = map; this.atlas = atlas;
    this.center = { x: map.size / 2, z: map.size / 2 };
    this.scale = SIDE / map.size;
    this.draw();
  }

  setQuestMarkers(markers: readonly QuestMarker[]): void { this.questMarkers = markers; if (this.open) this.draw(); }

  setPlayer(x: number, z: number, yaw: number): void {
    if (x === this.player.x && z === this.player.z && yaw === this.yaw) return;
    this.player = { x, z }; this.yaw = yaw;
    if (!this.open) return;
    const now = performance.now();
    if (now - this.lastPlayerPaint >= 100) { this.lastPlayerPaint = now; this.draw(); }
  }

  show(): void {
    if (!this.map || !this.atlas) return;
    this.element.hidden = false;
    this.center = { x: this.map.size / 2, z: this.map.size / 2 };
    this.scale = SIDE / this.map.size;
    this.draw();
  }

  hide(): void { this.element.hidden = true; this.pointers.clear(); }

  private pointer(event: MouseEvent): Point {
    const box = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - box.left) * SIDE / box.width,
      z: (event.clientY - box.top) * SIDE / box.height };
  }

  private pan(x: number, z: number): void { this.center.x += x; this.center.z += z; this.clamp(); this.draw(); }

  private zoom(factor: number, focus: Point = { x: SIDE / 2, z: SIDE / 2 }): void {
    if (!this.map) return;
    const beforeX = this.center.x + (focus.x - SIDE / 2) / this.scale;
    const beforeZ = this.center.z + (focus.z - SIDE / 2) / this.scale;
    this.scale = Math.max(SIDE / this.map.size, Math.min(SIDE * 8 / this.map.size, this.scale * factor));
    this.center.x = beforeX - (focus.x - SIDE / 2) / this.scale;
    this.center.z = beforeZ - (focus.z - SIDE / 2) / this.scale;
    this.clamp(); this.draw();
  }

  private clamp(): void {
    if (!this.map) return;
    const half = SIDE / (2 * this.scale);
    this.center.x = Math.max(half, Math.min(this.map.size - half, this.center.x));
    this.center.z = Math.max(half, Math.min(this.map.size - half, this.center.z));
  }

  private draw(): void {
    const { ctx, map, atlas } = this;
    if (!this.open || !ctx || !map || !atlas) return;
    const sx = (x: number) => SIDE / 2 + (x - this.center.x) * this.scale;
    const sz = (z: number) => SIDE / 2 + (z - this.center.z) * this.scale;
    ctx.clearRect(0, 0, SIDE, SIDE);
    ctx.fillStyle = '#e7d3a5'; ctx.fillRect(0, 0, SIDE, SIDE);
    ctx.drawImage(atlas, sx(0), sz(0), map.size * this.scale, map.size * this.scale);
    ctx.fillStyle = '#e8c89340'; ctx.fillRect(0, 0, SIDE, SIDE);
    ctx.strokeStyle = '#583d202c'; ctx.lineWidth = 1; ctx.setLineDash([3, 7]);
    ctx.beginPath();
    for (let world = 128; world < map.size; world += 128) {
      ctx.moveTo(sx(world), 0); ctx.lineTo(sx(world), SIDE);
      ctx.moveTo(0, sz(world)); ctx.lineTo(SIDE, sz(world));
    }
    ctx.stroke(); ctx.setLineDash([]);
    const expansion = map.expansion;
    if (expansion) {
      const labels: { x: number; z: number; half: number }[] = [];
      const label = (p: Point, text: string, color = '#42301c', dy = 0, size = 16) => {
        const x = sx(p.x), z = sz(p.z) + dy;
        if (x < 0 || x > SIDE || z < 8 || z > SIDE - 8) return;
        ctx.font = `bold ${size}px sans-serif`;
        const half = ctx.measureText(text).width / 2 + 5;
        if (labels.some(other => Math.abs(other.x - x) < half + other.half && Math.abs(other.z - z) < 22)) return;
        labels.push({ x, z, half });
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        ctx.lineWidth = 4; ctx.strokeStyle = '#fff0cced'; ctx.strokeText(text, x, z);
        ctx.fillStyle = color; ctx.fillText(text, x, z);
      };
      ctx.save();
      for (const { x, z, w, d, faction } of expansion.starters) {
        ctx.fillStyle = faction === 'stonewatch' ? '#ffca671d' : '#47e0e021';
        ctx.strokeStyle = faction === 'stonewatch' ? '#93592c' : '#295b5d';
        ctx.lineWidth = 2; ctx.setLineDash([7, 4]);
        ctx.fillRect(sx(x), sz(z), w * this.scale, d * this.scale);
        ctx.strokeRect(sx(x), sz(z), w * this.scale, d * this.scale);
      }
      ctx.setLineDash([]);
      for (const bridge of map.bridges) {
        const p = bridgeCenter(bridge);
        const icon = bridge.id === 'north2' ? ' · 物资' : bridge.id === 'south3' ? ' · 巨龙' : '';
        ctx.fillStyle = '#633c25';
        ctx.fillRect(sx(p.x) - 8, sz(p.z) - 2, 16, 4);
        label(p, bridge.name + icon, icon ? '#932f1d' : '#4e2c1c', -16, 18);
      }
      for (const v of villagePositions(map.size)) {
        label(v, v.name + ' 1–10', v.faction === 'stonewatch' ? '#803d13' : '#0a5158', -20, 18);
        label(habitatCenter(v, 'ghost', 14), '11–20 级');
        label(habitatCenter(v, 'demon', 21), '21–25 级', '#78321e', -22);
        label(habitatCenter(v, 'demon', 26), '26–30 级', '#78321e', -18);
      }
      for (const mountain of MOUNTAINS) label(mountain, mountain.name);
      for (const lake of LAKES) label(lake, lake.name, '#154962');
      for (const site of map.landmarks) {
        if (site.kind === 'outpost' || (this.scale >= 1.1 && site.kind !== 'village')) label(site, site.name, '#573721', -12);
      }
      if (this.scale >= 1.1) {
        for (const camp of map.sites?.objects ?? []) if (camp.kind === 'campfire') label(camp, camp.name, '#893d1b', 12, 14);
        for (const site of expansion.discoveries) label(site, site.name, '#5c4023', -10, 14);
      }
      ctx.restore();
    }
    for (const marker of this.questMarkers) {
      ctx.fillStyle = marker.home ? '#22766f' : '#ae5d2c';
      ctx.beginPath(); ctx.arc(sx(marker.x), sz(marker.z), 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.save(); ctx.translate(sx(this.player.x), sz(this.player.z)); ctx.rotate(Math.PI - this.yaw);
    ctx.fillStyle = '#a02e26'; ctx.strokeStyle = '#fff3d0'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(7, 7); ctx.lineTo(0, 3); ctx.lineTo(-7, 7); ctx.closePath();
    ctx.fill(); ctx.stroke(); ctx.restore();
    ctx.save(); ctx.translate(SIDE - 36, 38);
    ctx.fillStyle = '#f5e3bbdf'; ctx.strokeStyle = '#6d502b'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, 0, 23, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#654528'; ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(6, 9); ctx.lineTo(0, 4); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#b99866'; ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(-6, 9); ctx.lineTo(0, 4); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#4b321d'; ctx.font = 'bold 12px serif'; ctx.textAlign = 'center'; ctx.fillText('北', 0, -26);
    ctx.restore();
  }
}
