// 把 Quaternius 的 LowPoly Medieval Weapons 免费包转换成游戏武器和图标。
//
// 用法：node build-weapons.mjs <素材总目录> [输出目录]
// 单独校准现有游戏模型：node build-weapons.mjs --shield-grips [含模型和清单的目录]
// 源包只有 OBJ/FBX/Blend；这里直接读取 OBJ 和 MTL，不创建或替换任何网格。

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, prune, quantize } from '@gltf-transform/functions';
import sharp from 'sharp';
import { materialBatch, materialRoot } from './material-store.mjs';
import { calibratedGrip } from './game-baseline.mjs';
import { weaponIcon } from './weapon-icons.mjs';
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

const gripsOnly = process.argv[2] === '--shield-grips';
const sourceRoot = gripsOnly ? materialRoot() : process.argv[2];
const outDir = process.argv[3] ?? new URL('../../packages/client/public/models/', import.meta.url);
if (!sourceRoot) {
  console.error('用法：node build-weapons.mjs <素材总目录> [输出目录]');
  process.exit(1);
}

const packName = 'Medieval Weapons Pack by Quaternius';
const candidates = [sourceRoot, path.join(sourceRoot, packName)];
const packDir = gripsOnly ? sourceRoot : candidates.find((entry) => fs.existsSync(path.join(entry, 'OBJ/Sword.obj')));
if (!packDir) throw new Error(`找不到 ${packName} 的 OBJ 目录`);
const modelDir = path.join(packDir, 'OBJ');
const sourcePage = 'https://quaternius.itch.io/lowpoly-medieval-weapons';
const io = new NodeIO().registerExtensions([KHRMeshQuantization]);
const loader = new OBJLoader();
const ICON_SIZE = 64;
const ICON_COLUMNS = 6;

const specs = [
  { id: 'blade_1', source: 'Sword', kind: 'blade' },
  { id: 'blade_2', source: 'Sword_2', kind: 'blade' },
  { id: 'blade_3', source: 'Sword_Big', kind: 'blade' },
  { id: 'blade_4', source: 'Claymore', kind: 'blade' },
  { id: 'blade_5', source: 'Sword_Golden', kind: 'blade' },
  { id: 'axe_1', source: 'Axe_Small', kind: 'axe' },
  { id: 'axe_2', source: 'Axe', kind: 'axe' },
  { id: 'axe_3', source: 'Axe_Double', kind: 'axe' },
  { id: 'axe_4', source: 'Axe_Double', kind: 'axe' },
  { id: 'axe_5', source: 'Axe_Double', kind: 'axe' },
  { id: 'hammer_1', source: 'Hammer_Small', kind: 'hammer' },
  { id: 'hammer_2', source: 'Hammer_Double', kind: 'hammer' },
  { id: 'hammer_3', source: 'Hammer_Double', kind: 'hammer' },
  { id: 'hammer_4', source: 'Hammer_Double', kind: 'hammer' },
  { id: 'hammer_5', source: 'Hammer_Double', kind: 'hammer' },
  { id: 'shield_1', source: 'Shield_Round', kind: 'shield' },
  { id: 'shield_2', source: 'Shield_Heater_2', kind: 'shield' },
  { id: 'shield_3', source: 'Shield_Celtic_Golden', kind: 'shield' },
  { id: 'blade_6', source: 'Sword_Big', kind: 'blade' },
  { id: 'axe_6', source: 'Axe_Double', kind: 'axe' },
  { id: 'hammer_6', source: 'Hammer_Double', kind: 'hammer' },
  { id: 'blade_7', source: 'Claymore', kind: 'blade' },
  { id: 'axe_7', source: 'Axe_Double', kind: 'axe' },
  { id: 'hammer_7', source: 'Hammer_Double', kind: 'hammer' },
  { id: 'shield_4', source: 'Shield_Round_2', kind: 'shield' },
  { id: 'shield_5', source: 'Shield_Heater', kind: 'shield' },
];

