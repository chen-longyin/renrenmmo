// node tools/models/build-ground.mjs [--check] [素材库] [输出目录]
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { materialOutput, materialRoot } from './material-store.mjs';

const check = process.argv.includes('--check');
const args = process.argv.slice(2).filter(arg => arg !== '--check');
const root = materialRoot(args[0]);
const viewer = path.dirname(root);
const directory = new URL('../../packages/client/src/assets/landscape/', import.meta.url);
const output = materialOutput(root, args[1] ?? directory);
const rules = 'scripts/ground.mjs', shader = 'src/lib/groundSurface.js';
const { groundSources, bakeGround, bakeSoles } = await import(pathToFileURL(path.join(viewer, rules)));
const hash = data => createHash('sha256').update(data).digest('hex');
const entries = JSON.parse(fs.readFileSync(path.join(root, '.manifest.json'))).entries;
const sources = groundSources.map(source => {
  const entry = entries.find(e => e.output === source);
  if (!entry) throw Error('原始素材清单缺少 ' + source);
  const data = fs.readFileSync(path.join(root, source));
  return { source, input: entry.input, sha256: hash(data), data };
});
const files = new Map();
const size = 256;
const inputs = {};
const base = {};
for (const name of ['dirt','grass','stone']) {
  const data = fs.readFileSync(new URL(name + '.webp', directory));
  base[name + '.webp'] = hash(data);
  inputs[name] = await sharp(data).resize(size).greyscale().raw().toBuffer();
}
inputs.leaves = await sharp(sources[2].data).resize(size).extractChannel('alpha').raw().toBuffer();
const { field, slabs } = bakeGround(inputs, size);
const soles = await bakeSoles(sources[0].data, sources[1].data);
for (const [name, data, width, height] of [
  ['field', field, size, size], ['slabs', slabs, size, size], ['soles', soles.data, soles.width, soles.height],
]) {
  const image = sharp(data, { raw: { width, height, channels: 3 } });
  if (name === 'soles') image.blur(.88);
  files.set(name + '.webp', await image.webp({ lossless: true }).toBuffer());
}
const get = file => fs.readFileSync(path.join(viewer, file));
files.set('ground.generated.ts', Buffer.from('// 由 node tools/models/build-ground.mjs 从 renrenmmo-3dview 同步，勿手改。\n' + get(shader)));
const manifest = {
  sources: sources.map(({ data, ...source }) => source), base,
  viewer: { [rules]: hash(get(rules)), [shader]: hash(get(shader)) },
  files: Object.fromEntries(Array.from(files, ([name, bytes]) => [name, hash(bytes)])),
};
files.set('ground-manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
for (const [name, bytes] of files) {
  if (check) {
    const file = output.file(name);
    if (!fs.existsSync(file) || !bytes.equals(fs.readFileSync(file))) {
      console.error('缺失或与素材库不一致', file);
      process.exitCode = 1;
    }
  } else output.write(name, bytes);
}
if (!process.exitCode) console.log(check ? '地表资源一致' : '已生成地表资源', args[1] ?? fileURLToPath(directory));
