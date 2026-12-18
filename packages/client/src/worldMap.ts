import { loadMapFont, mapFont } from './mapFonts';
import { MAP_SIZE, type ChestState, type GameMap, type Point, type WorldObject } from '@mmo/shared';
import type { QuestMarker } from './minimap';
import { ParchmentView, tintTerrain } from './parchmentAtlas';
import { picks, woodlandMark } from './worldMapArt';
import { paintMapLabels } from './worldMapLabels';
import { hitMineMarker, isSilver, layoutMineMarkers, MINE_BADGE, mineGroupScale, type MineMarker } from './mineMarkers';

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
  onMine?: (object: WorldObject) => void;
  private mineMode = 0;
  private markers: MineMarker[] = [];
  private tap?: { start: Point; marker: MineMarker };
  private mineStates = new Map<string, ChestState>();
  private clock = () => 0;
  setMines(states: ChestState[], clock: () => number) {
    for (const s of states) this.mineStates.set(s.id, s);
    this.clock = clock;
    this.draw();
  }
  private get mines() {
    if (this.mineMode>=5) return this.map?.sites?.objects.filter(o=>o.kind===(this.mineMode===5 ? 'timber':'hearth'))??[];
    return this.map?.sites?.objects.filter(o => o.mine && (this.mineMode === 1 ||
      (this.mineMode === 2 && o.mine === 'normal') || (this.mineMode === 3 && o.mine === 'rich') ||
      (this.mineMode === 4 && isSilver(o)))) ?? [];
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
    const names = ['矿脉', '全部矿', '普通矿', '富矿', '精铁矿'];
    const forest=document.createElement('button');
    forest.type='button'; forest.className='map-forest-filter';
    forest.setAttribute('aria-label','切换林木和营火显示');
    const resourceMode=(mode:number)=>{
      this.tap=undefined;
      this.mineMode=mode;
      filter.textContent=names[mode]??names[0];
      forest.textContent=mode===5 ? '林木' : mode===6 ? '营火' : '林场';
      filter.setAttribute('aria-pressed',String(mode>0 && mode<5));
      forest.setAttribute('aria-pressed',String(mode>=5));
      note.textContent = mode===5 ? '点树群放大，点单树导航，灰色为树桩\n再点「林木」查找野外营火' :
        mode===6 ? '点营火导航，灰色火塘可劈柴、点火\n橙色营火可休息，双方共用' :
        mode ? '点双镐放大，点单矿导航\n青色普通　金色富矿　紫色精铁　灰色冷却' :
        '虚线内为新手区，放大可查看营火和野外景点。';
      this.draw();
    };
    filter.textContent=names[0]; forest.textContent='林场';
    filter.onclick=()=>resourceMode(this.mineMode>=5 ? 1 : (this.mineMode+1)%names.length);
    forest.onclick=()=>resourceMode(this.mineMode===5 ? 6 : this.mineMode===6 ? 0 : 5);
    const filters=document.createElement('div');
    filters.className='map-filters';
    filters.append(filter,forest);
    header.append(filters, title, close);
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
      const start = this.pointer(event);
      this.pointers.set(event.pointerId, start);
      // 按下时就取屏幕上那一帧的矿点，角色移动或状态更新重绘时也不会点到旁边的矿。
      const k = this.canvas.clientWidth / SIDE;
      const marker = this.pointers.size === 1 && hitMineMarker(this.markers, { x: start.x * k, z: start.z * k });
      this.tap = marker ? { start, marker } : undefined;
    });
    this.canvas.addEventListener('pointermove', event => {
      const previous = this.pointers.get(event.pointerId);
      if (!previous) return;
      const current = this.pointer(event);
      if (this.tap && Math.hypot(current.x - this.tap.start.x, current.z - this.tap.start.z) > 8) this.tap = undefined;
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
    this.canvas.addEventListener('wheel', event => {
      event.preventDefault(); this.zoom(Math.exp(-event.deltaY * .001), this.pointer(event));
    }, { passive: false });
  }

  get open(): boolean { return !this.element.hidden; }

  setMap(map: GameMap, atlas: HTMLCanvasElement | null): void {
    this.mineStates.clear();
    this.markers = []; this.tap = undefined;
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

  hide(): void {
    this.element.hidden = true; this.pointers.clear();
    this.markers = []; this.tap = undefined;
  }

  private pointer(event: MouseEvent): Point {
    const box = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - box.left) * SIDE / box.width,
      z: (event.clientY - box.top) * SIDE / box.height };
  }

  private pan(x: number, z: number): void { this.center.x += x; this.center.z += z; this.clamp(); this.draw(); }

  private zoom(factor: number, focus: Point = { x: SIDE / 2, z: SIDE / 2 }): void {
    this.tap = undefined;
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
    this.markers = this.mineMode ? layoutMineMarkers(this.mines, this.player, this.center, scale, side) : [];
    paintMapLabels(ctx, map, side, scale, this.center, this.player, this.yaw, this.questMarkers, this.markers);
    if (!this.markers.length) return;
    const now = this.clock();
    ctx.save(); ctx.textAlign = 'center'; ctx.lineWidth = 2; ctx.font = mapFont('hud', 11);
    // 先画引线，再画图标。偏移可能在任意方向，靠近人物的一端留出箭头的位置。
    ctx.strokeStyle = '#573850';
    for (const { x, z, anchor } of this.markers) {
      const dx = side / 2 + (anchor.x - this.center.x) * scale - x;
      const dz = side / 2 + (anchor.z - this.center.z) * scale - z;
      const length = Math.hypot(dx, dz);
      if (length <= 11) continue;
      ctx.beginPath(); ctx.moveTo(x, z);
      ctx.lineTo(x + dx * (1 - 11 / length), z + dz * (1 - 11 / length)); ctx.stroke();
    }
    for (const { x, z: y, nodes } of this.markers) {
      const node = nodes[0];
      if (nodes.length > 1) {
        const available = nodes.filter(n => {
          const s = this.mineStates.get(n.id);
          if (n.kind==='hearth') return s?.phase==='cooldown' && s.until>now;
          return !s || s.phase === 'ready' || (s.phase === 'cooldown' && s.until <= now);
        }).length;
        ctx.save();
        ctx.translate(x, y);
        if (node.kind==='timber' || node.kind==='hearth') woodlandMark(ctx,node.kind,!!available);
        else picks(ctx);
        ctx.fillStyle = !available ? '#d7d4d1' : node.mine === 'normal' ? '#54e1df' : '#ffdc82';
        ctx.strokeStyle = '#362039';
        ctx.beginPath(); ctx.arc(MINE_BADGE.x, MINE_BADGE.z, MINE_BADGE.radius, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#31173c'; ctx.fillText(String(available), MINE_BADGE.x, MINE_BADGE.z + 4);
        ctx.restore();
        continue;
      }
      const state = this.mineStates.get(node.id);
      const seconds = state ? Math.ceil((state.until - now) / 1000) : 0;
      if (node.kind==='timber' || node.kind==='hearth') {
        const active = state?.phase==='cooldown' && seconds>0;
        ctx.save();
        ctx.translate(x,y);
        woodlandMark(ctx,node.kind,node.kind==='hearth' ? active : state?.phase==='ready');
        if (active && scale>=2.5) {
          const left=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
          ctx.fillStyle='#fff3d3';ctx.strokeStyle='#302316';
          ctx.strokeText(left,0,-13);ctx.fillText(left,0,-13);
        }
        ctx.restore();
        continue;
      }
      const rich = node.mine === 'rich', core = node.mine === 'core', r = core ? 10 : rich || isSilver(node) ? 9 : 7;
      const busy = state?.phase === 'opening' || state?.phase === 'settling';
      ctx.strokeStyle = core ? '#ffda72' : '#302316';
      ctx.fillStyle = seconds > 0 || busy ? '#979388' : isSilver(node) ? '#9c53d9' : rich ? '#ffcb44' : '#54e1df';
      const diamond = (cx: number) => {
        ctx.beginPath(); ctx.moveTo(cx, y-r); ctx.lineTo(cx+r*.74,y); ctx.lineTo(cx,y+r); ctx.lineTo(cx-r*.74,y);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      };
      if (core) diamond(x - 4);
      diamond(core ? x + 4 : x);
      ctx.strokeStyle = '#302316';
      if (seconds > 0 && state?.phase === 'cooldown') {
        const left = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0');
        ctx.fillStyle = '#fff3d3'; ctx.strokeText(left,x,y-12); ctx.fillText(left,x,y-12);
      }
    }
    ctx.restore();
  }
}