const TARGET_SIZE = { blade: 1.38, axe: 1.18, hammer: 1.18, shield: 0.78 };
const GRIP_RATIO = { blade: 0.12, axe: 0.28, hammer: 0.28 };
// 在量化后的场景空间标定五款盾的握把。正 X 握带中段最靠后，
// 取同一高度下内外两面的四个角点，不能将相似外形的原点视为相同。
function shieldGrip(doc, name) {
  const points = new Map();
  for (const node of doc.getRoot().listNodes()) {
    const world = new THREE.Matrix4().fromArray(node.getWorldMatrix());
    for (const part of node.getMesh()?.listPrimitives() ?? []) {
      const positions = part.getAttribute('POSITION');
      for (let i = 0; i < positions.getCount(); i++) {
        const p = new THREE.Vector3().fromArray(positions.getElement(i, [])).applyMatrix4(world);
        points.set(p.toArray().join(), p);
      }
    }
  }
  const vertices = [...points.values()];
  const width = new THREE.Box3().setFromPoints(vertices).getSize(new THREE.Vector3()).x;
  const band = vertices.filter(p => p.x > width / 8 && p.x < width / 4 && Math.abs(p.y) < width * 0.3 && p.z < 0);
  const back = band.sort((a, b) => a.z - b.z)[0];
  const slice = band.filter(p => Math.abs(p.y - back.y) < 0.0001);
  if (slice.length !== 4) throw Error(name + ' 的握把截面异常，请核对模型');
  const position = new THREE.Box3().setFromPoints(slice).getCenter(new THREE.Vector3()).toArray();
  return { position, rotation: [0, 0, 0, 1] };
}

async function updateGrips() {
  const batch = materialBatch(sourceRoot);
  const output = batch.output(outDir);
  const manifest = JSON.parse(fs.readFileSync(output.file('weapons-manifest.json'), 'utf8'));
  const changed = new Map();
  for (const spec of specs.filter(s => s.kind === 'shield')) {
    const file = 'item_' + spec.id + '.glb';
    const entry = manifest.assets.find(a => a.id === spec.id);
    if (entry?.output !== file) throw Error('模型清单缺少 ' + file);
    const doc = await io.read(output.file(file));
    const scene = doc.getRoot().getDefaultScene();
    const grip = shieldGrip(doc, spec.source);
    const old = scene.getExtras().shieldGrip;
    // 保留量化前标定且误差在 0.1 毫米内的原始记录。
    if (old && new THREE.Vector3(...old.position).distanceTo(new THREE.Vector3(...grip.position)) < 0.0001 &&
        old.rotation.every((v, i) => v === grip.rotation[i])) continue;
    scene.setExtras({ ...scene.getExtras(), shieldGrip: grip });
    const data = await io.writeBinary(doc);
    entry.bytes = data.length;
    changed.set(file, data);
  }
  for (const [name, data] of changed) output.write(name, data);
  manifest.builderSha256 = sha256(fileURLToPath(import.meta.url));
  output.write('weapons-manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  batch.commit();
  console.log('已校验五款盾牌，更新', changed.size, '个握点');
}

if (gripsOnly) {
  await updateGrips();
  process.exit(0);
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function materialColors(file) {
  const colors = new Map();
  let current = '';
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const [command, ...values] = raw.trim().split(/\s+/);
    if (command === 'newmtl') current = values.join(' ');
    if (command === 'Kd' && current && values.length >= 3) colors.set(current, values.slice(0, 3).map(Number));
  }
  return colors;
}

function finish(name) {
  if (/gold/i.test(name)) return { metalness: 0.88, roughness: 0.2 };
  if (/steel|iron|metal|silver|blade/i.test(name)) return { metalness: 0.82, roughness: 0.27 };
  if (/wood/i.test(name)) return { metalness: 0, roughness: 0.72 };
  return { metalness: 0.08, roughness: 0.58 };
}

function sourceBounds(object) {
  const bounds = new THREE.Box3();
  object.updateMatrixWorld(true);
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute('position');
    const point = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(child.matrixWorld);
      bounds.expandByPoint(point);
    }
  });
  if (bounds.isEmpty()) throw new Error('OBJ 没有顶点');
  return bounds;
}

