import * as THREE from 'three';
import type { GameMap } from '@mmo/shared';

/** 只输出有高度的三角形。区块共边使用相同的世界格点，并跨边采样法线。 */
export function mountainGeometry(map: GameMap, x0: number, z0: number, side: number) {
  const field = map.expansion?.elevation;
  if (!field) return;
  const stride = map.size + 1;
  const positions: number[] = [], colors: number[] = [], normals: number[] = [], indices: number[] = [];
  const vertices = new Map<number, number>();
  const vector = new THREE.Vector3();
  const color = new THREE.Color(), highlight = new THREE.Color();
  const vertex = (key: number) => {
    const existing = vertices.get(key);
    if (existing !== undefined) return existing;
    const x = key % stride, z = Math.floor(key / stride), h = field[key] / 8;
    const id = positions.length / 3;
    vertices.set(key, id);
    positions.push(x, h, z);
    vector.set((x > 0 ? field[key - 1] : 0) - (x < map.size ? field[key + 1] : 0), 16,
      (field[key - stride] ?? 0) - (field[key + stride] ?? 0)).normalize();
    normals.push(vector.x, vector.y, vector.z);
    const north = z < map.size / 2, west = x < map.size / 2;
    const base = north ? west ? 0x657480 : 0xb38a61 : west ? 0x514d52 : 0x994c35;
    const rim = north ? west ? 0xedf5f6 : 0xf1ce91 : west ? 0x95838a : 0xe6975e;
    const band = Math.sin(h * 1.7 + x * .1 + z * .05) * .075;
    color.setHex(base).lerp(highlight.setHex(rim), THREE.MathUtils.smoothstep(h + vector.y * 3, 7, 24))
      .multiplyScalar(.78 + vector.y * .28 + band);
    colors.push(color.r, color.g, color.b);
    return id;
  };
  const endX = Math.min(map.size, x0 + side), endZ = Math.min(map.size, z0 + side);
  for (let z = z0; z < endZ; z++) for (let x = x0; x < endX; x++) {
    const a = z * stride + x, b = a + 1, c = a + stride, d = c + 1;
    if (!(field[a] || field[b] || field[c] || field[d])) continue;
    // 单角隆起时让对角线经过高点，格子的可见边界与阻挡一致。
    if (field[a] + field[d] > field[b] + field[c])
      indices.push(vertex(a), vertex(c), vertex(d), vertex(a), vertex(d), vertex(b));
    else indices.push(vertex(a), vertex(c), vertex(b), vertex(b), vertex(c), vertex(d));
  }
  if (!indices.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  return geometry;
}

/** 镜头和人物之间的遮挡做局部网点淡化。保留深度写入与原始透明贴图裁切。 */
export function fadeOccluder(material: THREE.Material, focus: THREE.Vector3, mountain = false): THREE.Material {
  if (!(material instanceof THREE.MeshStandardMaterial)) return material;
  const faded = material.clone();
  faded.customProgramCacheKey = () => (mountain ? 'valley-rock-' : 'valley-tree-') + material.customProgramCacheKey();
  faded.onBeforeCompile = (shader, renderer) => {
    material.onBeforeCompile(shader, renderer);
    shader.uniforms.uValleyFocus = { value: focus };
    shader.fragmentShader = 'uniform vec3 uValleyFocus;\n' + shader.fragmentShader.replace('#include <alphatest_fragment>', `
      #include <alphatest_fragment>
      vec3 playerView = -(viewMatrix * vec4(uValleyFocus, 1.0)).xyz;
      if (vViewPosition.z < playerView.z - .15) {
        float radius = length(vViewPosition.xy * playerView.z / max(.01, vViewPosition.z) - playerView.xy);
        // 镜头进入高山时，近处的山壁会盖满画面。保留山脚轮廓和远侧岩壁，给道路留出视野。
        ${mountain ? `
          float depth = vViewPosition.z / max(playerView.z, 0.01);
          float closeWall = 1.0 - smoothstep(.43, .72, depth);
          float rise = smoothstep(1.0, 12.0, vRockPosition.y);
          float fade = max(closeWall, 1.0 - smoothstep(4.0 + rise * 7.0, 7.0 + rise * 11.0, radius));
        ` : `
          float fade = (1.0 - smoothstep(.85, 2.35, radius)) * .9;
        `}
        if (fade > 0.0 && fract(dot(floor(gl_FragCoord.xy), vec2(.75488,.56984))) < fade) discard;
      }
    `);
  };
  return faded;
}
