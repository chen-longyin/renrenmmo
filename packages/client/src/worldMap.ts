import { loadMapFont } from './mapFonts';
import { MAP_SIZE, type GameMap, type Point } from '@mmo/shared';
import type { QuestMarker } from './minimap';
import { ParchmentView, tintTerrain } from './parchmentAtlas';
import { paintMapLabels } from './worldMapLabels';

const SIDE = 720;

function mapButton(label: string, path: string, click: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.title = label;
  button.onclick = click;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  button.append(svg);
  return button;
}

/** 全图手势只操作纸面视口。移动和寻路仍由游戏画面发起。 */
export class WorldMapPanel {
  readonly element = document.createElement('section');
  readonly canvas = document.createElement('canvas');
  onClose: (() => void) | null = null;
  private map: GameMap | null = null;
  private atlas: HTMLCanvasElement | null = null;
  private view: ParchmentView | null = null;
  private readonly ctx = this.canvas.getContext('2d');
  private questMarkers: readonly QuestMarker[] = [];
  private player: Point = { x: MAP_SIZE / 2, z: MAP_SIZE / 2 };
  private yaw = 0;
  private lastPlayerPaint = 0;
  private center: Point = { x: MAP_SIZE / 2, z: MAP_SIZE / 2 };
  private scale = 1;
  onMine?: (object: import('@mmo/shared').WorldObject) => void;
  private mineMode = 0;
  private tap?: Point;
  private mineStates = new Map<string, import('@mmo/shared').ChestState>();
  private clock = () => 0;
  setMines(states: import('@mmo/shared').ChestState[], clock: () => number) {
    for (const s of states) this.mineStates.set(s.id, s);
    this.clock = clock;
    this.draw();
  }
  private get mines() {
    return this.map?.sites?.objects.filter(o => o.mine && (this.mineMode === 1 ||
      (this.mineMode === 2 && o.mine === 'normal') || (this.mineMode === 3 && o.mine === 'rich'))) ?? [];
  }
  private readonly pointers = new Map<number, Point>();

