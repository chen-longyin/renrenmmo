import { Biome, valleyLayout, mulberry32, Terrain } from '@mmo/shared';
import type { GameMap, Point } from '@mmo/shared';

type Pen = CanvasRenderingContext2D;
type Ink = readonly [number, number, number, number];

// 透明水彩叠在纸张上。河岸和路沿单独勾线，避免缩小时细小通路消失。
const inks: Record<Terrain, Ink> = {
  [Terrain.Grass]: [149, 138, 64, 24],
  [Terrain.Forest]: [91, 122, 69, 64],
  [Terrain.Meadow]: [197, 157, 51, 38],
  [Terrain.Village]: [183, 121, 50, 85],
  [Terrain.Stone]: [150, 100, 66, 42],
  [Terrain.Bank]: [143, 115, 71, 98],
  [Terrain.Water]: [66, 134, 149, 171],
  [Terrain.Road]: [202, 141, 67, 139],
  [Terrain.Bridge]: [104, 65, 32, 235],
};
const shore: Ink = [39, 79, 83, 210];
const trail: Ink = [123, 72, 32, 177];
const marsh: Ink = [86, 136, 107, 52];
const rift: Ink = [162, 68, 33, 49];

export function tintTerrain(map: GameMap, pixels: Uint8ClampedArray): void {
  const { size, terrain, expansion } = map;
  const random = mulberry32(map.seed ^ 0x9527);
  for (let z = 0, i = 0; z < size; z++) for (let x = 0; x < size; x++, i++) {
    const surface = terrain[i] as Terrain;
    let ink = inks[surface];
    if (surface === Terrain.Water || surface === Terrain.Road) {
      if ((x > 0 && terrain[i - 1] !== surface) || (x < size - 1 && terrain[i + 1] !== surface)
        || (z > 0 && terrain[i - size] !== surface) || (z < size - 1 && terrain[i + size] !== surface)) {
        ink = surface === Terrain.Water ? shore : trail;
      }
    } else if (surface === Terrain.Grass && expansion?.biomes[i] === Biome.Marsh) ink = marsh;
    else if (surface === Terrain.Stone && expansion?.biomes[i] === Biome.Rift) ink = rift;
    const j = i * 4;
    pixels[j] = ink[0]; pixels[j + 1] = ink[1]; pixels[j + 2] = ink[2];
    pixels[j + 3] = ink[3] + (random() - .5) * 31 + (expansion?.elevation[i + z] ?? 0) * .36;
  }
}

// 钢笔画以树根、山脚为原点。局部坐标的明暗面和排线一起缩放。
function stamp(layers: [string, string, string?, number?][]) {
  const paths = layers.map(([d, fill, stroke, width]) => ({ path: new Path2D(d), fill, stroke, width }));
  return (ctx: Pen, x: number, z: number, w: number, h = w) => {
    ctx.save();
    ctx.translate(x, z);
    ctx.scale(w, h);
    for (const { path, fill, stroke, width } of paths) {
      if (fill) { ctx.fillStyle = fill; ctx.fill(path); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width ?? 1; ctx.stroke(path); }
    }
    ctx.restore();
  };
}

interface Detail extends Point { draw: ReturnType<typeof stamp>; w: number; h?: number }

function addRelief(details: Detail[], map: GameMap) {
  if (!map.expansion) return;
  const peak = stamp([
    ['M-24 0L-15 -7 -12 -14 -8 -15 -1 -30 3 -25 8 -14 11 -13 16 -6 24 0Q12 -4 3 -2L-3 -6 -10 -2Z', '#e7cd9b'],
    ['M-1 -30L3 -25 8 -14 11 -13 16 -6 24 0 13 -4 9 -3 5 -8 3 -2 -1 -11 1 -16 -2 -18Z', '#976640ab'],
    ['M-7 -17L-1 -30 5 -20 2 -21 0 -17 -2 -22Z', '#fff1cf'],
    ['M-24 0L-15 -7 -12 -14 -8 -15 -1 -30 3 -25 8 -14 11 -13 16 -6 24 0M-10 -3L-3 -14 -4 -9 -2 -13 1 -6', '', '#614225', 1.35],
    ['M2 -23L6 -15M1 -20L10 -6M2 -15L7 -7M10 -10L14 -5M-12 -11L-15 -6M-8 -13L-12 -6M-20 1L-14 -1M13 -1L20 1', '', '#674727', .85],
  ]);
  const { elevation } = map.expansion;
  // 取真实山脊各段最高点，横向宽度在山口前收住，留出通道。
  const { mountains, length } = valleyLayout(map.size);
  for (const m of mountains) {
    const stride = map.size + 1;
    for (let i = -7; i <= 7; i++) {
      const x = m.x + length(i * 20);
      let z = m.z;
      for (let y = m.z - 32; y <= m.z + 32; y++) {
        if (elevation[y * stride + x] > elevation[z * stride + x]) z = y;
      }
      const height = elevation[z * stride + x];
      if (height < 40) continue;
      let width = 1;
      while (width < 23 && elevation[z * stride + x - width] && elevation[z * stride + x + width]) width++;
      if (width >= 8) details.push({ draw: peak, x, z: z + 10, w: width / 24, h: .45 + height / 208 });
    }
  }
}

