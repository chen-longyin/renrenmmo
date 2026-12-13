// 把 Stylized Nature MegaKit 的精选模型合并成三个运行时资源包。
//
// 用法：node build-nature.mjs [素材库] [输出目录]

import fs from 'node:fs';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, mergeDocuments, prune, quantize, unpartition } from '@gltf-transform/functions';
import sharp from 'sharp';

import { materialOutput, openMaterialStore } from './material-store.mjs';

const store = openMaterialStore(process.argv[2]);
const out = materialOutput(store.root, process.argv[3] ?? new URL('../../packages/client/public/models/nature', import.meta.url));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const packs = {
  trees: [
    'CommonTree_3', 'CommonTree_4', 'CommonTree_5',
    'Pine_4', 'Pine_5', 'GiantPine_4',
    'Birch_3', 'Birch_4', 'Birch_5',
    'DeadTree_3', 'DeadTree_4', 'DeadTree_5',
    'CherryBlossom_4', 'TwistedTree_2', 'TallThick_2',
  ],
  rocks: [
    'Rock_Big_1', 'Rock_Big_2',
    'Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3', 'Rock_Medium_4',
    'Pebble_Round_1', 'Pebble_Round_2', 'Pebble_Round_3',
    'Pebble_Square_1', 'Pebble_Square_2', 'Pebble_Square_3',
  ],
  plants: [
    'Bush_Common', 'Bush_Common_Flowers', 'Bush_Large', 'Bush_Large_Flowers', 'Bush_Long_1',
    'Fern_1', 'Fern_2',
    'Mushroom_Common', 'Mushroom_Laetiporus', 'Mushroom_Oyster', 'Mushroom_RedCap',
    'Flower_1_Single', 'Flower_2_Single', 'Flower_3_Single', 'Flower_4_Single',
    'Flower_6', 'Flower_6_2', 'Flower_7_Single',
    'Plant_1', 'Plant_2', 'Plant_3', 'Plant_4', 'Plant_5', 'Plant_6', 'Plant_7',
    'Grass_Common_Short', 'Grass_Common_Tall', 'Grass_Wide_Short', 'Grass_Wispy_Short',
  ],
};

async function compressTextures(doc, maxSize) {
  for (const texture of doc.getRoot().listTextures()) {
    const image = texture.getImage();
    if (!image) continue;
    const normal = /normal/i.test(texture.getName());
    const pipeline = sharp(image).resize(maxSize, maxSize, { fit: 'inside', withoutEnlargement: true });
    texture
      .setImage(await pipeline.webp({ quality: normal ? 88 : 80, alphaQuality: 92, effort: 6 }).toBuffer())
      .setMimeType('image/webp');
  }
  doc.createExtension(EXTTextureWebP).setRequired(true);
}

async function build(name, modelNames) {
  const doc = new Document();
  const scene = doc.createScene(name);
  for (const modelName of modelNames) {
    const file = store.file(`Stylized Nature MegaKit[Pro]/glTF/${modelName}.gltf`);
    if (!fs.existsSync(file)) throw new Error(`缺少自然素材：${file}`);
    const source = await io.read(file);
    const sourceScene = source.getRoot().getDefaultScene() ?? source.getRoot().listScenes()[0];
    const copied = mergeDocuments(doc, source).get(sourceScene);
    if (!copied) throw new Error(`无法复制自然素材场景：${modelName}`);
    const wrapper = doc.createNode(modelName);
    for (const child of [...copied.listChildren()]) wrapper.addChild(child);
    scene.addChild(wrapper);
    copied.dispose();
  }
  doc.getRoot().setDefaultScene(scene);
  await compressTextures(doc, name === 'plants' ? 256 : 512);
  await doc.transform(
    dedup(),
    prune(),
    unpartition(),
    quantize({ pattern: /^(POSITION|NORMAL|TEXCOORD_\d+|COLOR_\d+)$/ }),
    prune(),
  );
  const binary = await io.writeBinary(doc);
  out.write(`${name}.glb`, binary);
  const size = binary.byteLength;
  console.log(`${name}.glb：${modelNames.length} 个模型，${(size / 1024 / 1024).toFixed(2)} MB`);
  return size;
}

let total = 0;
for (const [name, models] of Object.entries(packs)) total += await build(name, models);
if (total > 8 * 1024 * 1024) throw new Error(`自然资源共 ${(total / 1024 / 1024).toFixed(2)} MB，超过 8 MB 上限`);
console.log(`自然资源生成完成：${(total / 1024 / 1024).toFixed(2)} MB`);
