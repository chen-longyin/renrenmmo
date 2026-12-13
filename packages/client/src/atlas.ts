import { SAFE_ZONE_RADIUS, Terrain, villagePositions } from '@mmo/shared';
import type { GameMap, Obstacle } from '@mmo/shared';

const TERRAIN_COLORS: Record<Terrain, string> = {
  [Terrain.Grass]: '#596744',
  [Terrain.Forest]: '#3d5641',
  [Terrain.Meadow]: '#7f874e',
  [Terrain.Village]: '#857753',
  [Terrain.Stone]: '#77796b',
  [Terrain.Bank]: '#a19260',
  [Terrain.Water]: '#386f80',
  [Terrain.Road]: '#b39563',
  [Terrain.Bridge]: '#d1ab6d',
};
const OBSTACLE_COLORS: Record<Obstacle['kind'], string> = {
  tree: '#263c2d', rock: '#8a8a75', wall: '#bbb5a2', house: '#b28161', fence: '#554332', stall: '#a87353',
};

/** Worker 和无 OffscreenCanvas 的浏览器绘制完全相同的地貌与通路。 */
export function paintAtlas(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, map: GameMap) {
  for (let z = 0; z < map.size; z++) {
    // 相邻的同色格子可以一次画完，保留桥和河岸的轮廓。
    for (let x = 0; x < map.size;) {
      const surface = map.terrain[z * map.size + x] as Terrain;
      let end = x + 1;
      while (end < map.size && map.terrain[z * map.size + end] === surface) end++;
      ctx.fillStyle = TERRAIN_COLORS[surface];
      ctx.fillRect(x, z, end - x, 1);
      x = end;
    }
  }

  if (map.expansion) {
    const { elevation } = map.expansion;
    const palette = ['#5c5a4e', '#686552', '#7e7962', '#90866e', '#ab977a', '#c8b391', '#dad0aa', '#eee2c9'];
    for (let z = 0; z < map.size; z++) for (let x = 0; x < map.size; x++) {
      const i = z * (map.size + 1) + x;
      if (!elevation[i]) continue;
      const shade = elevation[i] + .9 * (elevation[i + 1] - elevation[i - 1]);
      ctx.fillStyle = palette[Math.min(7, Math.max(0, Math.floor(shade / 30)))];
      ctx.fillRect(x, z, 1, 1);
    }
    for (const site of map.sites?.objects ?? []) if (site.kind === 'campfire') {
      ctx.fillStyle = '#fdba5f'; ctx.fillRect(site.x - .8, site.z - .8, 1.6, 1.6);
    }
  }
  for (const o of map.obstacles) {
    ctx.fillStyle = OBSTACLE_COLORS[o.kind];
    ctx.fillRect(o.x, o.z, o.w, o.d);
  }

  for (const village of villagePositions(map.size)) {
    ctx.beginPath();
    ctx.arc(village.x, village.z, SAFE_ZONE_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = '#62cfa32c';
    ctx.strokeStyle = '#9cdac69e';
    ctx.lineWidth = 0.55;
    ctx.fill();
    ctx.stroke();
  }
  for (const landmark of map.landmarks) {
    ctx.beginPath();
    ctx.arc(landmark.x, landmark.z, 1.12, 0, Math.PI * 2);
    ctx.fillStyle = '#eddbb2';
    ctx.strokeStyle = '#3a3024';
    ctx.lineWidth = 0.45;
    ctx.fill();
    ctx.stroke();
  }
}
