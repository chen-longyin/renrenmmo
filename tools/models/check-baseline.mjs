// 完整验收必须从原始静态发型、分离式 OBJ/glTF 和基础库重建。扩展包缓存不参与。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { materialRoot } from './material-store.mjs';
import { digest, gameBaseline } from './game-baseline.mjs';

const game = path.resolve(import.meta.dirname, '../..');
const base = fs.realpathSync(materialRoot());
const viewer = path.dirname(base);
if (!process.env.MATERIAL_ORIGINALS) throw Error('完整重建需要 MATERIAL_ORIGINALS 指向原始工程归档');
const originals = fs.realpathSync(process.env.MATERIAL_ORIGINALS);
const baseline = gameBaseline(viewer);
const tests = path.join(game, 'test');
fs.mkdirSync(tests, { recursive:true });
const work = fs.mkdtempSync(path.join(tests, 'model-check-'));
const models = path.join(work, 'public/models');

function run(script, ...args) {
  console.log('核对', path.basename(script), args.filter(a => a.startsWith('--')).join(' '));
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd:game, stdio:'inherit', env:{ ...process.env, MATERIAL_ROOT:base, MATERIAL_VIEWER:viewer, MATERIAL_ORIGINALS:originals },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error('重建失败：' + script);
}
const build = (name, ...args) => run(path.join(import.meta.dirname, 'build' + (name ? '-' + name : '') + '.mjs'), ...args);

try {
  const verify = path.join(viewer, 'scripts/game-baseline.mjs');
  run(verify, game, '--check');
  build('', base, models, '--complete');
  build('', base, models, '--complete', '--mage-only');
  build('combat', base, path.join(models, 'combat'));
  build('creatures', base, models);
  for (const group of ['village', 'props', 'nature']) build(group, base, path.join(models, group));
  build('staff', path.join(import.meta.dirname, 'staff-source.glb'), models);
  build('items', base, models);
  build('mining', base, models);
  for (const group of ['weapons', 'advanced-items', 'firearms']) build(group, originals, models);
  build('advanced-items', originals, models, '--mage-only');
  build('outfits', originals, path.join(models, 'outfits-v2'));
  build('professions', '--output', work);

  const errors = [];
  const missing = new Set(Object.keys(baseline.models));
  let checked = 0;
  for (const dir of ['public', 'src']) {
    const folder = path.join(work, dir);
    for (const file of fs.readdirSync(folder, { recursive:true })) {
      const source = path.join(folder, file);
      if (!fs.statSync(source).isFile()) continue;
      const rel = path.relative(models, source);
      const bytes = fs.readFileSync(source);
      if (rel.endsWith('.glb') && (!missing.delete(rel) || digest(bytes) !== baseline.models[rel]))
        errors.push('未登记或与基准不同 ' + rel);
      let target = path.join(game, 'packages/client', dir, file);
      if (rel.startsWith('combat/')) target = path.join(game, 'local-assets', rel);
      if (rel === 'avatarCatalog.ts') target = path.join(game, 'packages/shared/src', rel);
      if (['runGaits.json','stridePose.ts'].includes(rel)) target = path.join(game, 'packages/client/src', rel);
      if (!fs.existsSync(target) || !bytes.equals(fs.readFileSync(target))) errors.push('游戏文件不一致 ' + target);
      checked++;
    }
  }
  for (const file of missing) errors.push('未重建 ' + file);
  if (errors.length) throw Error(errors.join('\n'));
  console.log('逐字节核对通过，共', checked, '个文件，包含', Object.keys(baseline.models).length, '份模型及动作');
} finally {
  fs.rmSync(work, { recursive:true, force:true });
}
