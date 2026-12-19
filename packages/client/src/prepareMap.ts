import { generateMap, spatialMap, type Space } from '@mmo/shared';
import type { GameMap } from '@mmo/shared';
import { terrainLayers } from './terrain';
import type { TerrainLayerData } from './terrain';

export interface MapAtlases { mini: HTMLCanvasElement | null; world: HTMLCanvasElement | null }
export interface PreparedMap { map: GameMap; atlases: MapAtlases; terrainData: TerrainLayerData }
function preparedSpace(map: GameMap): PreparedMap {
  return { map, atlases: { mini: null, world: null },
    terrainData: { layers: new Uint8Array(), tint: new Uint8Array(), cover: new Uint8Array(), mirrors: new Uint8Array() } };
}

let cached: { space?: Space; seed: number; promise: Promise<PreparedMap> } | null = null;

function copyAtlas(bitmap: ImageBitmap | ImageData): HTMLCanvasElement | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (bitmap instanceof ImageData) ctx.putImageData(bitmap, 0, 0);
    else ctx.drawImage(bitmap, 0, 0);
    return canvas;
  } catch {
    return null; // 两张图可以分别回退到主线程绘制。
  } finally {
    if ('close' in bitmap) bitmap.close();
  }
}

export function prepareMap(seed: number, signal?: AbortSignal, space?: Space): Promise<PreparedMap> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (cached?.seed === seed && cached.space === space) return cached.promise;
  const promise = new Promise<PreparedMap>((resolve, reject) => {
    let finished = false;
    let worker: Worker | null = null;
    const cancel = () => {
      finished = true;
      if (cached?.promise === promise) cached = null;
      worker?.terminate();
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', cancel, { once: true });
    const finish = (value: PreparedMap) => {
      if (finished) return;
      signal?.removeEventListener('abort', cancel);
      finished = true;
      resolve(value);
    };
    const fallback = () => {
      if (finished) return;
      try {
        if (space) { finish(preparedSpace(spatialMap(seed, space))); return; }
        const map = generateMap(seed);
        finish({ map, atlases: { mini: null, world: null }, terrainData: terrainLayers(map) });
      } catch (err) {
        signal?.removeEventListener('abort', cancel);
        finished = true;
        reject(err);
      }
    };
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
      fallback(); return;
    }
    try {
      worker = new Worker(new URL('./mapWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<{ map: GameMap; mini: ImageBitmap; world: ImageData; terrainData: TerrainLayerData }>) => {
        const { map, mini, world, terrainData } = event.data;
        if (finished) { mini?.close(); return; }
        if (space) {
          worker?.terminate();
          if (map.seed !== seed || JSON.stringify(map.space) !== JSON.stringify(space)) { fallback(); return; }
          finish(preparedSpace(map));
          return;
        }
        finish({ map, atlases: { mini: copyAtlas(mini), world: copyAtlas(world) }, terrainData });
        worker?.terminate();
      };
      worker.onerror = worker.onmessageerror = () => {
        worker?.terminate(); fallback();
      };
      worker.postMessage(space ? { seed, space } : seed);
    } catch {
      worker?.terminate(); fallback();
    }
  });
  cached = { seed, promise, space };
  void promise.catch(() => { if (cached?.promise === promise) cached = null; });
  return promise;
}
