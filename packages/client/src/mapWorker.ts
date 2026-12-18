import { paintAtlas } from './atlas';
import { tintTerrain } from './parchmentAtlas';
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
  const mini = canvas.transferToImageBitmap();
  // 直接转移透明水彩层的像素，不复用刚移交给小地图的离屏画布。
  const world = ctx.createImageData(map.size, map.size);
  tintTerrain(map, world.data);
  worker.postMessage({ map, mini, world, terrainData }, [map.blocked.buffer, map.terrain.buffer,
    map.expansion!.riverCenters.buffer, map.expansion!.riverSpans!.buffer, map.expansion!.elevation.buffer, map.expansion!.biomes.buffer, terrainData.layers.buffer, terrainData.tint.buffer,
    terrainData.cover.buffer, terrainData.mirrors.buffer, mini, world.data.buffer]);
});
