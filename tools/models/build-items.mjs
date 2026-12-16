// 把 Quaternius 的道具素材处理成游戏里的单件模型和行囊图标。
//
// 用法：
//   node build-items.mjs [基础库或旧版素材目录] [模型输出目录]
//
// <素材目录> 可以直接指向解压后的素材包，也可以是包含下面文件夹的父目录：
//   Fantasy Props MegaKit[Standard]/ 或 Fantasy Props MegaKit[Pro]/
//
// 原始图集不会被复制进每个 GLB。脚本在顶点上烘焙底色，把金属度和粗糙度
// 归入一张极小的表面调色板，然后量化几何体。

import { calibratedCandle, gameBaseline } from './game-baseline.mjs';
import { materialBatch, materialRoot, openMaterialStore } from './material-store.mjs';
import { applyFinishPalette, finishes, finishU } from './finishes.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, prune, quantize, transformMesh } from '@gltf-transform/functions';
import sharp from 'sharp';
import * as T from 'three';

const sourceDir = materialRoot(process.argv[2]);
const store = fs.existsSync(path.join(sourceDir, '.manifest.json')) ? openMaterialStore(sourceDir) : null;
const outDir = process.argv[3] ?? new URL('../../packages/client/public/models/', import.meta.url);
const candleReference = process.argv.includes('--candle-reference');
if (candleReference && (!store || !process.argv[3] || process.argv[3].startsWith('--')))
  throw Error('生成未校准的烛台必须传入基础库和独立输出目录');
const batch = materialBatch(sourceDir, candleReference ? [new URL('../../packages/client/public/', import.meta.url)] : []);
const outputModels = batch.output(outDir);
const outputIcons = batch.output(path.resolve(outputModels.file('.'), '../ui'));
const pro = !!store || fs.existsSync(path.join(sourceDir, 'License_Pro.txt')) ||
  fs.existsSync(path.join(sourceDir, 'Fantasy Props MegaKit[Pro]/License_Pro.txt'));
const packName = pro ? 'Fantasy Props MegaKit[Pro]' : 'Fantasy Props MegaKit[Standard]';
const packDir = fs.existsSync(path.join(sourceDir, 'Exports/glTF')) ? sourceDir : path.join(sourceDir, packName);
const licenseFile = store ? store.file(packName + '/License_Pro.txt') : path.join(packDir, pro ? 'License_Pro.txt' : 'License_Standard.txt');

/** 文件名里的物品名要和 shared/items.ts 里的 ItemId 一致。 */
const items = [
  { id: 'gold', source: 'Coin_Pile.gltf' },
  { id: 'potion', source: 'Potion_2.gltf' },
  // 青铜剑保留为初始武器；其余武器由 build-weapons.mjs 从中世纪武器包生成。
  { id: 'sword', source: 'Sword_Bronze.gltf' },
  { id: 'greater_potion', source: 'Potion_4.gltf' },
  { id: 'carrot', source: 'Carrot.gltf' },
  { id: 'iron_key', source: 'Key_Metal.gltf', iconLean: -0.5 },
  { id: 'old_book', source: 'Book_5.gltf' },
  { id: 'scroll', source: 'Scroll_1.gltf', iconLean: -0.45 },
  { id: 'bottle', source: 'Bottle_1.gltf' },
  { id: 'pouch', source: 'Pouch_Large.gltf' },
  { id: 'rope', source: 'Rope_1.gltf' },
  { id: 'whetstone', source: 'Whetstone.gltf' },
  { id: 'candle', source: 'CandleStick.gltf' },
  { id: 'wooden_bucket', source: 'Bucket_Wooden_1.gltf' },
  { id: 'mug', source: 'Mug.gltf' },
  { id: 'cutlery', source: 'Table_Knife.gltf', iconLean: -0.6 },
  { id: 'adventurer_bag', source: 'Bag.gltf' },
  { id: 'coin_relic', source: 'Coin_Pile_2.gltf' },
  { id: 'gold_key', source: 'Key_Gold.gltf', iconLean: -0.5 },
  { id: 'chalice', source: 'Chalice.gltf' },
  { id: 'spellbook', source: 'Book_7.gltf' },
  { id: 'small_bottles', source: 'SmallBottles_1.gltf' },
  { id: 'chain', source: 'Chain_Coil.gltf' },
  { id: 'torch', source: 'Torch_Metal.gltf', iconLean: -0.55 },
  { id: 'metal_bucket', source: 'Bucket_Metal.gltf' },
  { id: 'iron_pot', source: 'Pot_1.gltf' },
  { id: 'bronze_vase', source: 'Vase_2.gltf' },
  { id: 'sealed_scroll', source: 'Scroll_2.gltf', iconLean: -0.45 },
  { id: 'royal_vase', source: 'Vase_4.gltf' },
  { id: 'battle_sigil', source: 'Coin.gltf', iconLean: -0.25 },
];

