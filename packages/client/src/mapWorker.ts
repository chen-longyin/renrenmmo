import { paintAtlas } from './atlas';
import { generateMap } from '@mmo/shared';
import { terrainLayers } from './terrain';

const worker = self as unknown as { postMessage: (message: unknown, transfer: Transferable[]) => void };

self.addEventListener('message', (event: MessageEvent<number>) => {
  const map = generateMap(event.data);
  const terrainData = terrainLayers(map);
  const canvas = new OffscreenCanvas(map.size, map.size);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法绘制世界地图');
  paintAtlas(ctx, map);
  const bitmap = canvas.transferToImageBitmap();
  worker.postMessage({ map, bitmap, terrainData }, [map.blocked.buffer, map.terrain.buffer,
    map.expansion!.riverCenters.buffer, map.expansion!.elevation.buffer, map.expansion!.biomes.buffer, terrainData.layers.buffer, terrainData.tint.buffer, bitmap]);
});
