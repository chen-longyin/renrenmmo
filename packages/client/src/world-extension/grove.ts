import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Point, Space } from '@mmo/shared';
import { groundFor } from './ground';
import { variant, type NatureVariant } from '../natureAssets';

const packs = {
  plants: ['Grass_Common_Short', 'Flower_1_Single', 'Fern_1'],
  rocks: ['Rock_Medium_1'],
  trees: ['CommonTree_3', 'Birch_3'],
} as const;
type Pack = keyof typeof packs;
type Models = Map<string, NatureVariant>;

/** 仅对本次独立解析的 GLB 使用。网格副本与源共享材质，贴图和位图均去重。 */
function assets(scene: THREE.Group, name: Pack) {
  const models: Models = new Map();
  const resources = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>();
  const images = new Set<ImageBitmap>();
  scene.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    resources.add(node.geometry);
    for (const mat of [node.material].flat()) {
      resources.add(mat);
      for (const value of Object.values(mat)) {
        if (!(value instanceof THREE.Texture)) continue;
        resources.add(value);
        if (typeof ImageBitmap !== 'undefined' && value.image instanceof ImageBitmap) images.add(value.image);
      }
    }
  });
  for (const id of packs[name]) {
    const node = scene.getObjectByName(id);
    if (!node) continue;
    try {
      const model = variant(node, name === 'rocks' ? 'box' : 'height');
      for (const part of model.parts) resources.add(part.geometry);
      models.set(id, model);
    } catch (error) {
      console.warn('Skipped nature variant', id, error);
    }
  }
  return {
    models,
    dispose() {
      for (const r of resources) r.dispose();
      for (const img of images) img.close();
      images.clear();
      resources.clear();
      models.clear();
    },
  };
}

async function load(name: Pack, signal: AbortSignal) {
  const response = await fetch(import.meta.env.BASE_URL + 'models/nature/' + name + '.glb', { signal });
  if (!response.ok) throw new Error('GLB ' + response.status);
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  // 解析本身不可中断，返回时再次检查所有权。
  const gltf = await new GLTFLoader().parseAsync(bytes, '');
  return assets(gltf.scene, name);
}

