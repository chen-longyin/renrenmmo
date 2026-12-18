import { describe, expect, it } from 'vitest';
import { CORE_VEIN_ID, generateMap, IRON_ISLE, isWalkable, Pathfinder, riverBank, Terrain, villagePositions } from '@mmo/shared';
import type { GameMap } from '@mmo/shared';
import { bridgeRoute } from '../src/longRoute';
import { channelAxes, riverDetails, wakeTexture } from '../src/isleSurface';
import { createRiver } from '../src/river';
import { Texture } from 'three';

const seeds = [20261127, 0, 0xffffffff, ...Array.from({ length: 29 }, (_, i) => 193525 * i + 1)];

function isolate(map: GameMap) {
  // 去掉全部桥面，只从矿场出发。验证没有任何一边存在意外的陆地连线。
  const { size, terrain, blocked } = map;
  const start = map.sites!.objects.find(n => n.id === CORE_VEIN_ID)!.at;
  const found = new Set<number>();
  const reach = (i: number) => {
    if (!blocked[i] && terrain[i] !== Terrain.Bridge) found.add(i);
  };
  reach(Math.floor(start.z) * size + Math.floor(start.x));
  for (const i of found) {
    reach(i - 1); reach(i + 1); reach(i - size); reach(i + size);
  }
  return found;
}

describe('铁心洲与分汊河谷', () => {
  it.each(seeds)('种子 %i 的水道连续、五处矿均在岛内，两阵营各自有两条独立进路', seed => {
    const map = generateMap(seed), spans = map.expansion!.riverSpans!;
    const sites = map.sites!.objects.filter(n => n.mine === 'refined' || n.mine === 'core');
    expect(sites.map(n => n.mine).sort()).toEqual(['core', ...Array(4).fill('refined')]);
    const island = isolate(map), finder = new Pathfinder(map);
    expect(island.size).toBeGreaterThan(6000);
    expect(island.size).toBeLessThan(96 * 112);
    expect([...island].every(i => riverBank(map,i % map.size,Math.floor(i/map.size)) === 'island')).toBe(true);
    const mouths = map.bridges.filter(b => b.span);
    expect(new Set(mouths.map(b => b.span)).size).toBe(4);
    let split = 0, invalid = 0, straight = 0, longest = 0;
    for (let z = 0; z < map.size; z++) {
      const i = z * 4;
      if (spans[i+2]) split++;
      for (let j = i; j <= i + 2 && spans[j]; j += 2) {
        const a = spans[j], b = spans[j+1], w = b-a;
        if (spans[i+2] && (w < 12 || w > 20)) invalid++;
        if (z >= 152 && Math.abs(z - 362) > 18 && (w < 7 || w > 15)) invalid++;
        if (z) {
          const prev = i-4 + (j > i && spans[i-2] ? 2 : 0);
          if (a >= spans[prev+1] || b <= spans[prev]) invalid++;
        }
        for (let x = a; x < b; x++) {
          const idx = z * map.size + x;
          if (map.terrain[idx] === Terrain.Bridge ? !!map.blocked[idx] :
            map.terrain[idx] !== Terrain.Water || !map.blocked[idx]) invalid++;
        }
      }
      if (z >= 152) {
        const c = map.expansion!.riverCenters;
        straight = c[z] === c[z-1] ? straight+1 : 1;
        longest = Math.max(longest,straight);
      }
    }
    expect(invalid).toBe(0);
    expect(split).toBe(112);
    expect(longest).toBeLessThan(24);
    for (const node of sites) {
      expect(island.has(Math.floor(node.at.z) * map.size + Math.floor(node.at.x))).toBe(true);
      expect(isWalkable(map,node.x,node.z)).toBe(false);
      expect(mouths.every(b => Math.hypot(Math.max(0,b.x-node.x,node.x-b.x-b.w),
        Math.max(0,b.z-node.z,node.z-b.z-b.d)) > 15)).toBe(true);
      const routes = villagePositions(map.size).map(home => bridgeRoute(map, finder, home, node.at));
      const lengths = routes.map(path => {
        expect(path).not.toBeNull();
        return path!.slice(1).reduce((sum,p,i) => {
          const q = path![i];
          expect(finder.lineOfSight(q.x,q.z,p.x,p.z)).toBe(true);
          return sum + Math.hypot(p.x-q.x,p.z-q.z);
        },0);
      });
      if (node.id === CORE_VEIN_ID) expect(Math.max(...lengths)/Math.min(...lengths)).toBeLessThanOrEqual(1.05);
    }
    for (const b of mouths.filter(b => b.span?.endsWith('Main'))) {
      for (let z=b.z; z<b.z+b.d; z++) map.blocked.fill(1,z*map.size+b.x,z*map.size+b.x+b.w);
      const home = villagePositions(map.size)[b.span === 'westMain' ? 0 : 1];
      for (const node of sites) {
        const path = bridgeRoute(map, finder, home, node.at);
        expect(path?.some(p => p.z === 45.5 && Math.abs(p.x-IRON_ISLE.x)<40),node.id).toBe(true);
      }
    }
  });

  it('两支水纹经过四座桥，水草和岩石仅在水面出现，湖泊不跟随主流', () => {
    const map = generateMap(20261127), spans = map.expansion!.riverSpans!;
    const [a,b] = channelAxes(spans,map.size);
    expect(a[79]).toBeLessThan(315);
    expect(b[79]).toBeGreaterThan(409);
    expect(a[170]).toBe(b[170]);
    const wet = (x:number,z:number) => map.terrain[z*map.size+x] === Terrain.Water;
    const details = riverDetails(spans,map.size,wet,()=>.12);
    expect(details.some(d=>d.layer==='plant')).toBe(true);
    expect(details.some(d=>d.layer==='rock')).toBe(true);
    expect(details.every(d=>wet(Math.floor(d.position[0]),Math.floor(d.position[2])))).toBe(true);
    const wakes = wakeTexture(details,map.size);
    expect(wakes.image.data?.some(v=>v>0)).toBe(true);
    wakes.dispose();
    const surface = createRiver(map,new Texture(),details);
    const attr = surface.mesh.geometry.getAttribute('runningWater');
    expect(new Set(attr.array)).toEqual(new Set([0,1]));
    expect(attr.count).toBe(surface.mesh.geometry.getAttribute('position').count);
    surface.dispose();
  });
});
