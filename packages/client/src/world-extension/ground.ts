import { regionView } from './regionView';
import { bridgeDecks, heightAt, inside, pickGround, type Point, type Space } from '@mmo/shared';
import type { Ray } from 'three';

export type Surface = 'grass' | 'wood' | 'wet' | 'stone' | 'water' | 'wall';
export interface TerrainProvider {
  /** 仅在有效场景内采样。空白不可点选。 */
  sample(x: number, z: number): Surface | null;
  height(x: number, z: number): number;
  tilt(x: number, z: number): number;
  pick(ray: Ray): Point | null;
}

export type GroundHeight = TerrainProvider['height'];

const cache = new WeakMap<Space, TerrainProvider>();

/** 索引只跟随本次进场的描述。共享物理底图始终可用，异步贴图不能修改可行走性。 */
export function groundFor(space: Space): TerrainProvider {
  if (space.geometry) return regionView(space).ground;
  const cached = cache.get(space);
  if (cached) return cached;
  const decks = bridgeDecks(space);
  const water = space.blocks.filter(r => r.kind === 'water');
  const { start, end, rise } = space.slope;
  const angle = Math.atan2(rise, end - start);
  const deck = (x: number, z: number) => decks.some(r => inside(r, x, z));
  const terrain: TerrainProvider = {
    sample(x, z) {
      if (!inside(space.bounds, x, z)) return null;
      const hit = space.blocks.find(r => inside(r, x, z));
      if (hit) return hit.kind === 'water' ? 'water' : 'wall';
      if (deck(x, z)) return 'wood';
      if (space.places.some(p => Math.abs(x - p.x) < 1 && Math.abs(z - p.z) < 1)) return 'stone';
      if (water.some(r => x > r.x - 2 && x < r.x + r.w + 2 && z > r.z - 2 && z < r.z + r.d + 2)) return 'wet';
      return 'grass';
    },
    height: (x, z) => heightAt(space, x) + (deck(x, z) ? .03 : 0),
    tilt: x => x > start && x < end ? angle : 0,
    pick(ray) {
      const { origin, direction } = ray;
      const top = pickGround(space, { x: origin.x, y: origin.y - .03, z: origin.z }, direction);
      if (top && deck(top.x, top.z)) return top;
      return pickGround(space, origin, direction);
    },
  };
  cache.set(space, terrain);
  return terrain;
}

interface Marker {
  show(x: number, z: number, height?: number): void;
  mesh: { rotation: { z: number } };
}

export function placeMarker(marker: Marker, ground: TerrainProvider | undefined, x: number, z: number): void {
  if (!ground) return marker.show(x, z);
  marker.show(x, z, ground.height(x, z));
  marker.mesh.rotation.z = ground.tilt(x, z);
}