const BASE_ICONS = new Set(['gold', 'potion', 'sword']);
const KEPT_ATTRIBUTES = new Set(['POSITION', 'NORMAL', 'COLOR_0', 'TEXCOORD_0']);
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const ICON_SIZE = 64;
const ICON_COLUMNS = 8;
const io = new NodeIO().registerExtensions([KHRMeshQuantization]);
const decodedImages = new Map();
const finishNames = Object.keys(finishes);

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function readSource(file, name) {
  if (store) {
    const { data, origin } = store.read(name);
    const input = await io.binaryToJSON(data);
    return { doc: await io.readJSON(input), json: input.json, origin };
  }
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const resources = {};
  for (const buffer of json.buffers ?? []) {
    if (!buffer.uri) throw new Error(`${path.basename(file)} 含有内嵌缓冲区，脚本暂不支持`);
    resources[buffer.uri] = new Uint8Array(
      fs.readFileSync(path.join(path.dirname(file), decodeURIComponent(buffer.uri))),
    );
  }
  for (const image of json.images ?? []) {
    if (!image.uri) continue;
    resources[image.uri] = new Uint8Array(
      fs.readFileSync(path.join(path.dirname(file), decodeURIComponent(image.uri))),
    );
  }
  return { doc: await io.readJSON({ json, resources }), json, dir: path.dirname(file) };
}

