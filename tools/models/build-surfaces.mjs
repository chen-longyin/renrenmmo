// 只导出共用贴图。原有 GLB 保留 512 服装材质，低画质和资源加载失败都能直接显示。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { materialOutput, openMaterialStore } from './material-store.mjs';

const store = openMaterialStore(process.argv[2]);
const { write } = materialOutput(store.root, process.argv[3] ?? new URL('../../packages/client/public/models/surfaces-v1/', import.meta.url));
const io = new NodeIO();
const sha = data => createHash('sha256').update(data).digest('hex');
const manifest = { license: 'CC0-1.0', sources: [], files: {} };
const skinSize = 512;

async function read(input) {
  const file = store.file(input);
  manifest.sources.push({ source: path.relative(store.root, file), sha256: sha(fs.readFileSync(file)) });
  return (await io.read(file)).getRoot();
}

async function output(name, image, size, color = false) {
  const data = await image.resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: color ? 88 : 91, alphaQuality: 96, effort: 6 }).toBuffer();
  const meta = await sharp(data).metadata();
  if (meta.width !== size || meta.height !== size) throw new Error('贴图尺寸异常 ' + name);
  const file = name + '.webp';
  manifest.files[file] = { size, bytes: data.length, sha256: sha(data) };
  write(file, data);
}

// 原始身体贴图仅 G 通道含粗糙度。以绑定姿势下相邻三角形的投影立体角近似局部遮蔽，
// 只计算相向的面，20 厘米外不参与，避免手脚换姿势时留下大块固定阴影。
function skinOcclusion(primitive) {
  const positions = primitive.getAttribute('POSITION');
  const normals = primitive.getAttribute('NORMAL');
  const uv = primitive.getAttribute('TEXCOORD_0');
  const indices = primitive.getIndices().getArray();
  const points = Array.from({ length: positions.getCount() }, (_, i) => positions.getElement(i, []));
  const faces = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = points[indices[i]], b = points[indices[i+1]], c = points[indices[i+2]];
    const [x,y,z] = b.map((v,j) => v-a[j]), [u,v,w] = c.map((t,j) => t-a[j]);
    const center = a.map((t,j) => (t + b[j] + c[j]) / 3);
    // 叉积同时保留朝向和两倍面积。
    faces.push([...center, y*w-z*v, z*u-x*w, x*v-y*u]);
  }
  const shade = points.map(([x,y,z], i) => {
    const [nx,ny,nz] = normals.getElement(i, []);
    let blocked = 0;
    for (const f of faces) {
      const dx = f[0]-x, dy = f[1]-y, dz = f[2]-z;
      const d2 = dx*dx + dy*dy + dz*dz;
      if (d2 > .04 || d2 < .000001) continue;
      const view = nx*dx + ny*dy + nz*dz;
      const facing = -(f[3]*dx + f[4]*dy + f[5]*dz);
      if (view <= 0 || facing <= 0) continue;
      blocked += view * facing * (1 - d2 / .04) / (2 * Math.PI * d2 * d2);
    }
    return Math.exp(-Math.min(1.25, blocked));
  });
  // 在与游戏身体分区一致的 UV0 上插值。空白像素不遮蔽。
  const out = Buffer.alloc(skinSize * skinSize, 255);
  const pixels = points.map((_,i) => uv.getElement(i, []).map(t => t * skinSize - .5));
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i+1], c = indices[i+2];
    const [ax,ay] = pixels[a], [bx,by] = pixels[b], [cx,cy] = pixels[c];
    const det = (bx-ax)*(cy-ay) - (cx-ax)*(by-ay);
    if (Math.abs(det) < 1e-8) continue;
    for (let y = Math.max(0, Math.ceil(Math.min(ay,by,cy))); y <= Math.min(skinSize-1, Math.max(ay,by,cy)); y++) {
      for (let x = Math.max(0, Math.ceil(Math.min(ax,bx,cx))); x <= Math.min(skinSize-1, Math.max(ax,bx,cx)); x++) {
        const u = ((x-ax)*(cy-ay) - (y-ay)*(cx-ax)) / det;
        const v = ((y-ay)*(bx-ax) - (x-ax)*(by-ay)) / det;
        if (u < 0 || v < 0 || u+v > 1) continue;
        out[y*skinSize+x] = Math.round(255 * ((1-u-v)*shade[a] + u*shade[b] + v*shade[c]));
      }
    }
  }
  return out;
}

for (const style of ['Knight', 'Ranger', 'Wizard', 'Peasant']) {
  const part = style === 'Knight' ? 'Body_Armor' : 'Body';
  const root = await read('Modular Character Outfits - Fantasy[Source]/Exports/glTF (Godot-Unreal)/Modular Parts/Male_' + style + '_' + part + '.gltf');
  for (const channel of ['BaseColor', 'Normal', 'ORM']) {
    const name = 'T_' + style + '_' + channel;
    const texture = root.listTextures().find(t => t.getName().replace(/\.png$/i, '') === name);
    if (!texture) throw new Error('缺少原图 ' + name);
    await output(name, sharp(texture.getImage()), 1024, channel === 'BaseColor');
  }
}

for (const body of ['Regular', 'Superhero', 'Teen']) for (const model of ['Male', 'Female']) {
  const name = body + '_' + model;
  const root = await read('Universal Base Characters[Source]/Base Characters/Exports/Godot - UE/' + name + '_FullBody.gltf');
  const skin = root.listMeshes().flatMap(m => m.listPrimitives()).find(p => p.getMaterial()?.getName() === 'MI_' + name);
  const material = skin.getMaterial();
  const prefix = 'skin_' + name.toLowerCase();
  await output(prefix + '_Normal', sharp(material.getNormalTexture().getImage()), skinSize);
  const roughness = await sharp(material.getMetallicRoughnessTexture().getImage())
    .resize(skinSize, skinSize).extractChannel('green').raw().toBuffer();
  const ao = skinOcclusion(skin);
  const packed = Buffer.alloc(ao.length * 3);
  for (let i = 0; i < ao.length; ++i) {
    packed[3*i] = ao[i];
    packed[3*i+1] = roughness[i];
  }
  await output(prefix + '_ORM', sharp(packed, { raw: { width: skinSize, height: skinSize, channels: 3 } }), skinSize);
}
write('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(Object.keys(manifest.files).length, '张贴图，共', Object.values(manifest.files).reduce((n,f) => n+f.bytes,0), '字节');
