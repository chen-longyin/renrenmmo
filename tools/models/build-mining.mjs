// 采矿与镶嵌使用图鉴的配方、握姿和基础库，不对发布模型进行二次加工。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { KHRMeshQuantization, KHRMaterialsEmissiveStrength } from '@gltf-transform/extensions';
import { prune, dedup, quantize } from '@gltf-transform/functions';
import sharp from 'sharp';
import { Color } from 'three';
import { materialBatch, materialRoot, openMaterialStore } from './material-store.mjs';
import { weaponIcon } from './weapon-icons.mjs';

const base = materialRoot(process.argv[2]);
const viewer = process.env.MATERIAL_VIEWER ?? path.dirname(base);
const store = openMaterialStore(base);
const recipe = path.join(viewer,'scripts/mining.mjs');
const { mining } = await import(pathToFileURL(recipe));
const pose = fs.readFileSync(path.join(viewer,'src/lib/miningPose.ts'));
const batch = materialBatch(base);
const models = batch.output(process.argv[3] ?? new URL('../../packages/client/public/models/', import.meta.url));
const ui = batch.output(path.resolve(models.file('.'),'../ui'));
const src = batch.output(path.resolve(models.file('.'),'../../src'));
const io = new NodeIO().registerExtensions([KHRMeshQuantization, KHRMaterialsEmissiveStrength]);
const sha = data => createHash('sha256').update(data).digest('hex');
const assets = [];
for (const {id, source, output, tint, rune, tool} of mining) {
  const {data,origin} = store.readOutput(source);
  const doc = await io.readBinary(data), root = doc.getRoot(), scene = root.listScenes()[0];
  const color = new Color(tint);
  const bounds = getBounds(scene);
  const scale = .50/Math.max(...bounds.max.map((v,i)=>v-bounds.min[i]));
  if (!tool) {
    const wrapper = doc.createNode(id);
    for (const node of scene.listChildren()) wrapper.addChild(node);
    wrapper.setScale([scale,scale,scale]).setTranslation([0,-bounds.min[1]*scale,0]);
    if (rune) wrapper.setRotation([Math.sin(.35),0,0,Math.cos(.35)]);
    scene.addChild(wrapper);
  }
  let image;
  for (const mat of root.listMaterials()) {
    const shade = mat.getName()==='Grey' ? new Color(0x6c6969) : color;
    mat.setBaseColorFactor([...shade.toArray(),1]).setMetallicFactor(id==='forge_ingot' ? .64 : .16).setRoughnessFactor(.41);
    if (tool) {
      mat.setBaseColorFactor([1,1,1,1]).setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null);
      const tex=mat.getBaseColorTexture();
      tex.setImage(await sharp(tex.getImage()).resize(512).png().toBuffer());
    } else if (rune) {
      mat.setDoubleSided(true).setEmissiveFactor(shade.clone().multiplyScalar(rune===1 ? .4 : .85).toArray());
      const texture = mat.getBaseColorTexture();
      image = await sharp(texture.getImage()).resize(96).tint('#'+color.getHexString()).png().toBuffer();
    } else if (id.includes('gem') || mat.getName()==='Pink') {
      mat.setEmissiveFactor(shade.clone().multiplyScalar(.25).toArray());
    }
  }
  const icon = await sharp(image ?? await weaponIcon(doc,tool?'axe':'shield')).webp({quality:93}).toBuffer();
  ui.write(id+'.webp',icon);
  await doc.transform(dedup(),prune(),quantize({quantizePosition:14,quantizeNormal:10}));
  const bytes=await io.writeBinary(doc);
  models.write(output,bytes);
  assets.push({id,...origin,output,bytes:bytes.length,sha256:sha(bytes),icon:sha(icon)});
}
src.write('miningPose.ts',pose);
models.write('mining-manifest.json', JSON.stringify({
  recipeSha256:sha(fs.readFileSync(recipe)), poseSha256:sha(pose),assets,
},null,2)+'\n');
batch.commit();
console.log('已生成', assets.length,'个采矿、宝石和符文模型及图标。');
