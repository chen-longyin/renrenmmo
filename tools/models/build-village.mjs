// 用 CC0 模块离线组合建筑。占地、门向与游戏地图共用 houseCatalog。
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, getBounds, join, mergeDocuments, prune, unpartition } from '@gltf-transform/functions';
import sharp from 'sharp';
import houses from '../../packages/shared/src/houseCatalog.json' with { type: 'json' };

import { materialBatch, openMaterialStore } from './material-store.mjs';

const store = openMaterialStore(process.argv[2]);
const viewer = process.env.MATERIAL_VIEWER ?? path.dirname(store.root);
const { windowParts } = await import(pathToFileURL(path.join(viewer, 'scripts/village.mjs')));
const village = 'Medieval Village MegaKit[Source]';
const props = 'Fantasy Props MegaKit[Pro]';
const sourceDirs = { village: village + '/glTF', props: props + '/Exports/glTF' };
const batch = materialBatch(store.root, [viewer]);
const out = batch.output(process.argv[3] ?? new URL('../../packages/client/public/models/village', import.meta.url));
const licenses = [village + '/License_Source.txt', props + '/License_Pro.txt']
  .map(file => store.read(file).data.toString('utf8'));
if (licenses.some(license => !license.includes('CC0 1.0'))) throw new Error('建筑素材授权与预期不一致');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const WALL_HEIGHT = 2.35;
const wallStyles = {
  plaster: { wall: 'Wall_Plaster', roof: 'Roof_FlatTiles', corner: 'Corner_Exterior_Wood', frame: 'DoorFrame_Flat_WoodDark' },
  wood: { wall: 'Wall_WoodBrick', roof: 'Roof_RoundTiles', corner: 'Corner_Exterior_Wood', frame: 'DoorFrame_Flat_WoodLight' },
  stone: { wall: 'Wall_UnevenBrick', roof: 'Roof_FlatTiles', corner: 'Corner_Exterior_Brick', frame: 'DoorFrame_Flat_Brick' },
};

function createPack(packName) {
  const doc = new Document();
  const scene = doc.createScene(packName);
  doc.getRoot().setDefaultScene(scene);
  const templates = new Map();
  const sources = [];

  async function template(pack, name) {
    const key = `${pack}:${name}`;
    if (templates.has(key)) return templates.get(key);
    const sourceInput = `${sourceDirs[pack]}/${name}.gltf`;
    const { data: bytes, origin } = store.read(sourceInput);
    const panel = windowParts.find(part => part.name === name);
    if (panel && origin.source !== panel.source) throw Error('窗户来源不符 ' + name);
    const imported = await io.readBinary(bytes);
    const original = imported.getRoot().getDefaultScene() ?? imported.getRoot().listScenes()[0];
    const bounds = getBounds(original);
    const copied = mergeDocuments(doc, imported).get(original);
    const children = [...copied.listChildren()];
    for (const mesh of doc.getRoot().listMeshes()) mesh.setName('');
    const result = { children, bounds };
    templates.set(key, result);
    sources.push({ pack, name, ...origin });
    copied.dispose();
    return result;
  }

  function group(parent, name) {
    const node = doc.createNode(name);
    parent.addChild(node);
    return node;
  }

  function cloneTree(source) {
    const copy = doc.createNode().setTranslation(source.getTranslation())
      .setRotation(source.getRotation()).setScale(source.getScale());
    if (source.getMesh()) copy.setMesh(source.getMesh());
    for (const child of source.listChildren()) copy.addChild(cloneTree(child));
    return copy;
  }

  async function part(parent, pack, name, x, y, z, yaw = 0, scale = [1, 1, 1], centered = false) {
    const { children, bounds } = await template(pack, name);
    const wrapper = doc.createNode().setTranslation([x, y, z])
      .setRotation([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]).setScale(scale);
    const origin = centered ? doc.createNode().setTranslation([
      -(bounds.min[0] + bounds.max[0]) / 2, -bounds.min[1], -(bounds.min[2] + bounds.max[2]) / 2,
    ]) : wrapper;
    for (const child of children) origin.addChild(cloneTree(child));
    if (centered) wrapper.addChild(origin);
    parent.addChild(wrapper);
  }

  async function fitted(parent, pack, name, x, floorY, z, width, height, depth) {
    const { bounds } = await template(pack, name);
    await part(parent, pack, name, x, floorY, z, 0, [
      width / (bounds.max[0] - bounds.min[0]),
      height / (bounds.max[1] - bounds.min[1]),
      depth / (bounds.max[2] - bounds.min[2]),
    ], true);
  }

  async function write(file, maxBytes, imageSize) {
    for (const material of doc.getRoot().listMaterials()) if (packName === 'exteriors') material.setDoubleSided(true);
    for (const texture of doc.getRoot().listTextures()) {
      if (!texture.getImage()) continue;
      texture.setImage(await sharp(texture.getImage())
        .resize(imageSize, imageSize, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: packName === 'exteriors' ? 82 : 78, effort: 6 }).toBuffer()).setMimeType('image/webp');
    }
    doc.createExtension(EXTTextureWebP).setRequired(true);
    await doc.transform(dedup(), join({ keepNamed: true }), prune(), unpartition());
    const binary = await io.writeBinary(doc);
    if (binary.length > maxBytes) throw new Error(`${file} 超出 ${maxBytes / 1048576} MiB`);
    out.write(file, binary);
    return binary.length;
  }

  return { scene, group, part, fitted, write, sources };
}

