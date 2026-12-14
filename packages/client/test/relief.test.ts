import { expect, it } from 'vitest';
import { generateMap, isWalkable } from '@mmo/shared';
import { mountainGeometry } from '../src/relief';

it('山脊共边高度、色彩与法线连续，只有不可行走格绘制山体', () => {
  const map = generateMap(20261127);
  const edge = (x: number) => {
    const mesh = mountainGeometry(map, x, 64, 64)!;
    const points = mesh.getAttribute('position');
    const boundary = new Map<number, number[]>();
    for (let i = 0; i < points.count; i++) {
      if (points.getX(i) !== 128) continue;
      boundary.set(points.getZ(i), ['position', 'normal', 'color'].flatMap(name => {
        const attr = mesh.getAttribute(name);
        return [attr.getX(i), attr.getY(i), attr.getZ(i)];
      }));
    }
    const indices = mesh.index!.array;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      const px = (points.getX(a) + points.getX(b) + points.getX(c)) / 3;
      const pz = (points.getZ(a) + points.getZ(b) + points.getZ(c)) / 3;
      expect(isWalkable(map, px, pz)).toBe(false);
    }
    mesh.dispose();
    return boundary;
  };
  const west = edge(64), east = edge(128);
  let shared = 0;
  for (let z = 64; z <= 128; z++) {
    // 山脚末端允许只有一侧含三角形。另一侧必须是零高度的平面。
    const height = map.expansion!.elevation[z * (map.size + 1) + 128] / 8;
    expect(west.get(z)?.[1] ?? 0).toBe(height);
    expect(east.get(z)?.[1] ?? 0).toBe(height);
    if (west.has(z) && east.has(z)) {
      expect(east.get(z)).toEqual(west.get(z));
      shared++;
    }
  }
  expect(shared).toBeGreaterThan(10);
  expect(mountainGeometry(map, 320, 512, 64)).toBeUndefined();
});

it('东侧和南侧的末区块只取剩余格子，东边界法线不跨行读取西侧高度', () => {
  const map = generateMap(20261127), { size } = map, stride = size + 1;
  const height = map.expansion!.elevation;
  height.fill(0);
  height[65 * stride] = 160;
  expect(mountainGeometry(map, 704, 64, 64)).toBeUndefined();
  height[64 * stride + size] = 80;
  height[size * stride + size] = 80;
  for (const [x, z] of [[704, 64], [704, 704]]) {
    const mesh = mountainGeometry(map, x, z, 64)!;
    const pos = mesh.getAttribute('position'), normal = mesh.getAttribute('normal');
    expect(pos.count).toBeGreaterThan(0);
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getX(i)).toBeGreaterThanOrEqual(x);
      expect(pos.getX(i)).toBeLessThanOrEqual(size);
      expect(pos.getZ(i)).toBeGreaterThanOrEqual(z);
      expect(pos.getZ(i)).toBeLessThanOrEqual(size);
      if (pos.getX(i) === size && pos.getZ(i) === 64) expect(normal.getX(i)).toBe(0);
    }
    expect([...normal.array, ...pos.array].every(Number.isFinite)).toBe(true);
    mesh.dispose();
  }
});
