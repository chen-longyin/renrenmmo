// 游戏维护实际用字和首屏分组，素材库维护来源、裁剪及原始字库缓存。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loginReleases } from './login-releases.mjs';
import { materialBatch, materialRoot } from './models/material-store.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fonts = new URL('../packages/client/src/assets/fonts/', import.meta.url);
const licenses = new URL('../packages/client/public/licenses/fonts/', import.meta.url);
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const mode = process.argv[2];
assert(['--build', '--check', '--verify'].includes(mode));

// 固定文本也可能由模板、服务端提示或配置拼成，按字符收集，避免只扫描一对引号内的汉字。
function collect() {
  const html = read('packages/client/index.html');
  const sets = { first: new Set(), game: new Set(), story: new Set() };
  function add(group, source) {
    for (const c of source) if (c >= ' ' && !/[\u007f-\u009f\ufeff\u200b-\u200f\u2028\u2029]/u.test(c)) sets[group].add(c);
  }
  for (let code = 32; code < 127; code++) add('first', String.fromCodePoint(code));
  add('first', html.slice(html.indexOf('<div id="overlay">')).replace(/<dl>[\s\S]*?<\/dl>/g, ''));
  add('first', '北京时间待发布');
  for (const release of loginReleases(read('docs/RELEASE_NOTES.md'))) add('first', release.highlights.join(''));
  add('game', html);
  add('game', '≤≥');
  for (const pkg of ['client', 'shared', 'server']) {
    const dir = 'packages/' + pkg + '/src';
    for (const file of fs.readdirSync(path.join(root, dir), { recursive: true })) {
      if (!/\.(ts|css|json)$/.test(file) || file.startsWith('assets' + path.sep + 'fonts' + path.sep)) continue;
      const group = pkg === 'client' && /^auth(Screen|State)\.ts$/.test(file) ? 'first'
        : pkg === 'shared' && file === 'story.ts' ? 'story' : 'game';
      const source = read(dir + '/' + file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      // 章节名和调查点在常驻任务栏、地图上也可见，不能因为这些文字提前加载剧情包。
      if (group === 'story') {
        for (const match of source.matchAll(/(?:\b(?:name|title):\s*|\bhuntChapter\(\s*)['"]([^'"]+)['"]/g)) add('game', match[1]);
      }
      add(group, source.replace(/\\u(?:\{([0-9a-f]+)\}|([0-9a-f]{4}))/gi, (_, a, b) => String.fromCodePoint(parseInt(a ?? b, 16))));
    }
  }
  const seen = new Set();
  return Object.fromEntries(Object.entries(sets).map(([group, chars]) => {
    const unique = [...chars].filter(c => !seen.has(c)).sort();
    for (const c of unique) seen.add(c);
    return [group, unique.join('')];
  }));
}

const groups = collect();
const viewer = process.env.MATERIAL_VIEWER || path.dirname(materialRoot());
const release = path.join(viewer, '.material-work/fonts/release');
if (mode !== '--check') {
  const localPython = path.join(viewer, '.material-work/fonts/venv/bin/python3');
  const python = fs.existsSync(localPython) ? localPython : 'python3';
  const result = spawnSync(python, [path.join(viewer, 'scripts/fonts/build.py')], {
    input: JSON.stringify(groups), stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(1);
}

const localFile = name => new URL(name, name.endsWith('.txt') ? licenses : fonts);
function load(name) {
  const file = localFile(name);
  if (mode === '--check') return fs.readFileSync(file);
  const bytes = fs.readFileSync(path.join(release, name));
  if (mode === '--verify') assert(bytes.equals(fs.readFileSync(file)), '与素材库不一致：' + name);
  return bytes;
}

const manifest = load('manifest.json');
const { faces, sha256, sources } = JSON.parse(manifest);
const files = new Map([['manifest.json', manifest]]);
let first = 0, total = 0;
for (const name of ['fonts.css', ...new Set(Object.values(sources).map(s => s.licenseFile)), ...faces.map(f => f.file)]) {
  assert(/^[\w-]+\.(woff2|css|txt)$/.test(name), '非法文件名');
  const bytes = load(name);
  assert.equal(digest(bytes), sha256[name], '校验失败：' + name);
  if (name.endsWith('.woff2')) {
    assert.equal(bytes.toString('ascii', 0, 4), 'wOF2');
    total += bytes.length;
    if (name.endsWith('-first.woff2')) first += bytes.length;
  }
  files.set(name, bytes);
}
for (const src of Object.values(sources)) assert.equal(sha256[src.licenseFile], src.licenseSha256);
const icons = new Set(faces.filter(f => f.family === 'Renren Symbols').flatMap(f => [...f.characters]));
for (const family of ['Renren Sans', 'Renren Serif']) {
  const available = new Set(icons);
  for (const [group, chars] of Object.entries(groups)) {
    const face = faces.find(f => f.family === family && f.group === group);
    assert(face, family + ' 缺少分包 ' + group);
    for (const c of face.characters) {
      assert(!available.has(c), family + ' 分包重复字符 ' + c);
      available.add(c);
    }
    const missing = [...chars].filter(c => !available.has(c));
    assert(!missing.length, family + ' ' + group + ' 缺字 ' + missing.join('') + '，请运行 pnpm fonts:build');
  }
}
console.log('首屏 ' + (first / 1024).toFixed(1) + ' KiB，全部字体 ' + (total / 1024).toFixed(1) + ' KiB');
assert(first <= 300 * 1024 && total <= 2.5 * 1024 * 1024, '字体超出载入预算');
if (mode === '--build') {
  const batch = materialBatch(materialRoot());
  const output = batch.output(fonts), licenseOutput = batch.output(licenses);
  for (const [name, bytes] of files) (name.endsWith('.txt') ? licenseOutput : output).write(name, bytes);
  batch.commit();
}