  constructor() {
    this.element.className = 'world-map game-panel';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', '世界地图');
    const header = document.createElement('div');
    header.className = 'world-map-header';
    const title = document.createElement('strong'); title.textContent = '七桥河谷';
    const close = mapButton('关闭世界地图', 'M5 5L19 19M5 19L19 5', () => this.onClose?.());
    const filter = document.createElement('button');
    filter.type = 'button'; filter.className = 'map-mine-filter';
    filter.setAttribute('aria-label', '切换矿脉显示');
    const names = ['矿脉', '全部矿', '普通矿', '富矿'];
    filter.textContent = names[0];
    filter.onclick = () => {
      this.mineMode = (this.mineMode + 1) % names.length;
      filter.textContent = names[this.mineMode];
      filter.setAttribute('aria-pressed', String(!!this.mineMode));
      note.textContent = this.mineMode ? '轻点矿脉导航 · 青色个人矿 · 金色共享矿 · 灰色冷却中' :
        '虚线内为新手区，放大可查看营火和野外景点。';
      this.draw();
    };
    header.append(filter, title, close);
    new ResizeObserver(() => this.draw()).observe(this.canvas);
    this.canvas.setAttribute('aria-label', '可拖动查看世界地图，滚轮或双指缩放');
    const frame = document.createElement('div'); frame.className = 'world-map-frame';
    frame.append(this.canvas);
    const note = document.createElement('p');
    note.className = 'world-map-note';
    note.textContent = '虚线内为新手区，放大可查看营火和野外景点。';
    const controls = document.createElement('div'); controls.className = 'world-map-controls';
    for (const [direction, label, path, action] of [
      ['left', '向左移动地图', 'M11 5L4 12 11 19M4 12H21', () => this.pan(-96, 0)],
      ['up', '向上移动地图', 'M5 11L12 4 19 11M12 4V21', () => this.pan(0, -96)],
      ['down', '向下移动地图', 'M5 13L12 20 19 13M12 20V3', () => this.pan(0, 96)],
      ['right', '向右移动地图', 'M13 5L20 12 13 19M20 12H3', () => this.pan(96, 0)],
      ['out', '缩小地图', 'M4 12H20', () => this.zoom(.8)],
      ['in', '放大地图', 'M4 12H20M12 4V20', () => this.zoom(1.25)],
      ['locate', '定位本人', 'M12 1V6M12 18V23M1 12H6M18 12H23M12 4A8 8 0 1 0 12.01 4M12 11V13',
        () => { this.center = { ...this.player }; this.clamp(); this.draw(); }],
    ] as const) {
      const button = mapButton(label, path, action);
      button.className = `world-map-control-${direction}`;
      if (direction === 'locate') button.append('定位');
      controls.append(button);
    }
    const top = document.createElement('div');
    top.className = 'world-map-roller';
    this.element.append(top, header, frame, note, controls, top.cloneNode());
    this.canvas.addEventListener('pointerdown', event => {
      event.preventDefault(); this.canvas.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, this.pointer(event));
      this.tap = this.pointers.size === 1 ? this.pointer(event) : undefined;
    });
    this.canvas.addEventListener('pointermove', event => {
      const previous = this.pointers.get(event.pointerId);
      if (!previous) return;
      const current = this.pointer(event);
      if (this.tap && Math.hypot(current.x-this.tap.x,current.z-this.tap.z) > 8) this.tap = undefined;
      this.pointers.set(event.pointerId, current);
      if (this.pointers.size === 1) {
        this.center.x -= (current.x - previous.x) / this.scale;
        this.center.z -= (current.z - previous.z) / this.scale;
      } else if (this.pointers.size === 2) {
        // 每次只移动一个触点。绕旧中点缩放，再按新比例移到新中点。
        const [a, b] = this.pointers.values();
        const other = a === current ? b : a;
        const before = Math.hypot(previous.x - other.x, previous.z - other.z);
        const distance = Math.hypot(current.x - other.x, current.z - other.z);
        if (before) this.adjustZoom(distance / before, {
          x: (previous.x + other.x) / 2, z: (previous.z + other.z) / 2,
        });
        this.center.x -= (current.x - previous.x) / (2 * this.scale);
        this.center.z -= (current.z - previous.z) / (2 * this.scale);
      }
      this.clamp(); this.draw();
    });
    const end = (event: PointerEvent) => {
      const tap = this.tap;
      this.tap = undefined;
      if (!this.pointers.delete(event.pointerId) || !tap || event.type !== 'pointerup' || !this.mineMode) return;
      const distance = (p: Point) => Math.hypot(tap.x - SIDE / 2 - (p.x - this.center.x) * this.scale,
        tap.z - SIDE / 2 - (p.z - this.center.z) * this.scale);
      const nearest = this.mines.sort((a,b) => distance(a) - distance(b))[0];
      if (nearest && distance(nearest) <= 16 * SIDE / this.canvas.clientWidth) this.onMine?.(nearest);
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
    this.canvas.addEventListener('wheel', event => {
      event.preventDefault(); this.zoom(Math.exp(-event.deltaY * .001), this.pointer(event));
    }, { passive: false });
  }

  get open(): boolean { return !this.element.hidden; }

  setMap(map: GameMap, atlas: HTMLCanvasElement | null): void {
    this.mineStates.clear();
    this.map = map; this.atlas = atlas; this.view = null;
    this.center = { x: map.size / 2, z: map.size / 2 };
    this.scale = SIDE / map.size;
    this.draw();
  }

  setQuestMarkers(markers: readonly QuestMarker[]): void { this.questMarkers = markers; if (this.open) this.draw(); }

  setPlayer(x: number, z: number, yaw: number): void {
    if ((!this.mineMode || !this.open) && x === this.player.x && z === this.player.z && yaw === this.yaw) return;
    this.player = { x, z }; this.yaw = yaw;
    if (!this.open) return;
    const now = performance.now();
    if (now - this.lastPlayerPaint >= 100) { this.lastPlayerPaint = now; this.draw(); }
  }

  private fontRequested = false;

