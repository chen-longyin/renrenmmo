import { loadMapFont, mapFont } from './mapFonts';
import { drawSpace } from './world-extension/spaceMap';
import { MAP_SIZE, SpaceProjection, canStand, type ChestState, type GameMap, type Point, type WorldObject } from '@mmo/shared';
import type { QuestMarker } from './minimap';
import { ParchmentView, tintTerrain } from './parchmentAtlas';
import { oreMark, woodlandMark } from './worldMapArt';
import { paintMapLabels } from './worldMapLabels';
import { MINE_BADGE, mineGroupScale, resourceActive, type MineMarker, type ResourceFilter } from './mineMarkers';

const SIDE = 720;
const isTap = (start: Point, end: Point) => Math.hypot(end.x - start.x, end.z - start.z) <= 8;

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

function mapLegend() {
  const legend = document.createElement('div');
  legend.className = 'world-map-legend';
  legend.setAttribute('role', 'list');
  legend.setAttribute('aria-label', '地图图例');
  const title = document.createElement('strong');
  title.textContent = '图例';
  legend.append(title);
  const item = (name: string, draw: (ctx: CanvasRenderingContext2D) => void) => {
    const entry = document.createElement('span');
    entry.setAttribute('role', 'listitem');
    const icon = document.createElement('canvas');
    icon.width = icon.height = 48;
    icon.setAttribute('aria-hidden', 'true');
    const ctx = icon.getContext('2d');
    if (ctx) {
      ctx.translate(24, 24); ctx.scale(2, 2);
      ctx.lineJoin = 'round';
      draw(ctx);
    }
    entry.append(icon, name);
    legend.append(entry);
  };
  item('普通矿', ctx => oreMark(ctx, 'normal', true));
  item('富铁矿', ctx => oreMark(ctx, 'rich', true));
  item('精铁矿', ctx => oreMark(ctx, 'refined', true));
  item('矿群', ctx => oreMark(ctx, 'refined', true, true));
  item('伐木场', ctx => woodlandMark(ctx, 'timber', true));
  item('营火', ctx => woodlandMark(ctx, 'hearth', true));
  item('冷却中', ctx => oreMark(ctx, 'normal', false));
  return legend;
}

