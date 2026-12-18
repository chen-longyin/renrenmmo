import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { Box3, Mesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { AVATAR_MODELS, ITEMS, ITEM_IDS } from '@mmo/shared';
import { BASE_BODY_LAYERS, itemModelRef, npcOutfitRef, outfitTargetBoneName, wornModelRef } from '../src/equipmentModels';
import catalog from '../src/outfitCatalog.json';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));

function glbJson(file: string): {
  scenes?: Array<{ extras?: { cuttingEdge?: unknown; shieldGrip?: { position: number[]; rotation: number[] } } }>;
  nodes?: Array<{ name?: string; mesh?: number; skin?: number }>;
  skins?: Array<{ joints: number[] }>;
  animations?: unknown[];
  materials?: Array<{ normalTexture?: unknown; pbrMetallicRoughness?: { metallicRoughnessTexture?: unknown } }>;
} {
  const data = fs.readFileSync(file);
  expect(data.subarray(0, 4).toString('ascii'), file).toBe('glTF');
  expect(data.readUInt32LE(16), file).toBe(0x4e4f534a);
  const length = data.readUInt32LE(12);
  return JSON.parse(data.subarray(20, 20 + length).toString('utf8').trim());
}

describe('道具发布素材', () => {
  it('合并服装骨架的运行时重名后缀不会破坏原骨骼名', () => {
    expect(outfitTargetBoneName('root', 'root')).toBe('root');
    expect(outfitTargetBoneName('spine_01', 'root')).toBe('spine_01');
    expect(outfitTargetBoneName('root_3', 'root_3')).toBe('root');
    expect(outfitTargetBoneName('thumb_04_leaf_r_3', 'root_3')).toBe('thumb_04_leaf_r');
  });

  it('每种物品都映射到可按需载入的 Quaternius GLB', () => {
    for (const id of ITEM_IDS) {
      const ref = itemModelRef(id);
      const file = path.join(publicDir, 'models', ref.file);
      expect(fs.existsSync(file), `${id} 缺少模型`).toBe(true);
      expect(fs.readFileSync(file).subarray(0, 4).toString('ascii')).toBe('glTF');
      for (const part of ref.parts ?? []) expect(fs.readFileSync(file).includes(Buffer.from(part)), `${id} 缺少 ${part}`).toBe(true);
    }
  });

  it('斧头模型记录真实刃口，挥砍拖尾不会沿着斧柄绘制', () => {
    for (let tier = 1; tier <= 7; tier++) {
      const file = path.join(publicDir, 'models', `item_axe_${tier}.glb`);
      const edge = glbJson(file).scenes?.[0]?.extras?.cuttingEdge;
      expect(edge, `axe_${tier} 缺少刃口`).toEqual([
        [expect.any(Number), expect.any(Number), expect.any(Number)],
        [expect.any(Number), expect.any(Number), expect.any(Number)],
      ]);
    }
  });

  it('五款盾牌分别对准真实握把截面，资源清单与生成脚本保持一致', async () => {
    const positions: number[][] = [];
    const modelDir = path.join(publicDir, 'models');
    const manifest = JSON.parse(fs.readFileSync(path.join(modelDir, 'weapons-manifest.json'), 'utf8'));
    expect(manifest.builderSha256).toBe(createHash('sha256').update(fs.readFileSync(fileURLToPath(new URL('../../../tools/models/build-weapons.mjs', import.meta.url)))).digest('hex'));
    for (let tier = 1; tier <= 5; tier++) {
      const file = path.join(modelDir, `item_shield_${tier}.glb`), json = glbJson(file);
      const grip = json.scenes![0]!.extras!.shieldGrip!;
      expect(grip.position).toHaveLength(3);
      expect(grip.position.every(Number.isFinite)).toBe(true);
      expect(grip.position[0]).toBeGreaterThan(0);
      expect(grip.position[2]).toBeLessThan(0);
      expect(grip.rotation).toEqual([0, 0, 0, 1]);
      expect(manifest.assets.find((asset: { id: string }) => asset.id === `shield_${tier}`).bytes).toBe(fs.statSync(file).size);
      // 从发布 GLB 回读量化后的握带顶点，实际截面必须在握点高度包围手心。
      const bytes = fs.readFileSync(file);
      const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
      const palm = new Vector3().fromArray(grip.position);
      const corners = new Map<string, Vector3>();
      scene.updateMatrixWorld(true);
      scene.traverse(mesh => {
        if (!(mesh instanceof Mesh)) return;
        const attr = mesh.geometry.getAttribute('position');
        for (let i = 0; i < attr.count; i++) {
          const v = new Vector3().fromBufferAttribute(attr, i).applyMatrix4(mesh.matrixWorld);
          if (Math.abs(v.y - palm.y) < 0.0001 && v.distanceTo(palm) < 0.04)
            corners.set(v.toArray().join(), v);
        }
      });
      expect(corners.size, file).toBe(4);
      const section = new Box3().setFromPoints([...corners.values()]);
      expect(section.getCenter(new Vector3()).distanceTo(palm), file).toBeLessThan(0.0001);
      positions.push(grip.position);
    }
    expect(new Set(positions.map(p => JSON.stringify(p))).size).toBe(5);
  });

  it('男女角色的每件护甲都有对应的真实蒙皮部件', () => {
    for (const id of ITEM_IDS) {
      if (!ITEMS[id].material) continue;
      for (const model of AVATAR_MODELS) {
        const ref = wornModelRef(id, model);
        expect(ref, `${id} 缺少 ${model} 穿戴映射`).not.toBeNull();
        const file = path.join(publicDir, 'models', ref!.file);
        for (const part of ref!.parts) expect(fs.readFileSync(file).includes(Buffer.from(part)), `${id} 缺少 ${part}`).toBe(true);
        expect(itemModelRef(id).parts).toEqual(ref!.parts);
      }
    }
  });

  it('八个 Source 服装包具备原材质、骨骼、可审计来源且不夹带演示动画', () => {
    const dir = path.join(publicDir, 'models', catalog.directory);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as {
      sourcePack: string; catalogSha256: string; builderSha256: string;
      license: { id: string; sha256: string };
      assets: Array<{ output: string; bytes: number; sources: Array<{ gltfSha256: string; binSha256: string; textures: Array<{ sha256: string }> }> }>;
    };
    expect(manifest.license.id).toBe('CC0-1.0');
    expect(manifest.sourcePack).toBe('Modular Character Outfits - Fantasy[Source]');
    const hash = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    expect(hash(path.join(dir, 'LICENSE.txt'))).toBe(manifest.license.sha256);
    expect(hash(fileURLToPath(new URL('../src/outfitCatalog.json', import.meta.url)))).toBe(manifest.catalogSha256);
    expect(hash(fileURLToPath(new URL('../../../tools/models/build-outfits.mjs', import.meta.url)))).toBe(manifest.builderSha256);
    expect(manifest.assets).toHaveLength(8);
    expect(manifest.assets.reduce((sum, asset) => sum + asset.bytes, 0)).toBeLessThanOrEqual(12 * 1024 * 1024);
    for (const asset of manifest.assets) {
      const file = path.join(dir, asset.output);
      expect(fs.statSync(file).size).toBe(asset.bytes);
      expect(asset.bytes).toBeLessThanOrEqual(3 * 1024 * 1024);
      const gltf = glbJson(file);
      expect(gltf.animations ?? []).toHaveLength(0);
      expect(gltf.skins!.every(skin => skin.joints.length === 65)).toBe(true);
      expect(gltf.nodes!.filter(node => node.mesh !== undefined).every(node => node.skin !== undefined)).toBe(true);
      for (const material of gltf.materials!) {
        expect(material.normalTexture).toBeDefined();
        expect(material.pbrMetallicRoughness?.metallicRoughnessTexture).toBeDefined();
      }
      for (const source of asset.sources) {
        expect(source.gltfSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(source.binSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(source.textures.length).toBeGreaterThan(0);
        for (const texture of source.textures) expect(texture.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it('NPC 农夫服的四个部件齐全，旧服装和图标仍兼容已打开的旧客户端', () => {
    for (const model of AVATAR_MODELS) {
      const ref = npcOutfitRef(model), file = path.join(publicDir, 'models', ref.file);
      expect(ref.parts).toHaveLength(4);
      expect(ref.covers).toEqual(BASE_BODY_LAYERS);
      for (const part of ref.parts) {
        expect(glbJson(file).nodes!.some(node => node.name === part)).toBe(true);
      }
    }
    for (const model of AVATAR_MODELS) for (const style of ['peasant', 'ranger']) {
      expect(fs.existsSync(path.join(publicDir, 'models/outfits', `${model}_${style}.glb`))).toBe(true);
    }
    expect(fs.existsSync(path.join(publicDir, 'ui/quaternius-outfits.webp'))).toBe(true);
  });

  it('八套服装的全部骨骼都能在同造型的三种身体中绑定，人物的 38 段动作保留', () => {
    for (const model of AVATAR_MODELS) {
      for (const body of ['', '_regular', '_teen']) {
        const character = glbJson(path.join(publicDir, 'models/characters-v2', `human_${model}${body}.glb`));
        const bones = new Set(character.skins!.flatMap(skin => skin.joints.map(joint => character.nodes![joint]!.name)));
        expect(character.animations).toHaveLength(38);
        for (const style of ['peasant', 'ranger', 'wizard', 'knight']) {
          const outfit = glbJson(path.join(publicDir, 'models', catalog.directory, `${model}_${style}.glb`));
          for (const skin of outfit.skins!) for (const joint of skin.joints) {
            const name = outfit.nodes![joint]!.name;
            expect(bones.has(name), `${model}${body}/${style} 缺少 ${name}`).toBe(true);
          }
        }
      }
    }
  });

  it('道具和中世纪武器都有可审计的 CC0 来源清单', () => {
    const modelDir = path.join(publicDir, 'models');
    const items = JSON.parse(fs.readFileSync(path.join(modelDir, 'items-manifest.json'), 'utf8')) as {
      license: { id: string }; assets: Array<{ output: string; bytes: number }>;
    };
    const weapons = JSON.parse(fs.readFileSync(path.join(modelDir, 'weapons-manifest.json'), 'utf8')) as {
      sourcePage: string; license: string; assets: Array<{ output: string; bytes: number }>;
    };
    expect(items.license.id).toBe('CC0-1.0');
    expect(items.assets).toHaveLength(30);
    expect(weapons.license).toBe('CC0-1.0');
    expect(weapons.sourcePage).toBe('https://quaternius.itch.io/lowpoly-medieval-weapons');
    expect(weapons.assets).toHaveLength(26);
    expect(weapons.assets.reduce((sum, asset) => sum + asset.bytes, 0)).toBeLessThanOrEqual(3 * 1024 * 1024);
    const firearms = JSON.parse(fs.readFileSync(path.join(modelDir, 'firearms-manifest.json'), 'utf8'));
    expect(firearms.license).toBe('CC0-1.0');
    expect(firearms.assets).toHaveLength(7);
    for (const pistol of firearms.assets) {
      expect(pistol.bytes).toBeLessThan(256 * 1024);
      expect(fs.statSync(path.join(modelDir, pistol.output)).size).toBe(pistol.bytes);
      expect(fs.readFileSync(path.join(modelDir, pistol.output)).includes(Buffer.from('Muzzle'))).toBe(true);
      expect(fs.statSync(path.join(publicDir, `ui/${pistol.id}.webp`)).size).toBeGreaterThan(100);
    }
    const advanced = JSON.parse(fs.readFileSync(path.join(modelDir, 'advanced-items-manifest.json'), 'utf8'));
    expect(advanced.license).toBe('CC0-1.0');
    expect(advanced.assets).toHaveLength(8);
    const mage = JSON.parse(fs.readFileSync(path.join(modelDir, 'mage-items-manifest.json'), 'utf8'));
    expect(mage.license).toBe('CC0-1.0'); expect(mage.assets).toHaveLength(2);
    const staves = JSON.parse(fs.readFileSync(path.join(modelDir, 'mage-staff-manifest.json'), 'utf8'));
    expect(staves.license).toBe('CC0-1.0'); expect(staves.assets).toHaveLength(7);
    for (const staff of staves.assets) {
      expect(fs.statSync(path.join(modelDir, staff.output)).size).toBe(staff.bytes);
      expect(fs.statSync(path.join(publicDir, `ui/${staff.id}.webp`)).size).toBeGreaterThan(100);
    }
    const professions = JSON.parse(fs.readFileSync(path.join(modelDir, 'professions-manifest.json'),'utf8'));
    expect(professions.assets.filter((entry: {id:string}) => entry.id.startsWith('bow_'))).toHaveLength(7);
    for (const asset of professions.assets) {
      const data = fs.readFileSync(path.join(modelDir, asset.output));
      expect(createHash('sha256').update(data).digest('hex')).toBe(asset.sha256);
      if (asset.id.startsWith('bow_')) expect(fs.statSync(path.join(publicDir, 'ui', asset.id+'.webp')).size).toBeGreaterThan(100);
    }
    const mining = JSON.parse(fs.readFileSync(path.join(modelDir, 'mining-manifest.json'), 'utf8'));
    expect(mining.assets).toHaveLength(27);
    for (const asset of mining.assets) {
      expect(createHash('sha256').update(fs.readFileSync(path.join(modelDir,asset.output))).digest('hex')).toBe(asset.sha256);
      expect(createHash('sha256').update(fs.readFileSync(path.join(publicDir,'ui',asset.id+'.webp'))).digest('hex')).toBe(asset.icon);
    }
    const sourced = new Set([...mining.assets, ...professions.assets, ...items.assets, ...weapons.assets, ...firearms.assets, ...advanced.assets, ...mage.assets,
      ...staves.assets].map((asset) => asset.output));
    for (const id of ITEM_IDS) {
      const ref = itemModelRef(id);
      if (!ref.parts) expect(sourced.has(ref.file), `${id} 没有来源记录`).toBe(true);
    }
  });

  it('Quaternius 道具、武器和服装图标集已生成', () => {
    for (const name of ['quaternius-items.webp', 'quaternius-weapons.webp', 'quaternius-outfits-v2.webp', 'advanced-items.webp']) {
      expect(fs.statSync(path.join(publicDir, 'ui', name)).size).toBeGreaterThan(10_000);
    }
    expect(fs.existsSync(path.join(publicDir, 'ui', 'armory.webp'))).toBe(false);
  });
});

describe('职业装配发布包', () => {
  it('按实际节点变换检查弓与箭袋的米制尺寸，禁止源文件的百倍缩放回流', async () => {
    const base = path.join(publicDir, 'models');
    const manifest = JSON.parse(fs.readFileSync(path.join(base, 'professions-manifest.json'), 'utf8'));
    expect(manifest.assets).toHaveLength(10);
    expect(manifest.poseSha256).toBe(createHash('sha256')
      .update(fs.readFileSync(path.resolve(publicDir, '../src/professionPose.ts'))).digest('hex'));
    for (const { id, output, sha256 } of manifest.assets) {
      const file = path.join(base, output);
      const bytes = fs.readFileSync(file);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256);
      if (id.endsWith('_mail')) {
        const meshes = glbJson(file).nodes!.filter(node => node.mesh !== undefined);
        expect(meshes.length).toBeGreaterThanOrEqual(7);
        expect(meshes.every(node => typeof node.skin === 'number')).toBe(true);
        continue;
      }
      const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
      const size = new Box3().setFromObject(scene, true).getSize(new Vector3());
      if (id === 'quiver') {
        expect(size.length()).toBeGreaterThan(.3);
        expect(size.length()).toBeLessThan(1.25);
      } else {
        expect(size.y).toBeCloseTo([1.15, 1.24, 1.32, 1.36, 1.39, 1.44, 1.5][Number(id.at(-1)) - 1]!, 2);
        expect(Math.max(size.x, size.z)).toBeLessThan(.65);
      }
    }
  });
});