async function decodedImage(file, data = file) {
  let pending = decodedImages.get(file);
  if (!pending) {
    pending = sharp(data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    decodedImages.set(file, pending);
  }
  return pending;
}

function sourceImage(doc, json, dir, info) {
  if (!info) return null;
  const index = json.textures[info.index].source;
  if (dir) return decodedImage(path.join(dir, decodeURIComponent(json.images[index].uri)));
  const data = doc.getRoot().listTextures()[index].getImage();
  return decodedImage(createHash('sha256').update(data).digest('hex'), data);
}

function wrap(value) {
  const repeated = value - Math.floor(value);
  return Math.min(1 - Number.EPSILON, Math.max(0, repeated));
}

function sample(image, u, v) {
  if (!image) return [255, 255, 255, 255];
  const { data, info } = image;
  const x = Math.min(info.width - 1, Math.floor(wrap(u) * info.width));
  // glTF 的 UV 原点在左下，图像缓冲区原点在左上。
  const y = Math.min(info.height - 1, Math.floor((1 - wrap(v)) * info.height));
  const offset = (y * info.width + x) * info.channels;
  return [data[offset], data[offset + 1], data[offset + 2], data[offset + 3]];
}

function srgbToLinear(value) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function nearestFinish(roughness, metalness) {
  let best = finishNames[0];
  let distance = Infinity;
  for (const name of finishNames) {
    const finish = finishes[name];
    const d = (finish.roughness - roughness) ** 2 + (finish.metalness - metalness) ** 2;
    if (d < distance) {
      best = name;
      distance = d;
    }
  }
  return best;
}

/**
 * 原包的四张大图集是众多模型共享的，直接嵌入每件物品会使下载体积膨胀。
 * 这里按原 UV 采样颜色和 ORM，颜色烘到顶点，表面参数映射到共享的小调色板。
 */
async function bakeAppearance(doc, json, dir, material) {
  await applyFinishPalette(doc, material);
  const meshes = doc.getRoot().listMeshes();
  if (meshes.length !== json.meshes.length) throw new Error('读入后的网格顺序发生了变化');
  for (let meshIndex = 0; meshIndex < meshes.length; meshIndex++) {
    const primitives = meshes[meshIndex].listPrimitives();
    const sourcePrimitives = json.meshes[meshIndex].primitives;
    if (primitives.length !== sourcePrimitives.length) throw new Error('读入后的图元顺序发生了变化');
    for (let primitiveIndex = 0; primitiveIndex < primitives.length; primitiveIndex++) {
      const primitive = primitives[primitiveIndex];
      const sourcePrimitive = sourcePrimitives[primitiveIndex];
      const sourceMaterial = json.materials?.[sourcePrimitive.material] ?? {};
      const pbr = sourceMaterial.pbrMetallicRoughness ?? {};
      const uv = primitive.getAttribute(`TEXCOORD_${pbr.baseColorTexture?.texCoord ?? 0}`);
      const oldColor = primitive.getAttribute('COLOR_0');
      const count = primitive.getAttribute('POSITION').getCount();
      const base = await sourceImage(doc, json, dir, pbr.baseColorTexture);
      const orm = await sourceImage(doc, json, dir, pbr.metallicRoughnessTexture);
      const factor = pbr.baseColorFactor ?? [1, 1, 1, 1];
      const colors = new Float32Array(count * 3);
      const finishUvs = new Uint8Array(count * 2);
      const old = [1, 1, 1, 1];
      const coords = [0, 0];
      for (let i = 0; i < count; i++) {
        if (oldColor) oldColor.getElement(i, old);
        else old.fill(1);
        if (uv) uv.getElement(i, coords);
        else coords.fill(0);
        const rgba = sample(base, coords[0], coords[1]);
        colors[i * 3] = old[0] * factor[0] * srgbToLinear(rgba[0]);
        colors[i * 3 + 1] = old[1] * factor[1] * srgbToLinear(rgba[1]);
        colors[i * 3 + 2] = old[2] * factor[2] * srgbToLinear(rgba[2]);
        const packed = sample(orm, coords[0], coords[1]);
        const roughness = (pbr.roughnessFactor ?? 1) * (orm ? packed[1] / 255 : 1);
        const metalness = (pbr.metallicFactor ?? 1) * (orm ? packed[2] / 255 : 1);
        finishUvs[i * 2] = finishU[nearestFinish(roughness, metalness)];
        finishUvs[i * 2 + 1] = 128;
      }
      const buffer = doc.getRoot().listBuffers()[0];
      primitive
        .setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setBuffer(buffer).setArray(colors))
        .setAttribute(
          'TEXCOORD_0',
          doc.createAccessor().setType('VEC2').setBuffer(buffer).setArray(finishUvs).setNormalized(true),
        )
        .setMaterial(material);
    }
  }
}

/** 将源节点的旋转和缩放烘进几何体，运行时才能统一按原点摆放。 */
function bakeNodeTransforms(doc) {
  const seen = new Set();
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    if (seen.has(mesh)) throw new Error(`${mesh.getName()} 被多个节点实例化，不能直接烘焙变换`);
    seen.add(mesh);
    transformMesh(mesh, node.getWorldMatrix());
    node.setMatrix(IDENTITY);
  }
}

function finishAt(uv, index) {
  if (!uv) return finishes.cloth;
  const coords = [0, 0];
  uv.getElement(index, coords);
  return finishes[finishNames[Math.min(finishNames.length - 1, Math.floor(coords[0] * finishNames.length))]];
}