/** 拖动、缩放只操作纸面视口，只有点中单个资源图标才发起导航。 */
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
  destination?: Point;
  onDestination?: (target: Point) => boolean;
  private placeTap?: Point;
  private readonly places = document.createElement('select');
  private readonly title = document.createElement('strong');
  private readonly legend = mapLegend();
  onMine?: (object: WorldObject) => void;
  private filter: ResourceFilter = 'all';
  private readonly mineralFilter = document.createElement('button');
  private readonly forestFilter = document.createElement('button');
  private readonly note = document.createElement('p');
  private lastSecond = 0;
  private hitResource?: (tap: Point) => MineMarker | undefined;
  private tap?: { start: Point; marker: MineMarker };
  private mineStates = new Map<string, ChestState>();
  private clock = () => 0;
  setMines(states: ChestState[], clock: () => number) {
    for (const s of states) this.mineStates.set(s.id, s);
    this.clock = clock;
    this.draw();
  }
  private readonly pointers = new Map<number, Point>();
  private gestureBox?: DOMRect;

  constructor() {
    this.element.className = 'world-map game-panel';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', '世界地图');
    const header = document.createElement('div');
    header.className = 'world-map-header';
    const title = this.title; title.textContent = '七桥河谷';
    const close = mapButton('关闭世界地图', 'M5 5L19 19M5 19L19 5', () => this.onClose?.());
    const filter = this.mineralFilter, forest = this.forestFilter;
    filter.type = forest.type = 'button';
    filter.className = 'map-mine-filter';
    filter.setAttribute('aria-label', '切换矿脉显示');
    forest.className = 'map-forest-filter';
    forest.setAttribute('aria-label', '切换林木和营火显示');
    const cycle = (modes: ResourceFilter[]) => this.selectFilter(modes[modes.indexOf(this.filter) + 1] ?? 'all');
    filter.onclick = () => {
      if (!this.map?.space) return cycle(['mines', 'normal', 'rich', 'refined']);
      this.cancelGesture();
      const view = SpaceProjection.overview(this.map.space, SIDE);
      this.center = { ...view.center };
      this.scale = view.scale;
      this.draw();
    };
    forest.onclick = () => cycle(['timber', 'hearth']);
    this.selectFilter('all');
    const filters = document.createElement('div');
    filters.className = 'map-filters';
    filters.append(filter, forest);
    this.places.hidden = true;
    this.places.setAttribute('aria-label', '查看地点');
    this.places.onchange = () => {
      const place = this.map?.space?.places.find(p => p.id === this.places.value);
      if (place) this.focusPlace(place);
    };
    header.append(filters, title, this.places, close);
    new ResizeObserver(() => {
      if (this.gestureBox) this.checkGestureBox(this.canvas.getBoundingClientRect());
      this.draw();
    }).observe(this.canvas);
    this.canvas.setAttribute('aria-label', '可拖动查看世界地图，滚轮或双指缩放');
    const frame = document.createElement('div'); frame.className = 'world-map-frame';
    frame.append(this.canvas);
    const guide = document.createElement('div');
    guide.className = 'world-map-guide';
    this.note.className = 'world-map-note';
    guide.append(this.legend, this.note);
    const controls = document.createElement('div'); controls.className = 'world-map-controls';
    for (const [direction, label, path, action] of [
      ['left', '向左移动地图', 'M11 5L4 12 11 19M4 12H21', () => this.pan(-96, 0)],
      ['up', '向上移动地图', 'M5 11L12 4 19 11M12 4V21', () => this.pan(0, -96)],
      ['down', '向下移动地图', 'M5 13L12 20 19 13M12 20V3', () => this.pan(0, 96)],
      ['right', '向右移动地图', 'M13 5L20 12 13 19M20 12H3', () => this.pan(96, 0)],
      ['out', '缩小地图', 'M4 12H20', () => this.zoom(.8)],
      ['in', '放大地图', 'M4 12H20M12 4V20', () => this.zoom(1.25)],
      ['locate', '定位本人', 'M12 1V6M12 18V23M1 12H6M18 12H23M12 4A8 8 0 1 0 12.01 4M12 11V13',
        () => { if (this.map?.space) return this.focusPlace(this.player); this.center = { ...this.player }; this.clamp(); this.draw(); }],
    ] as const) {
      const button = mapButton(label, path, () => { this.cancelGesture(); action(); });
      button.className = `world-map-control-${direction}`;
      if (direction === 'locate') button.append('定位');
      controls.append(button);
    }
    const top = document.createElement('div');
    top.className = 'world-map-roller';
    this.element.append(top, header, frame, guide, controls, top.cloneNode());
    this.canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      const box = this.canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      this.checkGestureBox(box);
      this.gestureBox = box;
      event.preventDefault(); this.canvas.setPointerCapture(event.pointerId);
      const start = this.pointer(event, box);
      this.pointers.set(event.pointerId, start);
      this.placeTap = this.map?.space && this.pointers.size === 1 ? start : undefined;
      // 锁住按下那一帧的资源，角色移动或状态更新重绘时也不会点到旁边的图标。
      const k = this.canvas.clientWidth / SIDE;
      const marker = this.pointers.size === 1 && this.hitResource?.({ x: start.x * k, z: start.z * k });
      this.tap = marker ? { start, marker } : undefined;
    });
    this.canvas.addEventListener('pointermove', event => {
      const previous = this.pointers.get(event.pointerId);
      if (!previous) return;
      const box = this.canvas.getBoundingClientRect();
      if (!this.checkGestureBox(box)) return;
      const current = this.pointer(event, box);
      if (this.placeTap) {
        if (isTap(this.placeTap, current)) return;
        this.placeTap = undefined;
      }
      if (this.tap && !isTap(this.tap.start, current)) this.tap = undefined;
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
      if (!this.pointers.has(event.pointerId)) return;
      const box = this.canvas.getBoundingClientRect();
      if (!this.checkGestureBox(box)) return;
      this.pointers.delete(event.pointerId);
      if (!this.pointers.size) this.gestureBox = undefined;
      const tap = this.tap;
      this.tap = undefined;
      const click = this.placeTap;
      this.placeTap = undefined;
      if (this.map?.space) {
        if (!click || event.type !== 'pointerup' || !isTap(click, this.pointer(event, box))) return;
        const s = this.map.space;
        const target = new SpaceProjection(this.center, SIDE, this.scale).unproject(s, click);
        if (target && canStand(s, target.x, target.z) && this.onDestination?.(target)) this.onClose?.();
        else this.note.textContent = '无法前往该地点，请重新选择。';
        return;
      }
      // 浏览器可能合并移动事件，松开位置也必须在点按范围内。
      if (!tap || event.type !== 'pointerup' || !isTap(tap.start, this.pointer(event, box))) return;
      const { anchor, nodes } = tap.marker;
      if (nodes.length === 1) {
        this.onMine?.(nodes[0]);
      } else if (this.map) {
        this.center = { x: anchor.x, z: anchor.z };
        const side = this.canvas.clientWidth;
        const scale = mineGroupScale(tap.marker, side, this.scale * side / SIDE);
        this.scale = Math.min(8 * SIDE / this.map.size, scale * SIDE / side);
        this.clamp(); this.draw();
      }
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
    this.canvas.addEventListener('lostpointercapture', end);
    this.canvas.addEventListener('wheel', event => {
      event.preventDefault(); this.zoom(Math.exp(-event.deltaY * .001), this.pointer(event));
    }, { passive: false });
  }

  private selectFilter(filter: ResourceFilter) {
    this.cancelGesture();
    this.filter = filter;
    const titles = { all: '矿脉', mines: '全部矿', normal: '普通矿', rich: '富铁矿', refined: '精铁矿', timber: '矿脉', hearth: '矿脉' };
    const forest = filter === 'timber' || filter === 'hearth';
    this.mineralFilter.textContent = titles[filter];
    this.forestFilter.textContent = filter === 'timber' ? '林木' : filter === 'hearth' ? '营火' : '林场';
    this.mineralFilter.setAttribute('aria-pressed', String(!forest && filter !== 'all'));
    this.forestFilter.setAttribute('aria-pressed', String(forest));
    this.note.textContent = filter === 'hearth' ? '灰色火塘可点火，橙色营火可休息' :
      '数字为可采数量，点数字放大，点单个图标导航';
    this.draw();
  }

  get open(): boolean { return !this.element.hidden; }

  /** 面板常驻，退回选角后不再持有上一局的几何、图集和服务器时钟。 */
  clearMap(): void {
    this.hide();
    this.map = this.atlas = this.view = null;
    this.questMarkers = [];
    this.mineStates.clear();
    this.filter = 'all';
    this.clock = () => 0;
    this.destination = this.placeTap = this.tap = undefined;
    this.places.replaceChildren();
  }

  setMap(map: GameMap, atlas: HTMLCanvasElement | null): void {
    this.mineStates.clear();
    this.cancelGesture();
    this.hitResource = undefined;
    this.destination = undefined;
    this.places.replaceChildren();
    this.places.hidden = !map.space;
    this.forestFilter.hidden = this.title.hidden = this.legend.hidden = !!map.space;
    if (map.space) {
      this.mineralFilter.textContent = '全图';
      this.mineralFilter.setAttribute('aria-label', '显示全图');
      this.mineralFilter.removeAttribute('aria-pressed');
      this.places.append(new Option('查看地点', ''), ...map.space.places.map(p => new Option(p.label, p.id)));
    } else {
      this.mineralFilter.setAttribute('aria-label', '切换矿脉显示');
    }
    this.map = map; this.atlas = atlas; this.view = null;
    this.center = { x: map.size / 2, z: map.size / 2 };
    this.scale = SIDE / map.size;
    this.draw();
  }

  setQuestMarkers(markers: readonly QuestMarker[]): void { this.questMarkers = markers; if (this.open) this.draw(); }

  setPlayer(x: number, z: number, yaw: number): void {
    if (x === this.player.x && z === this.player.z && yaw === this.yaw &&
      (!this.open || this.lastSecond === Math.floor(this.clock() / 1000))) return;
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
    if (this.map.space) {
      this.element.hidden = false;
      this.focusPlace(this.player);
      queueMicrotask(() => this.draw());
      return;
    }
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
    this.selectFilter('all');
    this.element.hidden = false;
    this.center = { x: this.map.size / 2, z: this.map.size / 2 };
    this.scale = SIDE / this.map.size;
    // HUD 在 show 返回后才显示父面板。同一帧内关掉再打开不会触发尺寸变化。
    queueMicrotask(() => this.draw());
  }

  hide(): void {
    this.element.hidden = true;
    this.cancelGesture();
    this.hitResource = undefined;
  }

  private cancelGesture(): void {
    this.pointers.clear();
    this.gestureBox = undefined;
    this.tap = this.placeTap = undefined;
  }

  // 转屏时可能先收到松手、再收到尺寸通知，不能用新画布解释旧触点。
  private checkGestureBox(box: DOMRect): boolean {
    const old = this.gestureBox;
    if (!old || (old.x === box.x && old.y === box.y && old.width === box.width && old.height === box.height)) return true;
    this.cancelGesture();
    return false;
  }

  private pointer(event: MouseEvent, box = this.canvas.getBoundingClientRect()): Point {
    return { x: (event.clientX - box.left) * SIDE / box.width,
      z: (event.clientY - box.top) * SIDE / box.height };
  }

  private focusPlace(p: Point) {
    this.cancelGesture();
    this.center = { x: p.x, z: p.z };
    this.scale = SIDE / 90;
    this.places.value = '';
    this.note.textContent = '点击地图前往，移动键可停止导航。';
    this.clamp();
    this.draw();
  }

  private pan(x: number, z: number): void { this.center.x += x; this.center.z += z; this.clamp(); this.draw(); }

  private zoom(factor: number, focus: Point = { x: SIDE / 2, z: SIDE / 2 }): void {
    this.tap = undefined;
    this.placeTap = undefined;
    this.adjustZoom(factor, focus);
    this.clamp(); this.draw();
  }

  private adjustZoom(factor: number, focus: Point) {
    if (!this.map) return;
    const beforeX = this.center.x + (focus.x - SIDE / 2) / this.scale;
    const beforeZ = this.center.z + (focus.z - SIDE / 2) / this.scale;
    this.scale = this.map.space ?
      Math.max(SpaceProjection.overview(this.map.space, SIDE).scale, Math.min(SIDE / 32, this.scale * factor)) :
      Math.max(SIDE / this.map.size, Math.min(SIDE * 8 / this.map.size, this.scale * factor));
    this.center.x = beforeX - (focus.x - SIDE / 2) / this.scale;
    this.center.z = beforeZ - (focus.z - SIDE / 2) / this.scale;
  }

  private clamp(): void {
    if (!this.map) return;
    if (this.map.space) {
      this.center = new SpaceProjection(this.center, SIDE, this.scale).clamp(this.map.space);
      return;
    }
    const half = SIDE / (2 * this.scale);
    this.center.x = Math.max(half, Math.min(this.map.size - half, this.center.x));
    this.center.z = Math.max(half, Math.min(this.map.size - half, this.center.z));
  }

  private draw(): void {
    const { ctx, map, atlas } = this;
    if (!this.open || !ctx || !map) return;
    const side = this.canvas.clientWidth;
    if (!side) return;
    // 手势使用固定逻辑尺寸，文字按屏幕像素排版，二倍采样保证细线清晰。
    const resolution = Math.min(side * 2, 1440);
    if (this.canvas.width !== resolution) this.canvas.width = this.canvas.height = resolution;
    if (map.space) {
      ctx.setTransform(resolution / side, 0, 0, resolution / side, 0, 0);
      const view = new SpaceProjection(this.center, side, this.scale * side / SIDE);
      drawSpace(ctx, map.space, view, this.player, this.yaw, this.destination);
      return;
    }
    if (!atlas) return;
    const scale = this.scale * side / SIDE;
    this.view ??= new ParchmentView(map, atlas);
    ctx.resetTransform();
    ctx.clearRect(0, 0, resolution, resolution);
    this.view.draw(ctx, resolution, this.center, this.scale * resolution / SIDE);
    ctx.setTransform(resolution / side, 0, 0, resolution / side, 0, 0);
    const { markers, labels, hitResource } = paintMapLabels(ctx, map, side, scale, this.center, this.player, this.yaw, this.questMarkers, this.filter);
    this.hitResource = hitResource;
    const now = this.clock();
    this.lastSecond = Math.floor(now / 1000);
    if (!markers.length) return;
    ctx.save(); ctx.textAlign = 'center'; ctx.lineWidth = 2; ctx.font = mapFont('hud', 11);
    ctx.lineJoin = 'round';
    // 先画引线，再画图标。偏移可能在任意方向，靠近人物的一端留出箭头的位置。
    ctx.lineWidth = 1.2; ctx.strokeStyle = '#643c28b5';
    for (const { x, z, anchor } of markers) {
      const dx = side / 2 + (anchor.x - this.center.x) * scale - x;
      const dz = side / 2 + (anchor.z - this.center.z) * scale - z;
      const length = Math.hypot(dx, dz);
      if (length <= 11) continue;
      ctx.beginPath(); ctx.moveTo(x, z);
      ctx.lineTo(x + dx * (1 - 11 / length), z + dz * (1 - 11 / length)); ctx.stroke();
    }
    ctx.lineWidth = 2;
    for (const marker of markers) {
      const { x, z, nodes } = marker;
      const node = nodes[0], group = nodes.length > 1;
      const available = nodes.filter(n => resourceActive(n, this.mineStates.get(n.id), now)).length;
      ctx.save();
      ctx.translate(x, z);
      if (marker.iconScale) ctx.scale(marker.iconScale, marker.iconScale);
      if (node.kind === 'timber' || node.kind === 'hearth') woodlandMark(ctx, node.kind, !!available);
      else if (node.mine) oreMark(ctx, node.mine, !!available, group);
      if (group) {
        ctx.fillStyle = available ? '#ffedbf' : '#d7d4d1';
        ctx.strokeStyle = '#412614'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(MINE_BADGE.x, MINE_BADGE.z, MINE_BADGE.radius, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#321b0d'; ctx.fillText(String(available), MINE_BADGE.x, MINE_BADGE.z + 4);
      }
      ctx.restore();
      const state = this.mineStates.get(node.id);
      if (group || state?.phase !== 'cooldown' || state.until <= now || (!node.mine && scale < 2.5)) continue;
      const seconds = Math.ceil((state.until - now) / 1000);
      const left = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
      const at = labels.place(marker, ctx.measureText(left).width, 11, ['above', 'below', 'left', 'right'], 13, 'nearby');
      if (!at) continue;
      ctx.fillStyle = '#fff3d3'; ctx.strokeStyle = '#302316';
      ctx.strokeText(left, at.x, at.z + 4); ctx.fillText(left, at.x, at.z + 4);
    }
    ctx.restore();
  }
}
