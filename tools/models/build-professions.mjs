// 在只读素材上应用查看器维护的配装、织纹与挂点，发布 GLB 和从相同网格渲染的图标。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, join, mergeDocuments, prune, quantize, unpartition } from '@gltf-transform/functions';
import sharp from 'sharp';
import { weaponIcon } from './weapon-icons.mjs';
import { outfitIcon } from './outfit-icons.mjs';
import { materialBatch, openMaterialStore } from './material-store.mjs';

const library = path.resolve(process.env.MATERIAL_VIEWER || path.join(import.meta.dirname,'../../../renrenmmo-3dview'));
const recipe = path.join(library,'scripts/professions.mjs');
const { root, bows, quiver, weave, mailParts } = await import(pathToFileURL(recipe));
const client = path.join(import.meta.dirname,'../../packages/client');
const check = process.argv.includes('--check');
const index = process.argv.indexOf('--output');
const destination = index === -1 ? client : process.argv[index + 1];
if (!destination || destination.startsWith('--')) throw Error('--output 需要独立客户端输出目录');
const store = openMaterialStore(root);
const batch = materialBatch(root);
const out = batch.output(path.join(destination,'public'));
const poseFile = 'src/lib/professionPose.ts';
const pose = fs.readFileSync(path.join(library, poseFile));
const clientCode = batch.output(path.join(destination,'src'));
if (check) {
  if (!fs.readFileSync(clientCode.file('professionPose.ts')).equals(pose)) throw Error('职业动作与素材库不一致');
} else clientCode.write('professionPose.ts',pose);
const seams = fs.readFileSync(path.join(library,'src/lib/skinSeams.ts'));
if (check) {
  if (!fs.readFileSync(clientCode.file('skinSeams.ts')).equals(seams)) throw Error('服装接缝与素材库不一致');
} else clientCode.write('skinSeams.ts',seams);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = file => sha(fs.readFileSync(file));
const catalogPath = path.join(client, 'src/outfitCatalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const manifest = { license:'CC0-1.0', recipeSha256:hash(recipe), poseSha256:sha(pose), sources:{}, assets:[] };
function emit(file, bytes) {
  if (check) {
    if (!fs.readFileSync(out.file(file)).equals(Buffer.from(bytes))) throw new Error('与素材库不一致 '+file);
  } else out.write(file, bytes);
}
async function read(name) {
  const { data, origin } = store.readOutput(name);
  manifest.sources[name] = origin.sourceSha256;
  return io.readBinary(data);
}
async function save(doc, id, output) {
  await doc.transform(dedup(), prune(), unpartition(), quantize({quantizePosition:14, quantizeNormal:10, quantizeWeight:10}), prune());
  const bytes = await io.writeBinary(doc);
  if (bytes.length > 3*1024*1024) throw Error(output+' 超过 3 MiB');
  manifest.assets.push({ id, output, bytes:bytes.length, sha256:sha(bytes) });
  emit('models/'+output,bytes);
}
// 原包 Z 为纵轴，变换所有共用同一访问器的图元一次，保留饰面分组。
function orient(doc, scale, offset=[0,0,0], angle=0) {
  // 单位与轴向已烘入顶点，必须同时移除 FBX 导出时带入的百倍缩放和转轴。
  for (const node of doc.getRoot().listNodes()) {
    node.setTranslation([0,0,0]).setRotation([0,0,0,1]).setScale([1,1,1]);
  }
  const seen = new Set(), c=Math.cos(angle), s=Math.sin(angle);
  for (const mesh of doc.getRoot().listMeshes()) for (const part of mesh.listPrimitives()) {
    for (const attr of ['POSITION','NORMAL']) {
      const a = part.getAttribute(attr);
      if (!a || seen.has(a)) continue;
      seen.add(a);
      for (let i=0; i<a.getCount(); i++) {
        const [x,y,z]=a.getElement(i,[]);
        const u=x*scale[0],v=z*scale[2],w=-y*scale[1];
        const p=[u*c-v*s,u*s+v*c,w];
        const n=Math.hypot(...p)||1;
        a.setElement(i,attr==='NORMAL'?p.map(k=>k/n):p.map((k,j)=>k+offset[j]));
      }
    }
  }
}
for (const [i,[name,height,tint]] of bows.entries()) {
  const id = 'bow_'+(i+1), doc=await read('装备/'+name+'.glb');
  const p=doc.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('POSITION');
  const k=height/(p.getMax([])[2]-p.getMin([])[2]);
  orient(doc,[k,k,k]);
  for (const m of doc.getRoot().listMaterials()) {
    const f=m.getBaseColorFactor();
    m.setBaseColorFactor(f.map((n,j)=>Math.min(1,n*(tint[j]??1))));
    if (/gold/i.test(m.getName())) m.setMetallicFactor(.75).setRoughnessFactor(.34);
  }
  await doc.transform(join());
  emit('ui/'+id+'.webp',await sharp(await weaponIcon(doc,'bow')).webp({quality:94}).toBuffer());
  await save(doc,id,'item_'+id+'.glb');
}
{
  const doc = new Document(), scene=doc.createScene('Quiver');
  for (const [id,scale,offset,angle] of quiver) {
    const source=await read('装备/冒险物品/'+id+'.glb');
    orient(source,scale,offset,angle);
    const group=mergeDocuments(doc,source).get(source.getRoot().listScenes()[0]);
    for(const child of group.listChildren()) scene.addChild(child);
  }
  await doc.transform(dedup(),join());
  await save(doc,'quiver','quiver.glb');
}
const weaveMaps=await Promise.all(weave().map(pixels=>sharp(pixels,{raw:{width:512,height:512,channels:3}}).webp({quality:96}).toBuffer()));
const textureCache=new Map();
for (const gender of ['male','female']) {
  const doc = new Document(), scene = doc.createScene(gender+'_mail');
  doc.createExtension(EXTTextureWebP).setRequired(true);
  for (const [slot,parts] of Object.entries(mailParts(gender==='female'))) {
    const wrapper = doc.createNode('Outfit_'+slot);
    scene.addChild(wrapper);
    for(const name of parts) {
      const source=await read(name);
      for(const a of source.getRoot().listAnimations()) a.dispose();
      for(const texture of source.getRoot().listTextures()) {
        const kind=texture.getName();
        let bytes;
        if(slot==='chest') {
          bytes=weaveMaps[/Normal/i.test(kind)?1:/ORM/i.test(kind)?2:0];
          texture.setName('Chainmail_'+kind);
        } else {
          const key=sha(texture.getImage());
          if (!textureCache.has(key)) textureCache.set(key,await sharp(texture.getImage()).resize({width:512,height:512,fit:'inside'}).webp({quality:90}).toBuffer());
          bytes=textureCache.get(key);
        }
        texture.setImage(bytes).setMimeType('image/webp');
      }
      if(slot==='chest') {
        for(const mat of source.getRoot().listMaterials()) mat.setName('Linked_Steel').setMetallicFactor(1);
        const atlas=new Set();
        for(const mesh of source.getRoot().listMeshes()) for(const p of mesh.listPrimitives()) {
          const uv = p.getAttribute('TEXCOORD_0');
          if (!uv || atlas.has(uv)) continue;
          atlas.add(uv);
          for(let i=0;i<uv.getCount();i++) uv.setElement(i,uv.getElement(i,[]).map(n=>3*n));
        }
      }
      const group=mergeDocuments(doc,source).get(source.getRoot().listScenes()[0]);
      for(const child of group.listChildren()) wrapper.addChild(child);
    }
  }
  const id = gender+'_mail';
  await save(doc,id,catalog.directory+'/'+id+'.glb');
  if(gender==='male') for(const tier of [1,2]) for(const slot of ['head','chest','hands','legs','feet']){
    const png=await outfitIcon({material:'mail',tier,slot},new Map([[id,doc]]),catalog);
    emit(`ui/mail_${slot}_${tier}.webp`,await sharp(png).webp({quality:94}).toBuffer());
  }
}
emit('models/professions-manifest.json', JSON.stringify(manifest,null,2)+'\n');
if (!check) batch.commit();
console.log(check?'职业素材比对通过':'已生成职业素材',manifest.assets.length);
