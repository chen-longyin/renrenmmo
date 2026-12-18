// 铁心洲。横坐标相对岛中轴，纵坐标为河谷行号。组合预览和游戏碰撞共用占地。
export const ISLE_OUTCROPS = [
  // 分水岩岬和北部碎石林
  [-3, 29, 4, 4, 4.1], [2, 31, 2, 3, 2.4], [-10, 35, 3, 4, 3], [8, 36, 5, 3, 3.5],
  [-19, 39, 3, 2, 1.7], [16, 40, 2, 2, 1.5], [-2, 40, 4, 2, 2.1],
  [-12, 51, 4, 3, 3.3], [-8, 54, 2, 2, 1.5], [7, 53, 3, 3, 2.1], [11, 51, 3, 3, 3],
  [-32, 55, 3, 4, 3.1], [30, 54, 4, 3, 3.3], [-30, 62, 3, 2, 1.8], [28, 63, 3, 2, 1.6],
  // 露天采场的断层和石堆，中央留出四个出入口。
  [-6, 76, 3, 2, 1.26], [-4, 75, 2, 1, .87], [3, 76, 2, 2, 1.42],
  [-7, 82, 2, 2, 1.12], [5, 82, 2, 2, 1.31], [7, 81, 2, 1, .83],
  // 矿坡，背靠石脊仍有多个横向出口
  [-39, 69, 5, 3, 3.6], [36, 68, 4, 4, 3.5], [-20, 69, 4, 3, 2.8], [15, 68, 5, 3, 2.7],
  [-9, 63, 2, 2, 1.6], [6, 62, 3, 2, 1.5], [-11, 72, 3, 2, 1.9], [8, 72, 3, 2, 1.8],
  [-40, 88, 4, 3, 2.7], [34, 87, 5, 4, 3.1], [-22, 85, 4, 3, 2.4], [18, 86, 4, 2, 2.3],
  [-6, 92, 2, 3, 1.9], [6, 93, 2, 2, 1.5], [-32, 98, 3, 3, 2.7], [29, 99, 3, 3, 2.8],
  [-26, 105, 2, 2, 1.4], [23, 106, 3, 2, 1.7], [-9, 116, 3, 2, 1.6], [8, 116, 2, 2, 1.7],
] as const;
export const ISLE_CAMP = [
  ['Wagon', -13, 74, 1.56, -.43], ['Crate_Wooden', -11, 75, .98, .41],
  ['Crate_Wooden', -10, 76, .72, .18], ['Rope_1', -9, 75, .38, -.6],
  ['Wagon', 12, 85, 1.7, .76], ['Barrel_Dark', 10, 85, 1.06, .42],
  ['Crate_Wooden', 10, 84, .94, -.12], ['Rope_1', 9, 84, .37, .8],
  ['Barrel_Dark', 6, 75, 1, .7], ['Crate_Wooden', 5, 74, .91, -.4],
  ['Wagon', -9, 102, 1.62, -.7], ['Crate_Wooden', -11, 104, .91, .2],
  ['Crate_Wooden', -10, 105, .68, .56], ['Barrel_Dark', -8, 105, 1, .66],
  ['Wagon', 10, 106, 1.48, 1.12], ['Rope_1', 8, 105, .38, 2.5],
  ['Crate_Wooden', 12, 104, .83, .8], ['Bench', -4, 108, .74, -.32],
  ['CampfireTripod', -4, 105, 1.5, .56], ['Barrel_Dark', 7, 103, .9, .21],
] as const;

/** 岩盘和侧脉的碎渣。零星的小石子贴地，不充当额外阻挡。 */
export function mineDebris(x: number, z: number, core: boolean, random: () => number) {
  const pebbles = [];
  const stanceZ = z + 1 + (core ? VEIN_BEDS.core : VEIN_BEDS.refined).d / 2;
  for (let i = 0; i < (core ? 164 : 27); i++) {
    const theta = random() * 2 * Math.PI;
    const lane = core ? 5.6 + Math.sin(3 * theta) * .8 : 1.7;
    const radius = lane * (.5 + random() * .78);
    const scale = .09 + random() ** 3 * (core ? .48 : .26);
    const px = x + Math.cos(theta) * radius * 1.18, pz = z + Math.sin(theta) * radius * .83;
    const yaw = random() * Math.PI;
    // 留足脚掌、站位误差和碎石的半对角线，跳过时仍消耗同一组随机数。
    if (Math.hypot(px - x, pz - stanceZ) < .59 + scale * .84) continue;
    pebbles.push({ x: px, z: pz, width: scale * 1.34, height: scale * .42, depth: scale, yaw });
  }
  return pebbles;
}

/** 覆盖采场中心的冷灰色砾石圈，混合地表层与散石都按米定位。 */
export function quarryRim(dx: number, dz: number, tone: number) {
  const d = Math.hypot(dx * .8, dz);
  const t = Math.min(1, Math.max(0, (d + Math.sin(dx * .81 + dz) + 2 * tone - 5) / 6));
  return 1 - t * t * (3 - 2 * t);
}
export const QUARRY_TINT = [.46, .32, .12] as const;
export const VEIN_SITES = [
  ['core', 0, 79], ['nw', -18, 57], ['ne', 18, 57], ['sw', -18, 102], ['se', 18, 102],
] as const;
export const VEIN_BEDS = {
  core: { w: 4, d: 3, h: 2.46 },
  refined: { w: 2, d: 1, h: 1.17 },
} as const;
