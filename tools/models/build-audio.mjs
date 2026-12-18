/** 只同步已制作的游戏用音频和时间表，采样源留在素材库。 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { materialRoot, materialOutput } from './material-store.mjs';

const root = materialRoot();
const library = path.dirname(root);
const source = path.join(library, '.material-work/audio/release');
const target = materialOutput(root, new URL('../../packages/client/src/assets/audio/', import.meta.url));
const verify = process.argv.includes('--check');
const digest = data => createHash('sha256').update(data).digest('hex');
const manifest = { sources: digest(fs.readFileSync(path.join(library, 'scripts/audio/sources.json'))), files: {} };
const timeline = JSON.parse(fs.readFileSync(path.join(source, 'cues.json'), 'utf8'));
if (!timeline.sfx || !timeline.events || !timeline.songs) throw Error('音频时间表不完整，请先在素材库完整制作一次');
const foley = JSON.parse(fs.readFileSync(path.join(library, 'scripts/audio/foley.json'), 'utf8'));
if (!foley.falls || !foley.layers?.coin || !foley.mix?.coin || !isDeepStrictEqual(timeline.foley, foley) ||
    Object.keys(foley.layers).some(id => id in timeline.sfx))
  throw Error('原版合成声、脚步或倒地混音与素材库不一致，请先重建并校验音效');
for (const id of ['wolf', 'slime', 'mushroom', 'bull', 'ghost', 'skullGhost', 'demon', 'otherPlayer', 'ancientDragon']) {
  if (timeline.sfx[id+'Death']?.length !== (id === 'ancientDragon' ? 2 : 3))
    throw Error('倒地音效缺少变体 ' + id);
}
const expected = new Set(['cues.json', 'sfx.mp3', 'events.mp3', 'pursuit-0.mp3', 'fury-0.mp3',
  'wind.mp3', 'birds.mp3', 'river.mp3', 'fire.mp3', 'waste.mp3', 'rift.mp3', 'forest.mp3', 'night.mp3']);
for (const [track, count] of Object.entries(timeline.songs)) {
  if (!/^[a-z]+$/.test(track) || !Number.isSafeInteger(count) || count < 1) throw Error('无效的音轨 ' + track);
  for (let i = 0; i < count; i++) expected.add(track + '-' + i + '.mp3');
}

// 先完整校验输入，防止单独制作途中把残缺的曲目覆盖到游戏。
const files = new Map();
let size = 0;
for (const name of [...expected].sort()) {
  const bytes = fs.readFileSync(path.join(source, name));
  if (!bytes.length) throw Error('空音频文件 ' + name);
  manifest.files[name] = { sha256: digest(bytes), bytes: bytes.length };
  size += bytes.length;
  files.set(name, bytes);
}
for (const name of fs.readdirSync(source)) {
  if (!expected.has(name)) throw Error('请核对未登记的素材库文件 ' + name);
}
if (size > 20_000_000) throw Error('音频包超过 20 MB');
files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
if (fs.existsSync(target.file('.'))) {
  for (const name of fs.readdirSync(target.file('.'))) {
    if (!files.has(name)) throw Error('请核对未登记的游戏文件 ' + name);
  }
}
for (const [name, bytes] of files) {
  if (verify) {
    if (!fs.readFileSync(target.file(name)).equals(bytes)) throw Error('声音资源不一致 ' + name);
  } else target.write(name, bytes);
}
console.log(verify ? '已核对' : '已同步', expected.size, '份声音资源，共', size, '字节');