const SIDE = 32;
function scatter(space: Space, kind: Pack, models: Models, x: number, z: number): THREE.Group {
  const group = new THREE.Group();
  const ground = groundFor(space);
  let seed = Math.imul(x, 73856093) ^ Math.imul(z, 19349663) ^ 1763;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const placements = new Map<NatureVariant, THREE.Matrix4[]>();
  function place(id: string, a: number, b: number, size: number) {
    const rotation = random() * 2 * Math.PI;
    const model = models.get(id);
    if (!model) return;
    const entries = placements.get(model) ?? [];
    const matrix = new THREE.Matrix4().makeRotationY(rotation);
    matrix.scale(new THREE.Vector3(size, kind === 'rocks' ? size * .55 : size, size));
    matrix.setPosition(a, ground.height(a, b) - .04, b);
    entries.push(matrix);
    placements.set(model, entries);
  }
  if (kind === 'plants') {
    for (let i = 0; i < 82; i++) {
      const a = x + random() * SIDE, b = z + random() * SIDE;
      const surface = ground.sample(a, b);
      if (surface === 'grass' || surface === 'wet')
        place(packs.plants[i % 9 < 7 ? 0 : i % 9 - 6], a, b, .16 + random() * .28);
    }
  } else {
    // 只在已有水域内放置大物件，桥面、通路和碰撞边界保持不变。
    for (const r of space.blocks) {
      if (r.kind !== 'water' || r.d < 3 || r.w < 1) continue;
      for (const a of [r.x + .32, r.x + r.w - .32]) {
        if (a < x || a >= x + SIDE) continue;
        const step = kind === 'trees' ? 9 : 1;
        for (let i = 0; i < SIDE; i += step) {
          const b = z + i + (kind === 'trees' ? 1.8 + random() * 5.4 : random());
          if (b < r.z + 1 || b > r.z + r.d - 1) continue;
          if (kind === 'trees') {
            if (b > r.z + 3 && b < r.z + r.d - 3 && i + step <= SIDE)
              place(packs.trees[random() > .45 ? 1 : 0], a, b, 3 + random() * 2);
          } else if (random() > .32) {
            place(packs.rocks[0], a + (random() - .5) * .52, b, .16 + random() * .48);
          }
        }
      }
    }
  }
  for (const [model, matrices] of placements) {
    for (const part of model.parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, matrices.length);
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.castShadow = kind !== 'plants' || part.castsShadow;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
  return group;
}

/** 共享仅限同一世界。每类各自就绪，每帧最多实例化三块，移出视野的排队项不再执行。 */
export class Grove {
  readonly group = new THREE.Group();
  private readonly controller = new AbortController();
  private readonly ready = new Map<Pack, Awaited<ReturnType<typeof load>>>();
  private readonly tiles = new Map<string, { request: AbortController; group?: THREE.Group }>();
  private readonly queue = new Map<string, (signal: AbortSignal) => Promise<THREE.Group | undefined>>();
  private readonly sources = new Map<Pack, Promise<Models | undefined>>();
  private last = '';

  constructor(private readonly space: Space, loader = load) {
    const { signal } = this.controller;
    for (const name of Object.keys(packs) as Pack[]) {
      const source = loader(name, signal).then(asset => {
        if (signal.aborted) asset.dispose();
        else {
          this.ready.set(name, asset);
          return asset.models;
        }
      }, error => {
        if (!signal.aborted) console.warn('Optional nature pack unavailable', name, error);
        return undefined;
      });
      this.sources.set(name, source);
    }
  }

  update(at: Point, reduced: boolean): void {
    if (this.controller.signal.aborted) return;
    const cx = Math.floor(at.x / SIDE), cz = Math.floor(at.z / SIDE);
    const key = [cx, cz, reduced].join('/');
    if (key !== this.last) {
      this.last = key;
      this.queue.clear();
      const keep = new Set<string>();
      for (let ring = 0; ring <= (reduced ? 1 : 2); ring++) {
        for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          const x = (cx + i) * SIDE, z = (cz + j) * SIDE;
          for (const [kind, source] of this.sources) {
            if (ring === 2 && kind !== 'trees') continue;
            const id = [x, z, kind].join('/');
            keep.add(id);
            if (this.tiles.has(id)) continue;
            this.queue.set(id, async signal => {
              const models = await source;
              if (!signal.aborted && models) return scatter(this.space, kind, models, x, z);
            });
          }
        }
      }
      for (const id of this.tiles.keys()) if (!keep.has(id)) this.release(id);
    }
    let remaining = 3;
    for (const [id, build] of this.queue) {
      const request = new AbortController();
      this.tiles.set(id, { request });
      void build(request.signal).then(group => {
        if (!group) return;
        const tile = this.tiles.get(id);
        if (tile?.request !== request) {
          freeInstances(group);
          return;
        }
        tile.group = group;
        this.group.add(group);
      }).catch(error => {
        if (!request.signal.aborted) console.warn('Skipped decoration tile', id, error);
      });
      this.queue.delete(id);
      if (!--remaining) break;
    }
  }

  private release(id: string): void {
    const tile = this.tiles.get(id)!;
    this.tiles.delete(id);
    tile.request.abort();
    if (tile.group) freeInstances(tile.group);
  }

  dispose(): void {
    this.controller.abort();
    this.queue.clear();
    this.sources.clear();
    for (const id of this.tiles.keys()) this.release(id);
    for (const asset of this.ready.values()) asset.dispose();
    this.ready.clear();
  }
}

function freeInstances(group: THREE.Group) {
  group.removeFromParent();
  for (const mesh of group.children) if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
}