/** 用同一份顶点色和表面参数画透明图标，不需要为行囊再创建 WebGL 场景。 */
async function itemIcon(doc, lean = -0.2) {
  const triangles = [];
  const bounds = new T.Box2();
  const light = new T.Vector3(-0.45, 0.73, 0.7).normalize();
  const half = light.clone().add(new T.Vector3(0, 0, 1)).normalize();
  const highlight = new T.Color(0xfff1d4);
  const rotation = new T.Matrix4().makeRotationFromEuler(new T.Euler(0.2, -0.42, lean, 'ZYX'));
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      const color = primitive.getAttribute('COLOR_0');
      const surface = primitive.getAttribute('TEXCOORD_0');
      const indices = primitive.getIndices();
      const count = indices?.getCount() ?? position.getCount();
      const raw = [0, 0, 0];
      const rgb = [1, 1, 1];
      for (let i = 0; i + 2 < count; i += 3) {
        const vertexIndices = [0, 1, 2].map((j) => (indices ? indices.getScalar(i + j) : i + j));
        const vertices = vertexIndices.map((index) => {
          position.getElement(index, raw);
          return new T.Vector3(raw[0], raw[1], raw[2]).applyMatrix4(rotation);
        });
        const normal = vertices[1].clone().sub(vertices[0]).cross(vertices[2].clone().sub(vertices[0])).normalize();
        if (normal.z <= 0) continue;
        for (const vertex of vertices) bounds.expandByPoint(new T.Vector2(vertex.x, vertex.y));
        const tint = new T.Color(0, 0, 0);
        for (const index of vertexIndices) {
          color.getElement(index, rgb);
          tint.r += rgb[0] / 3;
          tint.g += rgb[1] / 3;
          tint.b += rgb[2] / 3;
        }
        const finish = finishAt(surface, vertexIndices[0]);
        const specular = Math.max(0, normal.dot(half)) ** (4 + (1 - finish.roughness) * 27);
        const fill = tint
          .multiplyScalar(0.5 + Math.max(0, normal.dot(light)) * 0.9)
          .lerp(highlight, specular * (0.04 + finish.metalness * 0.88) * (1 - finish.roughness))
          .getHexString(T.SRGBColorSpace);
        triangles.push({ vertices, fill, depth: vertices.reduce((sum, vertex) => sum + vertex.z, 0) });
      }
    }
  }
  if (bounds.isEmpty() || triangles.length === 0) throw new Error('模型无法生成图标');
  const size = bounds.getSize(new T.Vector2());
  const middle = bounds.getCenter(new T.Vector2());
  const scale = 56 / Math.max(size.x, size.y);
  const polygons = triangles
    .sort((a, b) => a.depth - b.depth)
    .map(({ vertices, fill }) => {
      const points = vertices
        .map((vertex) => `${(32 + (vertex.x - middle.x) * scale).toFixed(2)},${(32 - (vertex.y - middle.y) * scale).toFixed(2)}`)
        .join(' ');
      return `<polygon points="${points}" fill="#${fill}" stroke="#${fill}" stroke-width=".18"/>`;
    });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">${polygons.join('')}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function buildItem(spec) {
  const input = packName + '/Exports/glTF/' + spec.source;
  const file = store ? store.file(input) : path.join(packDir, 'Exports/glTF', spec.source);
  const { doc, json, dir, origin } = await readSource(file, input);
  const root = doc.getRoot();
  const meshes = root.listMeshes();
  if (meshes.length !== 1) throw new Error(`${spec.source} 里应该只有一个模型，实际有 ${meshes.length} 个`);

  const material = doc.createMaterial('Item').setDoubleSided(true).setMetallicFactor(1).setRoughnessFactor(1);
  await bakeAppearance(doc, json, dir, material);
  bakeNodeTransforms(doc);
  meshes[0].setName('Item');
  let triangles = 0;
  for (const primitive of meshes[0].listPrimitives()) {
    for (const semantic of primitive.listSemantics()) {
      if (!KEPT_ATTRIBUTES.has(semantic)) primitive.setAttribute(semantic, null);
    }
    triangles += primitive.getIndices().getCount() / 3;
  }
  for (const node of root.listNodes()) if (node.getMesh()) node.setName('Item');
  const icon = BASE_ICONS.has(spec.id) ? null : await itemIcon(doc, spec.iconLean);

  await doc.transform(
    prune(),
    dedup({ propertyTypes: [PropertyType.ACCESSOR] }),
    // 位置保持原样，法线、顶点色和表面索引压成整数。
    quantize({ pattern: /^(NORMAL|COLOR_\d+|TEXCOORD_\d+)$/ }),
  );

  if (candleReference) {
    outputModels.write('candle-reference.glb', await io.writeBinary(doc));
    return;
  }
  const bytes = pro && spec.id === 'candle'
    ? await calibratedCandle(doc, io, gameBaseline(process.env.MATERIAL_VIEWER || path.dirname(store ? sourceDir : materialRoot())))
    : await io.writeBinary(doc);
  const output = `item_${spec.id}.glb`;
  outputModels.write(output, bytes);
  console.log(`${output}  ${(bytes.byteLength / 1024).toFixed(1)} KB，${triangles} 个三角形`);
  const bufferUri = json.buffers?.[0]?.uri;
  return {
    icon: icon && { id: spec.id, input: icon },
    asset: {
      id: spec.id,
      output,
      ...(origin ?? {
        source: path.relative(sourceDir, file), gltfSha256: sha256(file),
        bufferSha256: bufferUri ? sha256(path.join(dir, decodeURIComponent(bufferUri))) : null,
      }),
      license: 'CC0-1.0',
      triangles,
      bytes: bytes.byteLength,
    },
  };
}

