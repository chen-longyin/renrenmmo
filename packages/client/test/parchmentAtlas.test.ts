import { describe, expect, it } from 'vitest';
import { Terrain } from '@mmo/shared';
import type { GameMap } from '@mmo/shared';
import { tintTerrain } from '../src/parchmentAtlas';
import { MapLabels } from '../src/worldMapLabels';

describe('羊皮纸世界地图', () => {
  const W = Terrain.Water, B = Terrain.Bridge, G = Terrain.Grass, R = Terrain.Road;
  const map: GameMap = {
    size: 5, seed: 20261127,
    terrain: Uint8Array.of(
      G, W, W, W, G,
      G, W, W, W, G,
      G, W, W, W, G,
      R, B, B, B, R,
      G, G, W, G, G,
    ),
    blocked: new Uint8Array(25), obstacles: [], bridges: [], landmarks: [],
  };
  const paint = (source: GameMap) => {
    const data = new Uint8ClampedArray(source.size ** 2 * 4);
    tintTerrain(source, data);
    return data;
  };

  it('同一个种子重新绘制时墨色稳定，换种子只改变笔触，不改写地表', () => {
    const original = map.terrain.slice();
    const image = paint(map);
    expect(paint(map)).toEqual(image);
    const other = paint({ ...map, seed: 17 });
    expect(other).not.toEqual(image);
    expect(other.filter((_, i) => i % 4 !== 3)).toEqual(image.filter((_, i) => i % 4 !== 3));
    expect(map.terrain).toEqual(original);
  });

  it('岸线比水面深，桥面连接道路，草地留出纸纹', () => {
    const data = paint(map);
    const rgba = (x: number, z: number) => data.slice(4 * (z * map.size + x), 4 * (z * map.size + x + 1));
    const water = rgba(2, 1), shore = rgba(1, 1), bridge = rgba(2, 3);
    expect(water[2]).toBeGreaterThan(water[0]);
    expect(shore[2]).toBeLessThan(water[2]);
    expect(bridge[0]).toBeGreaterThan(bridge[2]);
    expect(bridge.slice(0, 3)).toEqual(rgba(1, 3).slice(0, 3));
    expect(rgba(0, 3)[3]).toBeGreaterThan(rgba(0, 4)[3]);
    expect(rgba(0, 4)[3]).toBeLessThan(60);
  });

  it('先避开玩家和营火，再避开已放好的地名，空间不足时隐藏次要标注', () => {
    const labels = new MapLabels(306);
    const p = { x: 153, z: 153 };
    labels.reserve(153, 153, 9);
    labels.reserve(153, 132, 10);
    expect(labels.place(p, 52, 12, ['center', 'above', 'below'], 12)).toEqual({ x: 153, z: 173 });
    expect(labels.place(p, 49, 11, ['center', 'above', 'below'], 12)).toBeNull();
  });

  it('窄屏边缘改用另一侧，不让画面外的地名进入视口', () => {
    const labels = new MapLabels(306);
    const p = { x: 294, z: 80 };
    expect(labels.place(p, 48, 12, ['center', 'right', 'left'], 10)).toEqual({ x: 258, z: 80 });
    expect(labels.place({ x: 308, z: 122 }, 40, 12, ['left'], 10)).toBeNull();
  });
});
