import fs from 'node:fs';
import path from 'node:path';
import { materialBatch, materialRoot } from './material-store.mjs';

const viewer = path.resolve(process.env.MATERIAL_VIEWER || path.dirname(materialRoot()));
const batch = materialBatch(materialRoot(), [viewer]);
for (const [file, destination] of [
  ['militaryFabric.ts', new URL('../../packages/client/src/', import.meta.url)],
  ['militaryGlow.ts', new URL('../../packages/client/src/', import.meta.url)],
  ['militaryStyles.ts', new URL('../../packages/shared/src/', import.meta.url)],
]) {
  const output = batch.output(destination);
  const source = fs.readFileSync(path.join(viewer, 'src/lib', file));
  if (process.argv.includes('--check')) {
    if (!fs.readFileSync(output.file(file)).equals(source)) throw Error('军装素材不同步 ' + file);
  } else output.write(file, source);
}
batch.commit();