function materialBounds(object, pattern) {
  const bounds = new THREE.Box3();
  object.updateMatrixWorld(true);
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute('position');
    const index = child.geometry.getIndex();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    const groups = child.geometry.groups.length
      ? child.geometry.groups
      : [{ start: 0, count: index?.count ?? position.count, materialIndex: 0 }];
    const point = new THREE.Vector3();
    for (const group of groups) {
      const name = materials[group.materialIndex ?? 0]?.name ?? '';
      if (!pattern.test(name)) continue;
      for (let i = group.start; i < group.start + group.count; i++) {
        point.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(child.matrixWorld);
        bounds.expandByPoint(point);
      }
    }
  });
  return bounds;
}

function convert(spec) {
  const objFile = path.join(modelDir, `${spec.source}.obj`);
  const mtlFile = path.join(modelDir, `${spec.source}.mtl`);
  const object = loader.parse(fs.readFileSync(objFile, 'utf8'));
  const colors = materialColors(mtlFile);
  const sourceBox = sourceBounds(object);
  const sourceSize = sourceBox.getSize(new THREE.Vector3());
  const sourceCenter = sourceBox.getCenter(new THREE.Vector3());
  const handleBox = materialBounds(object, /wood|leather|grip|handle/i);
  const handleCenter = spec.kind === 'shield' || handleBox.isEmpty()
    ? sourceCenter
    : handleBox.getCenter(new THREE.Vector3());
  const longSide = spec.kind === 'shield' ? Math.max(sourceSize.x, sourceSize.y, sourceSize.z) : sourceSize.y;
  if (!(longSide > 0)) throw new Error(`${spec.source} 没有尺寸`);
  const scale = TARGET_SIZE[spec.kind] / longSide;
  const gripY = spec.kind === 'shield' ? sourceCenter.y : sourceBox.min.y + sourceSize.y * GRIP_RATIO[spec.kind];

  const bladeBox = spec.kind === 'axe' ? materialBounds(object, /steel|iron|metal|gold|blade/i) : null;
  const bladeCenter = bladeBox && !bladeBox.isEmpty() ? bladeBox.getCenter(new THREE.Vector3()) : null;
  const cuttingEdge = bladeBox && bladeCenter ? [
    [(bladeBox.max.x - handleCenter.x) * scale, (bladeBox.min.y - gripY) * scale,
      (bladeCenter.z - handleCenter.z) * scale],
    [(bladeBox.max.x - handleCenter.x) * scale, (bladeBox.max.y - gripY) * scale,
      (bladeCenter.z - handleCenter.z) * scale],
  ] : null;

  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene(spec.id);
  if (cuttingEdge) scene.setExtras({ cuttingEdge });
  doc.getRoot().setDefaultScene(scene);
  const materials = new Map();
  let triangles = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const geometry = child.geometry;
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    const sourcePosition = geometry.getAttribute('position');
    const sourceNormal = geometry.getAttribute('normal');
    const positions = new Float32Array(sourcePosition.count * 3);
    const normals = new Float32Array(sourceNormal.count * 3);
    const point = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(child.matrixWorld);
    for (let i = 0; i < sourcePosition.count; i++) {
      point.fromBufferAttribute(sourcePosition, i).applyMatrix4(child.matrixWorld);
      positions[i * 3] = (point.x - handleCenter.x) * scale;
      positions[i * 3 + 1] = (point.y - gripY) * scale;
      positions[i * 3 + 2] = (point.z - handleCenter.z) * scale;
      normal.fromBufferAttribute(sourceNormal, i).applyMatrix3(normalMatrix).normalize().toArray(normals, i * 3);
    }
    const position = doc.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer);
    const normalsAccessor = doc.createAccessor().setType('VEC3').setArray(normals).setBuffer(buffer);
    const threeMaterials = Array.isArray(child.material) ? child.material : [child.material];
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: sourcePosition.count, materialIndex: 0 }];
    const mesh = doc.createMesh('Item');
    for (const group of groups) {
      const sourceMaterial = threeMaterials[group.materialIndex ?? 0];
      const name = sourceMaterial?.name || 'Default';
      let material = materials.get(name);
      if (!material) {
        const color = colors.get(name) ?? [0.45, 0.45, 0.45];
        const surface = finish(name);
        material = doc.createMaterial(name)
          .setBaseColorFactor([color[0], color[1], color[2], 1])
          .setMetallicFactor(surface.metalness)
          .setRoughnessFactor(surface.roughness)
          .setDoubleSided(true);
        materials.set(name, material);
      }
      const indexArray = sourcePosition.count <= 65535 ? new Uint16Array(group.count) : new Uint32Array(group.count);
      for (let i = 0; i < group.count; i++) indexArray[i] = group.start + i;
      mesh.addPrimitive(doc.createPrimitive()
        .setAttribute('POSITION', position)
        .setAttribute('NORMAL', normalsAccessor)
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(indexArray).setBuffer(buffer))
        .setMaterial(material));
      triangles += group.count / 3;
    }
    scene.addChild(doc.createNode('Item').setMesh(mesh));
  });
  return { doc, objFile, mtlFile, triangles: Math.round(triangles) };
}


