import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyMap, generateMap } from '@mmo/shared';
import type { GameMap } from '@mmo/shared';
import { createLandscape } from '../src/landscape';
import { LandscapeChunks } from '../src/landscapeChunks';
import { loadNatureAssets, NATURE_PLANTS, NATURE_ROCKS, NATURE_TREES } from '../src/natureAssets';
import { Scenery, SceneryResources } from '../src/scenery';
import { VillageBuildings } from '../src/villageBuildings';

afterEach(() => vi.restoreAllMocks());

function useModelFiles(missing?: string) {
  const loader = new GLTFLoader().register(parser => {
    parser.loadTextureImage = async () => new THREE.Texture();
    return { name: 'test-texture' };
  });
  return vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async url => {
    if (missing && url.endsWith(missing)) throw new Error('模拟资源包加载失败');
    const file = new URL('../public/models/' + url.split('models/').at(-1), import.meta.url);
    return loader.parseAsync(Uint8Array.from(readFileSync(file)).buffer, '');
  });
}

describe('地图精细模型', () => {
  it('拉远镜头和降低画质都保留同一套真实树木、岩石和花草实例', async () => {
    useModelFiles();
    vi.spyOn(THREE.TextureLoader.prototype, 'load').mockReturnValue(new THREE.Texture());
    const nature = (await loadNatureAssets())!;
    expect(nature.trees.size).toBe(NATURE_TREES.length);
    expect(nature.rocks.size).toBe(NATURE_ROCKS.length);
    expect(nature.plants.size).toBe(NATURE_PLANTS.length);
    const map: GameMap = { ...emptyMap(64, 42), obstacles: [
      { kind: 'tree', x: 30, z: 32, w: 1, d: 1, h: 5 },
      { kind: 'rock', x: 35, z: 32, w: 2, d: 2, h: 2 },
    ] };
    const texture = new THREE.Texture();
    const scene = createLandscape(map, { wood: texture, dirt: texture, stone: texture, grass: texture }, nature);
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 500);
    const sample = (distance: number, reduced: boolean) => {
      camera.position.set(32, distance * .8, 32 + distance * .6);
      camera.lookAt(32, 0, 32);
      scene.setReducedDetail(reduced);
      scene.update(camera, 1, { x: 32, z: 32 }, .016);
      const batches: THREE.InstancedMesh[] = [];
      scene.group.traverseVisible(node => { if (node instanceof THREE.InstancedMesh) batches.push(node); });
      return batches;
    };
    const near = sample(16, false);
    const far = sample(88, false);
    for (const models of [nature.trees, nature.rocks, nature.plants]) {
      const shapes = new Set([...models.values()].flatMap(model => model.parts.map(part => part.geometry)));
      expect(far.some(mesh => shapes.has(mesh.geometry))).toBe(true);
    }
    expect(near.length).toBeGreaterThan(0);
    expect(near.every(mesh => far.includes(mesh))).toBe(true);
    expect(far.every(mesh => mesh.frustumCulled && mesh.boundingSphere)).toBe(true);
    expect(sample(88, true).map(mesh => mesh.id)).toEqual(far.map(mesh => mesh.id));
    scene.dispose();
  });

  it('屏幕边缘保留能向画面内投影的物件，连投影都出屏后才整批裁剪', () => {
    const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
    const scenery = new Scenery();
    scenery.add('wood', [0, 5, 0], [1, 10, 1], 0xffffff);
    scenery.build(resources);
    const mesh = scenery.group.children[0] as THREE.InstancedMesh;
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 50);
    const lookAt = (x: number, z: number) => {
      camera.position.set(x, 20, z);
      camera.lookAt(x, 0, z);
      camera.updateMatrixWorld();
      const view = new THREE.Frustum().setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      scenery.update(view);
      return view;
    };
    expect(lookAt(5, -4).intersectsBox(mesh.boundingBox!)).toBe(false);
    expect(mesh.visible).toBe(true);
    lookAt(12, -4);
    expect(mesh.visible).toBe(false);
    lookAt(0, 0);
    expect(mesh.visible).toBe(true);
    scenery.dispose();
    resources.dispose();
  });

  it('单个资源包失败不影响其他类别，缺失的模型允许单独回退', async () => {
    useModelFiles('rocks.glb');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nature = (await loadNatureAssets())!;
    const scenery = new Scenery(nature);
    expect(scenery.addNature('tree', NATURE_TREES[0], [0, 0, 0], [1, 1, 1], 0)).toBe(true);
    expect(scenery.addNature('rock', NATURE_ROCKS[0], [1, 0, 0], [1, 1, 1], 0)).toBe(false);
    expect(nature.plants.size).toBe(NATURE_PLANTS.length);
  });

  it('远端可见房屋使用完整外观，靠近才加载室内，进出屋保留遮挡处理', async () => {
    const loads = useModelFiles();
    const house = generateMap(20261127).obstacles.find(o => o.kind === 'house')!;
    const buildings = new VillageBuildings([house]);
    const placeholder = buildings.group.children[0];
    const { x, z } = placeholder.position;
    const camera = new THREE.PerspectiveCamera(35, 1, 1, 500);
    camera.position.set(x, 60, z + 100);
    camera.lookAt(x, 0, z);
    camera.updateMatrixWorld();
    const view = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const outside = { x, z: z + 35 };
    await loads.mock.results[0].value;
    buildings.update(camera, view, outside, .1);
    const exterior = buildings.group.getObjectByName(house.houseId)!;
    expect(placeholder.visible).toBe(false);
    expect(exterior.visible).toBe(true);
    expect(exterior.children.find(child => child.name.startsWith('details'))?.visible).toBe(true);
    expect(loads).toHaveBeenCalledTimes(1);
    buildings.update(camera, view, { x, z }, .1);
    await loads.mock.results[1].value;
    for (let i = 0; i < 8; i++) buildings.update(camera, view, { x, z }, .1);
    const roof = exterior.children.find(child => child.name.startsWith('roof'))!;
    const interior = buildings.group.children.find(child => child !== exterior && child !== placeholder)!;
    expect(roof.visible).toBe(false);
    expect(interior.visible).toBe(true);
    buildings.update(camera, view, outside, .1);
    expect(interior.visible).toBe(false);
    expect(roof.visible).toBe(true);
    expect(exterior.visible).toBe(true);
    expect(placeholder.visible).toBe(false);
    buildings.dispose();
  });

  it('全图区块优先加载镜头照到的远端，移出视野后释放，原核心区也动态加载', () => {
    const loaded = new Map<string, Scenery>();
    const chunks = new LandscapeChunks(512, (x, z) => {
      const scenery = new Scenery();
      loaded.set(`${x}:${z}`, scenery);
      return scenery;
    });
    const camera = new THREE.OrthographicCamera(-8, 8, 8, -8, 1, 100);
    const look = (x: number, z: number) => {
      camera.position.set(x, 80, z);
      camera.lookAt(x, 0, z);
      camera.updateMatrixWorld();
      return new THREE.Frustum().setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
    };
    const player = { x: 32, z: 32 };
    chunks.update(look(288, 32), player);
    expect([...loaded.keys()]).toEqual(['4:0']);
    const release = vi.spyOn(loaded.get('4:0')!, 'dispose');
    chunks.update(look(160, 160), player);
    expect(release).toHaveBeenCalledOnce();
    expect(loaded.has('2:2')).toBe(true);
    chunks.update(look(32, 32), player);
    expect(loaded.has('0:0')).toBe(true);
    chunks.dispose();
  });

  it('724 米地图只扫描末行末列的 20 米高度，所有裁剪包围盒有限', () => {
    const map = generateMap(20261127), frustum = new THREE.Frustum();
    const boxes: THREE.Box3[] = [];
    vi.spyOn(frustum, 'intersectsBox').mockImplementation(box => { boxes.push(box); return false; });
    const chunks = new LandscapeChunks(map.size, () => new Scenery(), map.expansion!.elevation);
    chunks.update(frustum, { x: 710, z: 710 });
    expect(boxes).toHaveLength(12 * 12);
    expect(boxes.every(box => [...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite))).toBe(true);
    const edge = boxes.at(-1)!;
    expect(edge.max.x - edge.min.x).toBeLessThan(64);
    expect(edge.max.z - edge.min.z).toBeLessThan(64);
    chunks.dispose();
  });

  it('卸载一个区块不会销毁另一区块使用的几何与材质', () => {
    const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
    const create = (x: number) => {
      const scenery = new Scenery();
      scenery.add('stone', [x, 0, 0], [1, 1, 1], 0xffffff);
      scenery.build(resources);
      expect(scenery.group.children).toHaveLength(1);
      return scenery;
    };
    const a = create(0), b = create(64);
    const part = resources.part('stone');
    const releaseGeometry = vi.spyOn(part.geometry, 'dispose');
    const releaseMaterial = vi.spyOn(part.material, 'dispose');
    a.dispose();
    expect((b.group.children[0] as THREE.InstancedMesh).geometry).toBe(part.geometry);
    expect(releaseGeometry).not.toHaveBeenCalled();
    expect(releaseMaterial).not.toHaveBeenCalled();
    b.dispose();
    resources.dispose();
    expect(releaseGeometry).toHaveBeenCalledOnce();
    expect(releaseMaterial).toHaveBeenCalledOnce();
  });
});
