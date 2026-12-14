import { Terrain, mulberry32 } from './map';
import type { GameMap, Obstacle } from './map';
import { Biome, valleyLayout, VEGETATION } from './worldLayout';

type Ground = Pick<GameMap, 'seed' | 'size' | 'terrain' | 'blocked'>;

/** 低频连续场打散林缘和荒原边界，采样顺序不影响村庄、桥或怪物的随机流。 */
function noise(seed: number, size: number, step: number) {
  const random = mulberry32(seed);
  const stride = Math.ceil(size / step) + 2;
  const values = Float32Array.from({ length: stride * stride }, () => 2 * random() - 1);
  return (x: number, z: number) => {
    const u = x / step, v = z / step, i = Math.floor(u) + Math.floor(v) * stride;
    const f = u % 1, g = v % 1;
    return (values[i] * (1 - f) + values[i + 1] * f) * (1 - g) +
      (values[i + stride] * (1 - f) + values[i + stride + 1] * f) * g;
  };
}

export function paintGeography({ size, seed, terrain, blocked }: Ground, reserved: Uint8Array,
  river: Uint16Array) {
  const { lakes, ponds, mountains, passes, length, scale } = valleyLayout(size);
  const coarse = noise(seed ^ 0x15ead9, size, 62 * scale);
  const fine = noise(seed ^ 0x915c83, size, 9);
  const biomes = new Uint8Array(size * size);
  const elevation = new Uint8Array((size + 1) ** 2);
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const i = z * size + x;
    const n = coarse(x, z) + fine(x, z) * .17;
    const latitude = z / scale + n * 46;
    const west = x < river[z];
    const biome = Math.abs(x - river[z]) < 22 + 12 * n ? Biome.Marsh
      : latitude < 330 && !west && x / scale + n * 90 > 665 ? Biome.Canyon
      : latitude < 485 ? (west ? Biome.Pine : Biome.Grove)
      : latitude < 695 ? (!west && n > .05 ? Biome.Marsh : !west && x / scale > 706 ? Biome.Grove : Biome.Prairie)
      : latitude < 844 ? Biome.Waste : Biome.Rift;
    biomes[i] = biome;
    if (terrain[i] !== Terrain.Grass) continue;
    terrain[i] = biome === Biome.Pine || biome === Biome.Grove ? Terrain.Forest
      : biome === Biome.Prairie ? Terrain.Meadow : biome === Biome.Marsh ? Terrain.Grass
      : biome === Biome.Waste && n > -.3 ? Terrain.Grass : Terrain.Stone;
  }

  const lake = (cx: number, cz: number, rx: number, rz: number) => {
    for (let z = cz - rz - 8; z <= cz + rz + 8; z++) for (let x = cx - rx - 8; x <= cx + rx + 8; x++) {
      const i = z * size + x;
      if (reserved[i]) continue;
      const edge = (Math.hypot((x - cx) / rx, (z - cz) / rz) - 1) * Math.min(rx, rz)
        + 1.6 * fine(x, z) + 2.2 * coarse(x, z);
      if (edge > 7) continue;
      biomes[i] = Biome.Marsh;
      if (edge > 2) continue;
      terrain[i] = edge > 0 ? Terrain.Bank : Terrain.Water;
      if (edge <= 0) blocked[i] = 1;
      reserved[i] = 1;
    }
  };
  for (const l of lakes) lake(l.x, l.z, l.rx, l.rz);
  for (const [x, z] of ponds) lake(x, z, length(11), length(8));

  // 山脊由同一张格点高度图生成。四个相邻格都可占用时才能抬高这个顶点。
  // 留出的两条山口贯穿每条山脉，跨区块的渲染也采样同一条边界。
  const reach = length(145), depth = length(53);
  for (const m of mountains) {
    for (let x = m.x - reach; x <= m.x + reach; x++) {
      const dx = (x - m.x) / scale;
      const ridge = m.z + scale * 10 * Math.sin(dx / 27) + scale * 4 * Math.sin(dx / 9);
      const pass = Math.min(...passes.map(offset => Math.abs(x - m.x - offset)));
      // 在山脊采样横截面宽度，向两侧连续降到平地。逐点扰动宽度会在坡脚围出孤岛。
      const width = (28 + 4 * Math.cos(dx / 14) + fine(x, ridge) * 5) * (1 - (dx / 146) ** 4);
      for (let z = m.z - depth; z <= m.z + depth; z++) {
        const i = z * size + x;
        const dz = (z - ridge) / scale;
        const crag = fine(x, z);
        if (Math.abs(dz) < width + 16) {
          biomes[i] = Biome.Mountain;
          if (!reserved[i]) terrain[i] = Terrain.Stone;
        }
        if (pass <= 6 || reserved[i] || reserved[i - 1] || reserved[i - size] || reserved[i - size - 1]) continue;
        const slope = Math.min(1, (pass - 6) / 10, (width - Math.abs(dz)) / 22);
        if (slope <= 0) continue;
        const peak = .77 + .16 * Math.cos(dx / 6) + .25 * crag + .07 * Math.sin((dx + dz) / 2.8);
        elevation[z * (size + 1) + x] = Math.max(1, Math.round(8 * m.height * Math.min(1, peak) * slope));
        blocked[i - 1] = blocked[i] = blocked[i - size] = blocked[i - size - 1] = 1;
      }
    }
  }
  return { biomes, elevation };
}

