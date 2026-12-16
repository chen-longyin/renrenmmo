// 从素材库的 GLB 精选怪物与委托台，不创建任何新几何体。
//
// 用法：node build-creatures.mjs [素材库] [输出目录] [--variants-only]

import fs from 'node:fs';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, getBounds, prune, quantize, resample } from '@gltf-transform/functions';
import sharp from 'sharp';
import { bakeCreatureSkin } from './creature-skins/bake.mjs';

import { materialBatch, openMaterialStore } from './material-store.mjs';

const variantsOnly = process.argv.includes('--variants-only');
const [directory, localOut] = process.argv.slice(2).filter(arg => arg !== '--variants-only');
const store = openMaterialStore(directory);
const batch = materialBatch(store.root);
const out = batch.output(localOut ?? new URL('../../packages/client/public/models', import.meta.url));
const animals = 'Ultimate Animated Animal Pack[Standard]/glTF';
const monsters = 'Ultimate Monsters';
const io = new NodeIO().registerExtensions([KHRMeshQuantization, EXTTextureWebP]);
const specs = [
  { id: 'wolf', input: animals + '/Wolf.gltf', height: 1.2,
    clips: { Idle: 'Idle', Move: 'Gallop', Walk: 'Walk', Attack: 'Attack', Hit: 'Idle_HitReact1', Death: 'Death' } },
  { id: 'slime', input: monsters + '/Blob/glTF/GreenBlob.gltf', height: 0.9,
    clips: { Idle: 'Idle', Move: 'Walk', Attack: 'Bite_Front', Hit: 'HitRecieve', Death: 'Death' } },
  { id: 'mushroom', input: monsters + '/Blob/glTF/Mushnub.gltf', height: 1.1,
    clips: { Idle: 'Idle', Move: 'Walk', Attack: 'Bite_Front', Hit: 'HitRecieve', Death: 'Death' } },
  { id: 'bull', input: animals + '/Bull.gltf', height: 1.5,
    clips: { Idle: 'Idle', Move: 'Gallop', Walk: 'Walk', Attack: 'Attack_Headbutt', Hit: 'Idle_HitReact1', Death: 'Death' } },
  { id: 'ghost', input: monsters + '/Flying/glTF/Ghost.gltf', height: 1.4, hover: 0.18,
    clips: { Idle: 'Flying_Idle', Move: 'Fast_Flying', Attack: 'Punch', Hit: 'HitReact', Death: 'Death' } },
  { id: 'skullGhost', input: monsters + '/Flying/glTF/Ghost_Skull.gltf', height: 1.6, hover: 0.2,
    clips: { Idle: 'Flying_Idle', Move: 'Fast_Flying', Attack: 'Headbutt', Hit: 'HitReact', Death: 'Death' } },
  { id: 'demon', input: monsters + '/Big/glTF/Demon.gltf', height: 1.9,
    clips: { Idle: 'Idle', Move: 'Run', Walk: 'Walk', Attack: 'Punch', Hit: 'HitReact', Death: 'Death' } },
  { id: 'ancientDragon', input: monsters + '/Flying/glTF/Dragon_Evolved.gltf', height: 3.8, hover: 0.12,
    clips: { Idle: 'Flying_Idle', Move: 'Fast_Flying', Attack: 'Headbutt', Cast: 'Punch', Hit: 'HitReact', Death: 'Death' } },
];
// 新形态直接沿用同一素材家族的动作命名，体型独立按游戏中的单位换算。
const variants = [
  ['slimeRose', 'Blob/glTF/PinkBlob.gltf', 'slime', .91],
  ['slimeThorn', 'Blob/glTF/GreenSpikyBlob.gltf', 'slime', .98],
  ['mushroomBloom', 'Blob/glTF/Mushnub_Evolved.gltf', 'mushroom', 1.18],
  ['mushroomKing', 'Big/glTF/MushroomKing.gltf', 'demon', 1.36],
  ['demonAzure', 'Big/glTF/BlueDemon.gltf', 'demon', 1.92],
  ['dragonYoung', 'Flying/glTF/Dragon.gltf', 'ancientDragon', 3.38],
].map(([id, file, base, height]) => ({ ...specs.find(spec => spec.id === base), id, input: monsters + '/' + file, height }));

function normalizeScene(doc, targetHeight, hover = 0) {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  if (!scene) throw new Error('素材没有场景');
  const bounds = getBounds(scene);
  const height = bounds.max[1] - bounds.min[1];
  if (!(height > 0)) throw new Error('素材没有有效高度');
  const scale = targetHeight / height;
  const children = [...scene.listChildren()];
  const wrapper = doc.createNode('ModelRoot').setScale([scale, scale, scale])
    .setTranslation([0, hover - bounds.min[1] * scale, 0]);
  for (const child of children) wrapper.addChild(child);
  scene.addChild(wrapper);
}

