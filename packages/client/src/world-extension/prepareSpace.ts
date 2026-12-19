import { spatialMap, type Space } from '@mmo/shared';
import type { PreparedMap } from '../prepareMap';
import { prepareRegion } from './regionView';

/** 小型空间只校验描述，不生成地形栅格。外部几何仍由区域渲染器异步准备。 */
export async function prepareSpace(seed: number, space: Space, signal?: AbortSignal): Promise<PreparedMap> {
  signal?.throwIfAborted();
  if (space.geometry) await prepareRegion(space, signal);
  else await Promise.resolve();
  signal?.throwIfAborted();
  return {
    map: spatialMap(seed, space),
    atlases: { mini: null, world: null },
    terrainData: {
      layers: new Uint8Array(), tint: new Uint8Array(), cover: new Uint8Array(), mirrors: new Uint8Array(),
    },
  };
}