// 五款盾牌沿用游戏原有标定，图鉴保留完整精度。实测不在容差内时停止重建。
const viewer = process.env.MATERIAL_VIEWER || path.dirname(materialRoot());
const { shields } = JSON.parse(fs.readFileSync(path.join(viewer, 'generated/shield-grips.json')));
const batch = materialBatch(sourceRoot);
const outputModels = batch.output(outDir);
const outputIcons = batch.output(path.resolve(outputModels.file('.'), '../ui'));

async function build(spec) {
  const converted = convert(spec);
  const image = await weaponIcon(converted.doc, spec.kind);
  await converted.doc.transform(
    prune(),
    dedup(),
    quantize({ quantizePosition: 14, quantizeNormal: 10 }),
    prune(),
  );
  if (spec.kind === 'shield') {
    const grip = calibratedGrip(shieldGrip(converted.doc, spec.source), shields[spec.source], spec.source);
    converted.doc.getRoot().getDefaultScene().setExtras({ shieldGrip: grip });
  }
  const bytes = await io.writeBinary(converted.doc);
  const output = `item_${spec.id}.glb`;
  outputModels.write(output, bytes);
  console.log(`${output}  ${(bytes.byteLength / 1024).toFixed(1)} KB，${converted.triangles} 个三角形`);
  return {
    icon: { input: image },
    asset: {
      id: spec.id,
      output,
      source: path.relative(sourceRoot, converted.objFile),
      objSha256: sha256(converted.objFile),
      mtlSha256: sha256(converted.mtlFile),
      license: 'CC0-1.0',
      triangles: converted.triangles,
      bytes: bytes.byteLength,
    },
  };
}

const built = [];
for (const spec of specs) built.push(await build(spec));
const total = built.reduce((sum, entry) => sum + entry.asset.bytes, 0);
if (total > 3 * 1024 * 1024) throw new Error(`武器模型共 ${(total / 1048576).toFixed(2)} MiB，超过 3 MiB 上限`);

const rows = Math.ceil(built.length / ICON_COLUMNS);
outputIcons.write('quaternius-weapons.webp', await sharp({
  create: {
    width: ICON_COLUMNS * ICON_SIZE,
    height: rows * ICON_SIZE,
    channels: 4,
    background: '#00000000',
  },
}).composite(built.map((entry, index) => ({
  input: entry.icon.input,
  left: (index % ICON_COLUMNS) * ICON_SIZE,
  top: Math.floor(index / ICON_COLUMNS) * ICON_SIZE,
}))).webp({ quality: 95, alphaQuality: 100 }).toBuffer());

outputModels.write('weapons-manifest.json', JSON.stringify({
  generatedBy: 'tools/models/build-weapons.mjs',
  builderSha256: sha256(fileURLToPath(import.meta.url)),
  sourcePack: packName,
  sourcePage,
  license: 'CC0-1.0',
  assets: built.map((entry) => entry.asset),
}, null, 2) + '\n');
batch.commit();
console.log(`武器模型合计 ${(total / 1024).toFixed(1)} KB，图标 ${built.length} 枚`);