function sidesOf(house) {
  return [
    { name: 'north', length: house.w, axis: 'x', fixed: -house.d / 2, yaw: Math.PI },
    { name: 'east', length: house.d, axis: 'z', fixed: house.w / 2, yaw: Math.PI / 2 },
    { name: 'south', length: house.w, axis: 'x', fixed: house.d / 2, yaw: 0 },
    { name: 'west', length: house.d, axis: 'z', fixed: -house.w / 2, yaw: -Math.PI / 2 },
  ];
}

function doorwayStart(length) { return Math.floor((length - 2) / 2); }

function furnitureOf(house) {
  const { w, d, door } = house;
  const rearZ = door === 'north' ? d - 2 : 1;
  const rearX = door === 'west' ? w - 2 : 1;
  if (door === 'north' || door === 'south') return [
    { kind: 'bed', x: 1, z: 1, w: 1, d: 2 },
    { kind: 'table', x: w - 3, z: rearZ, w: 2, d: 1 },
    ...(d > 4 ? [{ kind: 'chair', x: w - 2, z: door === 'north' ? rearZ - 1 : rearZ + 1, w: 1, d: 1 }] : []),
  ];
  return [
    { kind: 'bed', x: door === 'west' ? rearX - 1 : rearX, z: 1, w: 2, d: 1 },
    { kind: 'table', x: rearX, z: d - 3, w: 1, d: 2 },
    { kind: 'chair', x: door === 'west' ? rearX - 1 : rearX + 1, z: d - 2, w: 1, d: 1 },
  ];
}

