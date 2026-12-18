import * as THREE from 'three';
import { mulberry32, Terrain } from '@mmo/shared';
import type { GameMap } from '@mmo/shared';
import { BANK_PADDING, channelAxes, makeWater, SURFACE_Y, type RiverDetail } from './isleSurface';


/** 河心坐标跨桥面连续，桥两侧的水纹能顺着同一条河道流动。 */
export function riverCentres(bounds: readonly ({ left: number; right: number } | null)[]): Float32Array {
  const centres = new Float32Array(bounds.length);
  let previous = -1;
  for (let row = 0; row < bounds.length; row++) {
    const span = bounds[row];
    if (!span) continue;
    centres[row] = (span.left + span.right) / 2;
    if (previous < 0) {
      centres.fill(centres[row], 0, row);
    } else {
      for (let gap = previous + 1; gap < row; gap++) {
        centres[gap] = THREE.MathUtils.lerp(centres[previous], centres[row], (gap - previous) / (row - previous));
      }
    }
    previous = row;
  }
  if (previous >= 0) centres.fill(centres[previous], previous + 1);
  return centres;
}

function riverStrip({ size, terrain, expansion }: GameMap) {
  // 湖、池和主河在同一行时，各自只绘制水域条带，避免把整片陆地也送进水面着色器。
  const positions: number[] = [], flow: number[] = [];
  const spans: ({ left: number; right: number } | null)[] = [];
  for (let row = 0; row < size; row++) {
    spans.push(null);
    for (let x = 0; x < size;) {
      if (terrain[row * size + x] !== Terrain.Water) { x++; continue; }
      const start = x;
      while (x < size && terrain[row * size + x] === Terrain.Water) x++;
      spans[row] = { left: start, right: x };
      const channels = expansion?.riverSpans, i = row * 4;
      const moving = !channels || (start >= channels[i] && start < channels[i + 1]) ||
        (start >= channels[i + 2] && start < channels[i + 3]) ? 1 : 0;
      flow.push(moving, moving, moving, moving, moving, moving);
      const left = start - BANK_PADDING, right = x + BANK_PADDING;
      const front = row, back = row + 1;
      positions.push(left, SURFACE_Y, front, left, SURFACE_Y, back, right, SURFACE_Y, front,
        right, SURFACE_Y, front, left, SURFACE_Y, back, right, SURFACE_Y, back);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();

  const centres = expansion?.riverCenters ?? riverCentres(spans);
  geometry.setAttribute('runningWater', new THREE.Float32BufferAttribute(flow, 1));
  const axes = expansion?.riverSpans ? channelAxes(expansion.riverSpans, size) : [centres, centres];
  return { geometry, axes };
}

export function createRiver(map: GameMap, shores: THREE.Texture, details: readonly RiverDetail[] = [], reflections?: THREE.Texture) {
  const { geometry, axes } = riverStrip(map);
  return makeWater(geometry, map.size, axes, shores, details, mulberry32(map.seed ^ 0xbad51c9a), reflections);
}