async function writeIconAtlas(icons) {
  const rows = Math.ceil(icons.length / ICON_COLUMNS);
  const composites = icons.map(({ input }, index) => ({
    input,
    left: (index % ICON_COLUMNS) * ICON_SIZE,
    top: Math.floor(index / ICON_COLUMNS) * ICON_SIZE,
  }));
  const data = await sharp({
    create: {
      width: ICON_COLUMNS * ICON_SIZE,
      height: rows * ICON_SIZE,
      channels: 4,
      background: '#00000000',
    },
  })
    .composite(composites)
    .webp({ quality: 95, alphaQuality: 100 })
    .toBuffer();
  outputIcons.write('quaternius-items.webp', data);
  console.log(`quaternius-items.webp  ${icons.length} 枚图标，${ICON_COLUMNS} 列 ${rows} 行`);
}

if (candleReference) {
  await buildItem(items.find(spec => spec.id === 'candle'));
  batch.commit();
  process.exit(0);
}
const redirected = [
  ...['cloth', 'leather', 'plate'].flatMap(material =>
    [1, 2].flatMap(tier => ['head', 'chest', 'hands', 'legs', 'feet'].map(slot => `${material}_${slot}_${tier}`))),
  'bandage',
];
// 这些物品现在映射到 Quaternius 的共享模型或模块化服装；只清理明确列出的旧生成文件。
for (const id of redirected) outputModels.remove(`item_${id}.glb`);
const icons = [];
const assets = [];
const licenseHash = store ? store.read(packName + '/License_Pro.txt').origin.sourceSha256 : sha256(licenseFile);
for (const spec of items) {
  const built = await buildItem(spec);
  assets.push(built.asset);
  if (built.icon) icons.push(built.icon);
}
await writeIconAtlas(icons);
outputModels.write('items-manifest.json', JSON.stringify({
  generatedBy: 'tools/models/build-items.mjs',
  sourcePack: packName,
  license: { file: path.relative(sourceDir, licenseFile), sha256: licenseHash, id: 'CC0-1.0' },
  assets,
}, null, 2) + '\n');
batch.commit();