const exterior = createPack('exteriors');
for (const [index, house] of houses.entries()) {
  const style = wallStyles[house.style];
  const root = exterior.group(exterior.scene, house.id);
  for (const side of sidesOf(house)) {
    const wall = exterior.group(root, `wall_${side.name}`);
    const opening = house.door === side.name ? doorwayStart(side.length) : -1;
    for (let at = 0, segment = 0; at < side.length; segment++) {
      const width = at === opening ? 2 : Math.min(2, side.length - at, opening > at ? opening - at : 2);
      const position = -side.length / 2 + at + width / 2;
      const px = side.axis === 'x' ? position : side.fixed;
      const pz = side.axis === 'z' ? position : side.fixed;
      if (at === opening) {
        await exterior.part(wall, 'village', style.frame, px, .015, pz, side.yaw,
          [1.24, WALL_HEIGHT / 2.35, 1]);
        // 门扇贴在门框一侧，通道始终保持畅通。
        const leafAt = position - .86;
        await exterior.part(wall, 'village', 'Door_1_Flat', side.axis === 'x' ? leafAt : side.fixed,
          .04, side.axis === 'z' ? leafAt : side.fixed, side.yaw + Math.PI / 2, [.72, 1, .72]);
      } else {
        const window = width === 2 && (segment + index) % 2 === 0;
        await exterior.part(wall, 'village', `${style.wall}_${window ? 'Window_Wide_Flat' : 'Straight'}`,
          px, 0, pz, side.yaw, [width / 2, WALL_HEIGHT / 3.12, 1]);
        if (window) for (const part of windowParts)
          await exterior.part(wall, 'village', part.name, px, 0, pz, side.yaw, [width / 2, WALL_HEIGHT / 3.12, 1]);
      }
      at += width;
    }
  }
  const roof = exterior.group(root, 'roof');
  const roofName = `${style.roof}_${house.w === 5 ? '4x4' : house.d === 4 ? '6x4' : '6x6'}`;
  await exterior.fitted(roof, 'village', roofName, 0, WALL_HEIGHT - .12, 0,
    house.w + 1.15, house.h - WALL_HEIGHT + .12, house.d + 1.15);
  if (index % 3 !== 1) await exterior.part(roof, 'village', 'Prop_Chimney',
    house.w * .23, WALL_HEIGHT + .1, -house.d * .17, 0, [.27, .27, .27], true);
  if (house.style !== 'stone' && house.w >= 6 && house.d >= 5)
    await exterior.part(roof, 'village', `Roof_Dormer_${house.style === 'wood' ? 'RoundTile' : 'FlatTile'}`,
      -house.w * .18, WALL_HEIGHT + .1, house.d * .12, 0, [.42, .42, .42], true);
  const details = exterior.group(root, 'details');
  for (const x of [-house.w / 2, house.w / 2]) for (const z of [-house.d / 2, house.d / 2])
    await exterior.part(details, 'village', style.corner, x, 0, z, 0, [1, WALL_HEIGHT / 3, 1]);
  await exterior.part(details, 'village', 'Prop_ExteriorBorder_Straight1',
    0, WALL_HEIGHT - .15, house.d / 2 + .03, 0, [house.w / 2, 1, .45]);
}

const interior = createPack('interiors');
for (const house of houses) {
  const room = interior.group(interior.scene, house.id);
  const furnitureGroup = interior.group(room, 'furniture');
  const decor = interior.group(room, 'decor');
  for (const furniture of furnitureOf(house)) {
    const x = furniture.x + furniture.w / 2 - house.w / 2;
    const z = furniture.z + furniture.d / 2 - house.d / 2;
    const name = furniture.kind === 'bed' ? house.zone.startsWith('outpost') ? 'Bed_Bunk' : 'Bed_Twin1'
      : furniture.kind === 'table' ? 'Table_Large' : 'Chair_1';
    const yaw = furniture.kind === 'bed' ? furniture.w === 2 ? Math.PI / 2 : 0
      : furniture.kind === 'table' ? furniture.d === 2 ? Math.PI / 2 : 0 : 0;
    const scale = furniture.kind === 'chair' ? .9 : .65;
    await interior.part(furnitureGroup, 'props', name, x, .06, z, yaw, [scale, scale, scale], true);
  }
  const shelfZ = house.door === 'north' ? house.d / 2 - .35 : -house.d / 2 + .35;
  await interior.part(decor, 'props', 'Shelf_Small_Bottles', -house.w / 2 + 1.7, 1.15,
    shelfZ, house.door === 'north' ? Math.PI : 0, [.75, .75, .75], true);
  await interior.part(decor, 'props', 'Lantern_Wall', house.w / 2 - .65, 1.28,
    house.door === 'south' ? -house.d / 2 + .55 : house.d / 2 - .55, Math.PI / 2,
    [.36, .36, .36], true);
}

const exteriorBytes = await exterior.write('exteriors.glb', 2 * 1048576, 384);
const interiorBytes = await interior.write('interiors.glb', 2 * 1048576, 256);
if (exteriorBytes + interiorBytes > 4 * 1048576) throw new Error('建筑资源合计超出 4 MiB');
out.remove('buildings.glb');
out.write('manifest.json', JSON.stringify({ license: 'CC0-1.0',
  models: houses.map(house => house.id), packs: [
    { name: 'exteriors.glb', bytes: exteriorBytes }, { name: 'interiors.glb', bytes: interiorBytes },
  ], sources: [...exterior.sources, ...interior.sources],
  layouts: houses.map(house => ({ id: house.id, furniture: furnitureOf(house) })),
}, null, 2) + '\n');
out.write('LICENSE.txt', licenses.join('\n\n').replace(/\r\n?/g, '\n')
  .split('\n').map(line => line.trimEnd()).join('\n'));
batch.commit();
console.log(`村庄建筑 ${exteriorBytes} + ${interiorBytes} bytes`);