/** 林间成簇留白。树干和石块避开通路、场景、桥面和已有阻挡，相邻障碍至少留一格。 */
export function scatterNature({ size, seed, blocked, terrain }: Ground, reserved: Uint8Array,
  biomes: Uint8Array, obstacles: Obstacle[]) {
  const patch = noise(seed ^ 0xdf2429, size, 13);
  const side = 64;
  for (let cz = 0; cz < size; cz += side) for (let cx = 0; cx < size; cx += side) {
    const rand = mulberry32(seed ^ 0x587c1f2b ^ Math.imul(cx, 0x17a445) ^ Math.imul(cz, 0x9e3779b9));
    const width = Math.min(side, size - cx), depth = Math.min(side, size - cz);
    let trees = 0, rocks = 0;
    for (let z = cz; z < cz + depth; z += 2) for (let x = cx; x < cx + width; x += 2) {
      const i = z * size + x;
      if (blocked[i] || reserved[i]) continue;
      const budget = VEGETATION[biomes[i]];
      trees += budget[0]; rocks += budget[1];
    }
    const plant = (tree: boolean, count: number) => {
      let remaining = Math.round(count * 4 / (side * side));
      for (let tries = remaining * 18; tries > 0 && remaining; tries--) {
        const x = cx + Math.floor(rand() * width), z = cz + Math.floor(rand() * depth);
        const i = z * size + x;
        if (x < 2 || z < 2 || x >= size - 3 || z >= size - 3 ||
          reserved[i] || blocked[i] || terrain[i] === Terrain.Bank) continue;
        if (tree && patch(x, z) < rand() - .78) continue;
        const w = tree || rand() < .72 ? 1 : 2, d = w;
        let free = true;
        for (let r = z - 1; free && r < z + d + 1; r++) for (let c = x - 1; c < x + w + 1; c++) {
          if (reserved[r * size + c] || blocked[r * size + c]) { free = false; break; }
        }
        if (!free) continue;
        const h = tree ? 3.6 + rand() * (biomes[i] === Biome.Pine ? 4.6 : 3.5)
          : w * (.65 + rand() * (biomes[i] === Biome.Canyon ? 2.7 : .95));
        obstacles.push({ x, z, w, d, h, kind: tree ? 'tree' : 'rock' });
        for (let dz = 0; dz < d; dz++) blocked.fill(1, i + dz * size, i + dz * size + w);
        remaining--;
      }
    };
    plant(true, trees);
    plant(false, rocks);
  }
}
