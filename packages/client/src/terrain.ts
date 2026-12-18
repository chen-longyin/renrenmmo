import { environmentField, soilFinish } from './ecology';
import * as THREE from 'three';
import { Biome, IRON_ISLE, quarryRim, QUARRY_TINT, mulberry32, Terrain } from '@mmo/shared';
import type { GameMap } from '@mmo/shared';
import grassUrl from './assets/landscape/grass.webp';
import dirtUrl from './assets/landscape/dirt.webp';
import stoneUrl from './assets/landscape/stone.webp';
import woodUrl from './assets/landscape/wood.webp';
import fieldUrl from './assets/landscape/field.webp';
import slabsUrl from './assets/landscape/slabs.webp';
import solesUrl from './assets/landscape/soles.webp';
import { groundShader } from './assets/landscape/ground.generated';
import { smoothBanks, type RiverDetail } from './isleSurface';
import { createRiver } from './river';

const MATERIALS = {
  grass: { url: grassUrl, base: [119, 137, 83] },
  dirt: { url: dirtUrl, base: [161, 135, 100] },
  stone: { url: stoneUrl, base: [148, 141, 119] },
  wood: { url: woodUrl, base: [154, 115, 79] },
} as const;

type MaterialName = keyof typeof MATERIALS;
export type LandscapeTextures = Record<MaterialName, THREE.Texture> & {
  field?: THREE.Texture; slabs?: THREE.Texture; soles?: THREE.Texture;
};

/** 进场时与人物模型一起载入。个别材质失效时仍能看清道路、河道和障碍。 */
export async function loadLandscapeTextures(): Promise<LandscapeTextures> {
  const loader = new THREE.TextureLoader();
  async function load(name: MaterialName): Promise<THREE.Texture> {
    const { url, base } = MATERIALS[name];
    let texture: THREE.Texture;
    try {
      texture = await loader.loadAsync(url);
    } catch {
      texture = new THREE.DataTexture(new Uint8Array([...base, 255]), 1, 1);
    }
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    return texture;
  }
  async function data(url: string) {
    const texture = await loader.loadAsync(url).catch(() => undefined);
    if (texture && url !== solesUrl) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    return texture;
  }
  const [grass, dirt, stone, wood, field, slabs, soles] = await Promise.all([
    load('grass'), load('dirt'), load('stone'), load('wood'), data(fieldUrl), data(slabsUrl), data(solesUrl),
  ]);
  return { grass, dirt, stone, wood, field, slabs, soles };
}

const SHORE_DEPTH = 2.25;
const SHORE_OFFSETS = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1],
  [2, 0], [-2, 0], [0, 2], [0, -2], [2, 1], [-2, 1], [2, -1], [-2, -1],
  [1, 2], [-1, 2], [1, -2], [-1, -2], [2, 2], [-2, 2], [2, -2], [-2, -2],
].map(([x, z]) => ({ x, z, distance: Math.hypot(Math.max(0, Math.abs(x) - 0.5), Math.max(0, Math.abs(z) - 0.5)) }));

const PLANT_TINT: Record<Terrain, readonly [number, number, number]> = {
  [Terrain.Grass]: [232, 242, 224],
  [Terrain.Forest]: [174, 212, 202],
  [Terrain.Meadow]: [253, 245, 192],
  [Terrain.Village]: [241, 232, 192],
  [Terrain.Stone]: [196, 210, 191],
  [Terrain.Bank]: [211, 216, 173],
  [Terrain.Water]: [180, 205, 180],
  [Terrain.Road]: [235, 235, 209],
  [Terrain.Bridge]: [235, 235, 209],
};

/** 混合纹理的四个通道是泥土、石板、湿岸、到水边的有符号距离。 */
export interface TerrainLayerData { layers: Uint8Array; tint: Uint8Array; cover: Uint8Array; mirrors: Uint8Array }

