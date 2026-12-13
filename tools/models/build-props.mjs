// 精选真实道具；源文件只读，运行时仅保留本期需要的模型和动画。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { mergeDocuments, dedup, prune, quantize, unpartition } from '@gltf-transform/functions';
import sharp from 'sharp';
import { materialOutput, openMaterialStore } from './material-store.mjs';

const store = openMaterialStore(process.argv[2]);
const source = 'Fantasy Props MegaKit[Pro]';
const out = materialOutput(store.root, process.argv[3] ?? new URL('../../packages/client/public/models/props', import.meta.url));
const groups = {
  core: ['Chest_Wood', 'Chest_Legendary', 'FirePit', 'Anvil_Log'],
  market: [
    'Stall_Potions',
    'Stall_Vegetables_Full',
    'Sign_Potions',
    'Sign_Food',
    'Barrel_Apples',
    'FarmCrate_GreenApples',
    'FarmCrate_Oranges',
    'Bag_2',
    'Pouch_Small',
    'Lantern_Wall',
  ],
  smith: [
    'Stall_Blacksmith',
    'Sign_Blacksmith',
    'Bellows',
    'Workbench_Vice',
    'Hammer_Rack',
    'WeaponStand',
    'Shield_Metal',
    'Hammer_Large_Steel',
    'Sword_Steel',
    'Axe_Steel',
  ],
  camp: ['CampfireTripod', 'Wagon', 'Crate_Wooden', 'Barrel_Dark', 'Bench', 'Pot_2', 'Rope_1'],
};
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const manifest = { license: 'CC0-1.0', source: 'Fantasy Props MegaKit[Pro]', models: [], packs: [] };
const license = fs.readFileSync(store.file(source + '/License_Pro.txt'), 'utf8');
if (!license.includes('CC0 1.0')) throw new Error('素材授权与预期不一致');
for (const [pack, names] of Object.entries(groups)) {
  const doc = new Document(),
    scene = doc.createScene(pack);
  for (const name of names) {
    const file = store.file(`${source}/Exports/glTF/${name}.gltf`);
    const bytes = fs.readFileSync(file);
    const input = await io.binaryToJSON(bytes);
    const { json } = input;
    const src = await io.readJSON(input);
    for (const animation of src.getRoot().listAnimations())
      animation.setName(name + ':' + animation.getName().replace(/^Chest_/, ''));
    // 合包后动画仍按节点名绑定，必须保留并隔离每个模型的节点名。
    for (const node of src.getRoot().listNodes()) node.setName(name + '__' + node.getName());
    const original = src.getRoot().getDefaultScene() ?? src.getRoot().listScenes()[0];
    const copied = mergeDocuments(doc, src).get(original);
    const wrapper = doc.createNode(name);
    for (const child of [...copied.listChildren()]) wrapper.addChild(child);
    scene.addChild(wrapper);
    copied.dispose();
    manifest.models.push({
      name,
      pack,
      source: path.relative(store.root, file),
      sha256: createHash('sha256').update(bytes).digest('hex'),
      triangles: json.meshes.reduce(
        (sum, m) =>
          sum +
          m.primitives.reduce(
            (n, p) => n + (p.indices === undefined ? 0 : json.accessors[p.indices].count / 3),
            0,
          ),
        0,
      ),
      animations: (json.animations ?? []).map((a) => a.name),
    });
  }
  doc.getRoot().setDefaultScene(scene);
  for (const texture of doc.getRoot().listTextures()) {
    if (!texture.getImage()) continue;
    texture
      .setImage(
        await sharp(texture.getImage())
          .resize(pack === 'core' ? 512 : 384, pack === 'core' ? 512 : 384, {
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({ quality: 85 })
          .toBuffer(),
      )
      .setMimeType('image/webp');
  }
  doc.createExtension(EXTTextureWebP).setRequired(true);
  await doc.transform(
    dedup(),
    prune({ keepLeaves: true }),
    unpartition(),
    quantize({ pattern: /^(POSITION|NORMAL|TEXCOORD_\d+|COLOR_\d+)$/ }),
  );
  const binary = await io.writeBinary(doc);
  if (pack === 'core' && binary.length > 2 * 1024 * 1024) throw new Error('核心交互包超出 2 MiB');
  out.write(pack + '.glb', binary);
  manifest.packs.push({ pack, bytes: binary.length });
  console.log(pack, binary.length);
}
if (manifest.packs.reduce((n, p) => n + p.bytes, 0) > 8 * 1024 * 1024) throw new Error('场景道具超出 8 MiB');
out.write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
out.write('LICENSE.txt', license);
