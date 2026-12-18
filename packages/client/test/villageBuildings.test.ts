import { describe, expect, it } from 'vitest';
import { generateMap, houseFurniture } from '@mmo/shared';
import villageManifest from '../public/models/village/manifest.json';

describe('房屋资源与通行数据', () => {
  it('外观、室内资源与十二栋房屋逐栋对应，家具占格一致', () => {
    const houses = generateMap(20261127).obstacles.filter(obstacle => obstacle.kind === 'house');
    expect(villageManifest.models).toEqual(houses.map(house => house.houseId));
    for (const house of houses) {
      const layout = villageManifest.layouts.find(entry => entry.id === house.houseId);
      expect(layout).toBeDefined();
      expect(layout!.furniture).toEqual(houseFurniture(house).map(item => ({
        ...item, x: item.x - house.x, z: item.z - house.z,
      })));
    }
    expect(villageManifest.sources.map(s => s.source)).toEqual(expect.arrayContaining([
      '村庄/门窗/Window_Wide_Flat1.glb', '村庄/门窗/WindowShutters_Wide_Flat_Open.glb',
    ]));
    expect(villageManifest.packs.map(pack => pack.name)).toEqual(['exteriors.glb', 'interiors.glb']);
    expect(villageManifest.packs.reduce((total, pack) => total + pack.bytes, 0)).toBeLessThan(4 * 1048576);
  });
});
