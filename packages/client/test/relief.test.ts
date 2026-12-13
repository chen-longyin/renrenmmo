import { expect, it } from 'vitest';
import { generateMap, isWalkable } from '@mmo/shared';
import { mountainGeometry } from '../src/relief';

it('山脊共边高度、色彩与法线连续，只有不可行走格绘制山体', () => {
  const map = generateMap(20261127);
  const edge = (x: number) => {
    const mesh = mountainGeometry(map, x, 128, 64)!;
    const points = mesh.getAttribute('position');
    const boundary = new Map<number, number[]>();
    for (let i = 0; i < points.count; i++) {
      if (points.getX(i) !== 192) continue;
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
  const west = edge(128), east = edge(192);
  let shared = 0;
  for (let z = 128; z <= 192; z++) {
    // 山脚末端允许只有一侧含三角形。另一侧必须是零高度的平面。
    const height = map.expansion!.elevation[z * (map.size + 1) + 192] / 8;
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
