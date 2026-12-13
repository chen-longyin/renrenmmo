// 保留授权贴图，缩小后用于公告板特效；不生成模型或替代图案。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { materialOutput, materialRoot } from './material-store.mjs';

const root = materialRoot(process.argv[2]);
const source = path.join(root, '贴图/粒子特效');
const out = materialOutput(root, process.argv[3] ?? new URL('../../packages/client/public/effects/', import.meta.url));
const license = fs.readFileSync(path.join(root, '资料/粒子特效/LICENSE.txt'), 'utf8');
if (!license.includes('Creative Commons Zero, CC0')) throw Error('特效素材许可证不符');
const files = [];
for (const name of ['flame_01.png', 'spark_04.png', 'slash_02.png', 'magic_02.png', 'circle_03.png', 'light_01.png', 'flame_05.png']) {
  const bytes = fs.readFileSync(path.join(source, name));
  out.write(name, await sharp(bytes).resize(256, 256, { fit: 'inside' }).png().toBuffer());
  files.push({ name, sourceSha256: createHash('sha256').update(bytes).digest('hex') });
}
out.write('LICENSE.txt', license);
out.write(
  'manifest.json',
  JSON.stringify(
    {
      source: 'https://kenney.nl/assets/particle-pack',
      mirror: 'https://github.com/Calinou/kenney-particle-pack',
      license: 'CC0-1.0',
      files,
    },
    null,
    2,
  ) + '\n',
);