function illustrations(map: GameMap): Detail[] {
  const details: Detail[] = [];
  const { size, terrain } = map;
  const random = mulberry32(map.seed ^ 0x78ad);
  const pine = stamp([
    ['M-7 0L0 -3 8 -1 3 1Z', '#54432661'],
    ['M0 0V-8M-6 -3L-2 -9 -5 -8 -1 -14 -3 -13 0 -21 4 -13 2 -14 5 -8 3 -9 7 -4 1 -5Z', '#758153', '#414728', 1.2],
    ['M0 -19L-2 -14 0 -15 -4 -9 0 -11 -4 -5 0 -7Z', '#d5cf8a'],
    ['M1 -14L3 -12M1 -11L4 -8M1 -8L5 -5', '', '#474d2c', .9],
  ]);
  const oak = stamp([
    ['M-8 -1L2 -3 9 0 1 1Z', '#54432650'],
    ['M-3 -5Q-10 -5 -7 -11Q-9 -15 -4 -16Q-1 -21 3 -17Q9 -17 7 -12Q11 -6 3 -5Z', '#929657', '#52512e', 1.2],
    ['M-6 -12Q-6 -15 -3 -14Q-3 -17 2 -16M-6 -10L-5 -9', '', '#ded28e', 1.7],
    ['M0 0L-1 -11M0 -5L4 -10M-1 -7L-4 -9M3 -7L6 -9M4 -11L6 -13', '', '#58472a', 1.35],
  ]);
  const rock = stamp([
    ['M-8 0L-4 -5 0 -7 4 -6 7 0 2 -1 -2 0Z', '#bf9b68', '#6f4e31', 1.1],
    ['M0 -7L-2 -3 1 -1 7 0 4 -6Z', '#785333a3'],
  ]);
  const reeds = stamp([['M-5 -3L-2 0M-1 -6L0 -1M4 -4L2 -1M6 1H9', '', '#77602c9e', 1.15]]);
  const wave = stamp([['M-5 0Q-2 1 0 -1Q2 1 5 0M-1 3H3', '', '#ffefcaad', 1.1]]);
  for (let z = 5; z < size - 4; z += 8) for (let x = 5; x < size - 5; x += 8) {
    const px = x + Math.floor(random() * 6) - 3, pz = z + Math.floor(random() * 6) - 3;
    const i = pz * size + px, t = terrain[i];
    if (t === Terrain.Water && terrain[i - 3] === t && terrain[i + 3] === t && random() < .43) {
      details.push({ draw: wave, x: px, z: pz, w: .55 + random() * .4 });
    } else if ((t === Terrain.Grass || t === Terrain.Meadow) && random() < .12) {
      details.push({ draw: reeds, x: px, z: pz, w: .6 + random() * .6 });
    }
  }
  // 以实际的树石为锚点。抽稀后由远到近落笔，不在道路和水面上布景。
  const occupied = new Set<number>();
  for (const o of map.obstacles) {
    if (o.kind !== 'tree' && o.kind !== 'rock') continue;
    const tree = o.kind === 'tree', i = o.z * size + o.x;
    if (random() > (tree ? .17 : .048) || map.expansion?.elevation[i + o.z]) continue;
    const key = Math.floor(o.z / 13) * size + Math.floor(o.x / 13);
    if (occupied.has(key)) continue;
    const s = .64 + random() * .53;
    const top = o.z - Math.round((tree ? 19 : 7) * s);
    if (top < 0 || terrain[top * size + o.x] !== terrain[i] || terrain[Math.floor((o.z + top) / 2) * size + o.x] !== terrain[i]) continue;
    occupied.add(key);
    const draw = !tree ? rock : map.expansion?.biomes[i] === Biome.Grove ? oak : pine;
    details.push({ x: o.x, z: o.z, w: s, draw });
  }
  addRelief(details, map);
  return details.sort((a, b) => a.z - b.z);
}

/** 只缓存当前视口，8 倍缩放也无需创建一张 8192 像素的画布。 */
export class ParchmentView {
  private readonly details: Detail[];
  private readonly layer = document.createElement('canvas');
  private readonly pen = this.layer.getContext('2d', { willReadFrequently: true });
  private scale = 0;
  private left = 0;
  private top = 0;

  constructor(map: GameMap, private readonly atlas: HTMLCanvasElement) {
    this.details = illustrations(map);
  }

  draw(ctx: Pen, resolution: number, center: Point, scale: number) {
    const left = center.x * scale - resolution / 2, top = center.z * scale - resolution / 2;
    const pen = this.pen;
    if (!pen) {
      this.paint(ctx, resolution, left, top, scale);
      return;
    }
    if (resolution !== this.layer.width || left !== this.left || top !== this.top || scale !== this.scale) {
      if (resolution !== this.layer.width) this.layer.width = this.layer.height = resolution;
      this.paint(pen, resolution, left, top, scale);
      this.scale = scale; this.left = left; this.top = top;
    }
    ctx.drawImage(this.layer, 0, 0);
  }

  private paint(ctx: Pen, resolution: number, left: number, top: number, scale: number) {
    ctx.clearRect(0, 0, resolution, resolution);
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, -left, -top);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.atlas, 0, 0);
    ctx.lineCap = ctx.lineJoin = 'round';
    const x1 = left / scale - 26, x2 = (left + resolution) / scale + 26;
    const z1 = top / scale - 4, z2 = (top + resolution) / scale + 50;
    for (const { x, z, draw, w, h } of this.details) {
      if (z > z2) break;
      if (z >= z1 && x >= x1 && x <= x2) draw(ctx, x, z, w, h);
    }
    ctx.restore();
  }
}
