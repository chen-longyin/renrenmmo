// 把 Quaternius Modular Character Outfits - Fantasy Source 模块合并成游戏运行时资源。
//
// 用法：node build-outfits.mjs <素材总目录> [输出目录]
// 八个 GLB 与旧资源分开发布，只保留原始网格、骨骼和 PBR 贴图；不创建替代几何体。

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, mergeDocuments, prune, quantize, unpartition } from '@gltf-transform/functions';
import sharp from 'sharp';
import { outfitIcon } from './outfit-icons.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourceRoot = process.argv[2];
const catalogFile = path.join(here, '../../packages/client/src/outfitCatalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
const outDir = process.argv[3] ?? path.join(here, '../../packages/client/public/models', catalog.directory);
if (!sourceRoot) {
  console.error('用法：node build-outfits.mjs <素材总目录> [输出目录]');
  process.exit(1);
}

const packName = 'Modular Character Outfits - Fantasy[Source]';
const candidates = [
  sourceRoot,
  path.join(sourceRoot, packName),
  path.join(sourceRoot, packName, packName),
];
const packDir = candidates.find((entry) => fs.existsSync(path.join(entry, 'Exports/glTF (Godot-Unreal)/Modular Parts')));
if (!packDir) throw new Error(`找不到 ${packName} 的 glTF 模块目录`);
const modelDir = path.join(packDir, 'Exports/glTF (Godot-Unreal)/Modular Parts');
const licenseFile = path.join(packDir, 'License_Source.txt');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const ICON_SIZE = 64;
const ICON_COLUMNS = 6;

const bundles = catalog.bundles;
const textureCache = new Map();

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function triangleCount(doc) {
  let count = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      count += (primitive.getIndices()?.getCount() ?? primitive.getAttribute('POSITION').getCount()) / 3;
    }
  }
  return Math.round(count);
}

async function compressTextures(doc) {
  if (!doc.getRoot().listTextures().length) return;
  doc.createExtension(EXTTextureWebP).setRequired(true);
  for (const texture of doc.getRoot().listTextures()) {
    const image = texture.getImage();
    if (!image) continue;
    const dataMap = /normal|orm|rough|metal/i.test(texture.getName());
    const key = createHash('sha256').update(image).update(String(dataMap)).digest('hex');
    let compressed = textureCache.get(key);
    if (!compressed) {
      compressed = await sharp(image)
        .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: dataMap ? 91 : 88, alphaQuality: 96, effort: 6 }).toBuffer();
      textureCache.set(key, compressed);
    }
    texture.setImage(compressed).setMimeType('image/webp');
  }
}

async function buildBundle(name, parts) {
  const doc = new Document();
  const scene = doc.createScene(name);
  const sources = [];
  for (const [part, sourceName] of Object.entries(parts)) {
    const file = path.join(modelDir, `${sourceName}.gltf`);
    if (!fs.existsSync(file)) throw new Error(`缺少服装素材：${file}`);
    const source = await io.read(file);
    // 源服装里个别部件带跑步演示，不能合并进人物的正式动作或保留无用关键帧。
    for (const animation of source.getRoot().listAnimations()) animation.dispose();
    const sourceScene = source.getRoot().getDefaultScene() ?? source.getRoot().listScenes()[0];
    const copied = mergeDocuments(doc, source).get(sourceScene);
    if (!copied) throw new Error(`无法复制服装素材：${sourceName}`);
    const wrapper = doc.createNode(`Outfit_${part}`);
    for (const child of [...copied.listChildren()]) wrapper.addChild(child);
    scene.addChild(wrapper);
    copied.dispose();
    sources.push({
      part,
      file: path.relative(sourceRoot, file),
      gltfSha256: sha256(file),
      binSha256: sha256(path.join(modelDir, `${sourceName}.bin`)),
      textures: (JSON.parse(fs.readFileSync(file, 'utf8')).images ?? []).map(({ uri }) => {
        const textureFile = path.join(modelDir, decodeURIComponent(uri));
        return { file: path.relative(sourceRoot, textureFile), sha256: sha256(textureFile) };
      }),
    });
  }
  doc.getRoot().setDefaultScene(scene);
  await compressTextures(doc);
  await doc.transform(
    dedup(),
    prune(),
    unpartition(),
    quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, quantizeWeight: 10 }),
    prune(),
  );
  const bytes = await io.writeBinary(doc);
  if (bytes.byteLength > 3 * 1024 * 1024) throw new Error(`${name} 超过 3 MiB 上限`);
  fs.mkdirSync(outDir, { recursive: true });
  const output = `${name}.glb`;
  fs.writeFileSync(path.join(outDir, output), bytes);
  const entry = { output, sources, license: 'CC0-1.0', triangles: triangleCount(doc), bytes: bytes.byteLength };
  console.log(`${output}  ${(bytes.byteLength / 1024).toFixed(1)} KB，${entry.triangles} 个三角形`);
  return entry;
}

async function writeOutfitIcons() {
  const documents = new Map();
  for (const name of Object.keys(bundles)) documents.set(name, await io.read(path.join(outDir, `${name}.glb`)));
  const specs = [];
  for (const material of ['cloth', 'leather', 'plate']) {
    for (const tier of [1, 2]) {
      for (const slot of ['head', 'chest', 'hands', 'legs', 'feet']) specs.push({ material, tier, slot });
    }
  }
  const icons = [];
  for (const spec of specs) icons.push(await outfitIcon(spec, documents, catalog));
  const rows = Math.ceil(icons.length / ICON_COLUMNS);
  const uiDir = path.resolve(outDir, '../../ui');
  fs.mkdirSync(uiDir, { recursive: true });
  await sharp({
    create: {
      width: ICON_COLUMNS * ICON_SIZE,
      height: rows * ICON_SIZE,
      channels: 4,
      background: '#00000000',
    },
  }).composite(icons.map((input, index) => ({
    input,
    left: (index % ICON_COLUMNS) * ICON_SIZE,
    top: Math.floor(index / ICON_COLUMNS) * ICON_SIZE,
  }))).webp({ quality: 95, alphaQuality: 100 }).toFile(path.join(uiDir, 'quaternius-outfits-v2.webp'));
  console.log(`quaternius-outfits-v2.webp  ${icons.length} 枚图标，${ICON_COLUMNS} 列 ${rows} 行`);
}

if (!fs.existsSync(licenseFile)) throw new Error(`缺少素材许可证：${licenseFile}`);
const assets = [];
for (const [name, parts] of Object.entries(bundles)) assets.push(await buildBundle(name, parts));
await writeOutfitIcons();
const total = assets.reduce((sum, entry) => sum + entry.bytes, 0);
if (total > 12 * 1024 * 1024) throw new Error(`服装模型共 ${(total / 1048576).toFixed(2)} MiB，超过 12 MiB 上限`);
fs.copyFileSync(licenseFile, path.join(outDir, 'LICENSE.txt'));
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({
  generatedBy: 'tools/models/build-outfits.mjs',
  sourcePack: packName,
  catalogSha256: sha256(catalogFile),
  builderSha256: sha256(fileURLToPath(import.meta.url)),
  license: { file: path.relative(sourceRoot, licenseFile), sha256: sha256(licenseFile), id: 'CC0-1.0' },
  assets,
}, null, 2) + '\n');
console.log(`服装模型合计 ${(total / 1048576).toFixed(2)} MiB`);