function selectAnimations(doc, clipMap) {
  const byName = new Map(doc.getRoot().listAnimations().map((animation) => [animation.getName(), animation]));
  const keep = new Set();
  for (const [output, source] of Object.entries(clipMap)) {
    const animation = byName.get(source);
    if (!animation) throw new Error(`缺少动作 ${source}`);
    animation.setName(output);
    keep.add(animation);
  }
  for (const animation of doc.getRoot().listAnimations()) if (!keep.has(animation)) animation.dispose();
}

function triangleCount(doc) {
  let count = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) count += (primitive.getIndices()?.getCount() ?? primitive.getAttribute('POSITION').getCount()) / 3;
  }
  return Math.round(count);
}

async function buildCreature(spec) {
  const { data, origin } = store.read(spec.input);
  const doc = await io.readBinary(data);
  selectAnimations(doc, spec.clips);
  normalizeScene(doc, spec.height, spec.hover);
  const skin = await bakeCreatureSkin(doc, spec.id);
  if (skin) doc.createExtension(EXTTextureWebP).setRequired(true);
  await doc.transform(
    resample(),
    prune(),
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE] }),
    quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, quantizeWeight: 10 }),
  );
  const bytes = await io.writeBinary(doc);
  const output = `monster_${spec.id}.glb`;
  out.write(output, bytes);
  console.log(`${output}  ${(bytes.byteLength / 1024).toFixed(1)} KB`);
  return {
    id: spec.id,
    output,
    ...origin,
    license: 'CC0-1.0',
    clips: Object.keys(spec.clips),
    triangles: triangleCount(doc),
    bytes: bytes.byteLength,
    ...(skin ? { skin } : {}),
  };
}

async function compressTextures(doc) {
  if (!doc.getRoot().listTextures().length) return;
  doc.createExtension(EXTTextureWebP).setRequired(true);
  for (const texture of doc.getRoot().listTextures()) {
    const image = texture.getImage();
    if (!image) continue;
    texture.setImage(await sharp(image).resize({ width: 256, height: 256, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 88, alphaQuality: 95 }).toBuffer()).setMimeType('image/webp');
  }
}

async function buildContractStand() {
  const input = 'Fantasy Props MegaKit[Pro]/Exports/glTF/BookStand.gltf';
  const { data, origin } = store.read(input);
  const doc = await io.readBinary(data);
  normalizeScene(doc, 1.25);
  await compressTextures(doc);
  await doc.transform(prune(), dedup(), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }));
  const bytes = await io.writeBinary(doc);
  if (bytes.byteLength > 1024 * 1024) throw new Error('委托台超过 1 MiB 上限');
  const output = 'quest_contract_stand.glb';
  out.write(output, bytes);
  console.log(`${output}  ${(bytes.byteLength / 1024).toFixed(1)} KB`);
  return { id: 'contractStand', output, ...origin,
    license: 'CC0-1.0', triangles: triangleCount(doc), bytes: bytes.byteLength };
}

const manifestFile = 'creatures-manifest.json';
const previous = variantsOnly ? JSON.parse(fs.readFileSync(out.file(manifestFile), 'utf8')).assets : [];
function existingAsset(id) {
  const asset = previous.find(entry => entry.id === id);
  if (!asset || fs.statSync(out.file(asset.output)).size !== asset.bytes) throw new Error(`缺少已发布的基础资源 ${id}，请先完整构建`);
  return asset;
}
const manifest = variantsOnly ? specs.map(spec => existingAsset(spec.id)) : [];
for (const spec of variantsOnly ? variants : [...specs, ...variants]) manifest.push(await buildCreature(spec));
const creatureBytes = manifest.reduce((sum, entry) => sum + entry.bytes, 0);
if (creatureBytes > 8 * 1024 * 1024) throw new Error(`怪物模型合计 ${(creatureBytes / 1048576).toFixed(2)} MiB，超过 8 MiB 上限`);
manifest.push(variantsOnly ? existingAsset('contractStand') : await buildContractStand());
out.write(manifestFile, JSON.stringify({ generatedBy: 'tools/models/build-creatures.mjs', assets: manifest }, null, 2) + '\n');
batch.commit();
console.log(`怪物合计 ${(creatureBytes / 1048576).toFixed(2)} MiB`);