  show(): void {
    if (!this.map) return;
    if (!this.fontRequested) {
      this.fontRequested = true;
      loadMapFont('display', () => this.draw());
    }
    // 不支持 Worker 离屏绘制时，只在第一次打开全图时补画。
    if (!this.atlas) {
      const atlas = document.createElement('canvas');
      atlas.width = atlas.height = this.map.size;
      const ctx = atlas.getContext('2d');
      if (!ctx) return;
      const pixels = ctx.createImageData(this.map.size, this.map.size);
      tintTerrain(this.map, pixels.data);
      ctx.putImageData(pixels, 0, 0);
      this.atlas = atlas;
    }
    this.element.hidden = false;
    this.center = { x: this.map.size / 2, z: this.map.size / 2 };
    this.scale = SIDE / this.map.size;
    // HUD 在 show 返回后才显示父面板。同一帧内关掉再打开不会触发尺寸变化。
    queueMicrotask(() => this.draw());
  }

  hide(): void { this.element.hidden = true; this.pointers.clear(); }

  private pointer(event: MouseEvent): Point {
    const box = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - box.left) * SIDE / box.width,
      z: (event.clientY - box.top) * SIDE / box.height };
  }

  private pan(x: number, z: number): void { this.center.x += x; this.center.z += z; this.clamp(); this.draw(); }

  private zoom(factor: number, focus: Point = { x: SIDE / 2, z: SIDE / 2 }): void {
    this.adjustZoom(factor, focus);
    this.clamp(); this.draw();
  }

  private adjustZoom(factor: number, focus: Point) {
    if (!this.map) return;
    const beforeX = this.center.x + (focus.x - SIDE / 2) / this.scale;
    const beforeZ = this.center.z + (focus.z - SIDE / 2) / this.scale;
    this.scale = Math.max(SIDE / this.map.size, Math.min(SIDE * 8 / this.map.size, this.scale * factor));
    this.center.x = beforeX - (focus.x - SIDE / 2) / this.scale;
    this.center.z = beforeZ - (focus.z - SIDE / 2) / this.scale;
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
    const side = this.canvas.clientWidth;
    if (!side) return;
    // 手势使用固定逻辑尺寸，文字按屏幕像素排版，二倍采样保证细线清晰。
    const resolution = Math.min(side * 2, 1440);
    if (this.canvas.width !== resolution) this.canvas.width = this.canvas.height = resolution;
    const scale = this.scale * side / SIDE;
    this.view ??= new ParchmentView(map, atlas);
    ctx.resetTransform();
    ctx.clearRect(0, 0, resolution, resolution);
    this.view.draw(ctx, resolution, this.center, this.scale * resolution / SIDE);
    ctx.setTransform(resolution / side, 0, 0, resolution / side, 0, 0);
    paintMapLabels(ctx, map, side, scale, this.center, this.player, this.yaw, this.questMarkers);
    if (!this.mineMode) return;
    const now = this.clock();
    ctx.save(); ctx.textAlign = 'center'; ctx.lineWidth = 2; ctx.font = 'bold 11px sans-serif';
    for (const node of this.mines) {
      const state = this.mineStates.get(node.id);
      const x = side / 2 + (node.x - this.center.x) * scale, y = side / 2 + (node.z - this.center.z) * scale;
      const seconds = state ? Math.ceil((state.until - now) / 1000) : 0;
      const rich = node.mine === 'rich', r = rich ? 9 : 7;
      ctx.beginPath(); ctx.moveTo(x, y-r); ctx.lineTo(x+r*.82,y); ctx.lineTo(x,y+r); ctx.lineTo(x-r*.82,y); ctx.closePath();
      ctx.strokeStyle = '#302316'; ctx.fillStyle = seconds > 0 ? '#979388' : rich ? '#ffcb44' : '#54e1df';
      ctx.fill(); ctx.stroke();
      if (seconds > 0 && state?.phase === 'cooldown') {
        const left = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0');
        ctx.fillStyle = '#fff3d3'; ctx.strokeText(left,x,y-9); ctx.fillText(left,x,y-9);
      }
    }
    ctx.restore();
  }
}