export function terrainLayers(map: GameMap): TerrainLayerData {
  const { size, terrain, seed, landmarks, expansion } = map;
  const layers = new Uint8Array(terrain.length * 4);
  const tint = new Uint8Array(layers.length);
  const random = mulberry32(seed ^ 0x23254ed9);
  const step = 11;
  const side = Math.ceil(size / step) + 1;
  const tones = Float32Array.from({ length: side * side }, random);
  const ruins = landmarks.find((site) => site.kind === 'ruins');
  const villages = landmarks.filter(({ kind }) => kind === 'village');

  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const index = z * size + x;
      const surface = terrain[index] as Terrain;
      const wet = surface === Terrain.Water;
      let distance = SHORE_DEPTH;
      for (const offset of SHORE_OFFSETS) {
        const col = x + offset.x;
        const row = z + offset.z;
        if (col >= 0 && col < size && row >= 0 && row < size && (terrain[row * size + col] === Terrain.Water) !== wet) {
          distance = offset.distance;
          break;
        }
      }

      const i = Math.floor(z / step) * side + Math.floor(x / step);
      const u = (x % step) / step;
      const v = (z % step) / step;
      const tone = THREE.MathUtils.lerp(THREE.MathUtils.lerp(tones[i], tones[i + 1], u),
        THREE.MathUtils.lerp(tones[i + side], tones[i + side + 1], u), v);
      const plaza = surface === Terrain.Village || surface === Terrain.Road;
      // 野外岩地用不同冷暖的裸土和稀草，保留广场与遗迹的石板。
      const natural = surface === Terrain.Stone && !!expansion;
      let stone = surface === Terrain.Stone && !natural ? 1 : 0;
      if (plaza) {
        let fromCenter = villages.length ? Infinity : Math.hypot(x + 0.5 - size / 2, z + 0.5 - size / 2);
        for (const village of villages) {
          fromCenter = Math.min(fromCenter, Math.hypot(x + 0.5 - village.x, z + 0.5 - village.z));
        }
        stone = 1 - THREE.MathUtils.smoothstep(fromCenter, 6.45, 7.4);
      }
      if (ruins && Math.abs(z - ruins.z) < 14 && surface === Terrain.Road) {
        const inside = Math.abs(x + 0.5 - ruins.x);
        stone = Math.max(stone, (1 - THREE.MathUtils.smoothstep(inside, 8, 11.5)) * 0.65);
      }
      const dirt = surface === Terrain.Road || surface === Terrain.Bridge || surface === Terrain.Bank || wet
        ? 1 : natural ? .59 + .32 * tone : surface === Terrain.Village ? 0.23 + tone * 0.29 : 0;
      const at = index * 4;
      layers[at] = Math.round(dirt * (1 - stone) * 255);
      layers[at + 1] = Math.round(stone * 255);
      layers[at + 2] = wet ? 255 : Math.round((1 - distance / SHORE_DEPTH) * 255);
      layers[at + 3] = Math.round((0.5 + (wet ? distance : -distance) / (2 * SHORE_DEPTH)) * 255);
      const colors = !natural ? PLANT_TINT[surface]
        : expansion.biomes[index] === Biome.Mountain && x < size / 2 ? [130, 174, 238]
        : expansion.biomes[index] === Biome.Rift || z > size * .82 ? [241, 122, 94]
        : [235, 167, 105];
      tint[at] = colors[0];
      tint[at + 1] = colors[1];
      tint[at + 2] = colors[2];
      if (expansion?.riverSpans && Math.abs(z - IRON_ISLE.z) < 17 && Math.abs(x - IRON_ISLE.x) < 20) {
        const rim = quarryRim(x + .5 - IRON_ISLE.x, z + .5 - IRON_ISLE.z, tone);
        layers[at] = Math.round(layers[at] * (1 - .33 * rim));
        layers[at + 1] = Math.round(65 * rim);
        for (let c = 0; c < 3; c++) tint[at + c] = Math.round(colors[c] * (1 - rim * QUARRY_TINT[c]));
      }
      tint[at + 3] = Math.round((0.15 + tone * 0.74) * 255);
    }
  }
  if (expansion?.riverSpans) smoothBanks(layers, size);
  return { layers, tint, ...environmentField(map, Terrain, Biome) };
}

function controlTexture(data: Uint8Array, size: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createTerrain(map: GameMap, textures: LandscapeTextures, prepared?: TerrainLayerData, details?: RiverDetail[]) {
  const { size } = map;
  const { layers, tint, cover, mirrors } = prepared ?? terrainLayers(map);
  const layerMap = controlTexture(layers, size);
  const tintMap = controlTexture(tint, size);
  const coverMap = controlTexture(cover, size);
  const reflectionMap = controlTexture(mirrors, size);
  const groundMaterial = new THREE.MeshStandardMaterial({ roughness: 0.96 });
  const quality = { value: 0 };
  function setDetail(reduced: boolean, high: boolean) {
    quality.value = reduced || !textures.field ? 0 : high && textures.slabs ? 2 : 1;
  }
  setDetail(false, true);
  groundMaterial.customProgramCacheKey = () => 'landscape-habitat';
  groundMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uCover: { value: coverMap }, uLayers: { value: layerMap }, uTint: { value: tintMap }, uGrass: { value: textures.grass },
      uDirt: { value: textures.dirt }, uStone: { value: textures.stone },
      uTerrainSize: { value: size }, uGroundQuality: quality,
      uField: { value: textures.field ?? null }, uSlabs: { value: textures.slabs ?? null },
    });
    // 用世界坐标重复细纹理，用网格遮罩决定每种材质出现在哪。
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vTerrain;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrain = vec2(uv.x, 1.0 - uv.y);');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vTerrain;
      ${groundShader.uniforms}
      uniform sampler2D uLayers, uTint, uCover;
      uniform float uTerrainSize;`)
      .replace('#include <map_fragment>', `
        vec2 metres = vTerrain * uTerrainSize;
        vec4 region = texture2D(uTint, vTerrain);
        vec4 blend = texture2D(uLayers, vTerrain);
        ${groundShader.surface}
        ${soilFinish}
      `)
      .replace('#include <roughnessmap_fragment>', groundShader.roughness)
      .replace('#include <normal_fragment_maps>', groundShader.normal);
  };

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), groundMaterial);
  ground.position.set(size / 2, 0, size / 2);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  // 地表覆盖全屏。先画实体和水面，让深度测试剔除被房屋、树冠和河水遮住的纹理采样。
  ground.renderOrder = 2;

  const river = createRiver(map, layerMap, details, reflectionMap);
  river.mesh.renderOrder = 1;
  return {
    ground, layers, cover, river: river.mesh, time: river.clock, detail: river.detail, sky: river.sky, orb: river.orb, setDetail,
    dispose() {
      ground.geometry.dispose(); groundMaterial.dispose(); layerMap.dispose(); tintMap.dispose(); coverMap.dispose(); reflectionMap.dispose();
      river.dispose();
    },
  };
}
