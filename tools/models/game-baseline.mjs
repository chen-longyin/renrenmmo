import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const digest = data => createHash('sha256').update(data).digest('hex');

export function gameBaseline(viewer) {
  const file = path.join(viewer, 'generated/game-baseline.json');
  const baseline = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (baseline.version !== 1) throw Error('不支持的游戏模型基准：' + file);
  return baseline;
}

export function matchModel(baseline, file, bytes) {
  if (digest(bytes) !== baseline.models[file]) throw Error('与游戏模型基准不一致：' + file);
  return bytes;
}

// 原件重新烘焙后仅保留游戏标定过的量化法线。输入变化时先重新比对，不能按旧索引修改新网格。
export async function calibratedCandle(doc, io, baseline) {
  const raw = await io.writeBinary(doc);
  const { before, normals } = baseline.candle;
  if (digest(raw) !== before) throw Error('烛台输入发生变化，请重新校准 item_candle.glb');
  const attribute = doc.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('NORMAL');
  const data = attribute.getArray();
  if (!(data instanceof Int16Array) || attribute.getElementSize() !== 3) throw Error('烛台法线格式变化');
  for (const [index, ...normal] of normals) {
    if (!Number.isInteger(index) || index < 0 || index >= attribute.getCount() ||
        normal.length !== 3 || normal.some(x => !Number.isInteger(x) || Math.abs(x) > 32767))
      throw Error('烛台法线记录无效');
    data.set(normal, index * 3);
  }
  return matchModel(baseline, 'item_candle.glb', await io.writeBinary(doc));
}

// 整理库中静态版和绑定版指向同一 GLB。完整重建必须读取 Origin at 0 的原始 glTF。
export function staticHairSource(store, baseline, spec, originals) {
  const source = path.relative(store.root, spec.file);
  const record = baseline === null ? null : baseline.hair[spec.id];
  const input = baseline === null
    ? 'Universal Base Characters[Source]/Hairstyles/Origin at 0/glTF (Godot)/' + path.basename(spec.file, '.glb') + '.gltf'
    : record?.input;
  const entry = store.entry(input);
  if (!entry || entry.output !== source || (record && (record.source !== source ||
      entry.sha !== record.inputSha256 || entry.sha256 !== record.sourceSha256)))
    throw Error('静态发型与基础库不匹配：' + spec.file);
  store.provenance(input);
  const root = fs.realpathSync(originals);
  function checked(name, sha) {
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep) || fs.realpathSync(file) !== file)
      throw Error('发型原件路径无效：' + name);
    const bytes = fs.readFileSync(file);
    if (digest(bytes) !== sha) throw Error('发型原件摘要不符：' + name);
    return bytes;
  }
  const json = JSON.parse(checked(entry.input, entry.sha));
  const resources = {};
  for (const { uri } of [...json.buffers, ...json.images]) {
    const input = path.join(path.dirname(entry.input), decodeURIComponent(uri));
    const sha = entry.dependencies?.[input];
    if (!sha) throw Error('未登记的发型依赖：' + input);
    resources[uri] = checked(input, sha);
  }
  return { json, resources };
}

// 只有图鉴扩展包、没有单独安装原始工程的机器可以恢复游戏成品。禁止退回到绑定版重新量化。
export function cachedHair(viewer, baseline, id, manifest, storeDigest) {
  const key = 'game-preview/hair_' + id + '.glb';
  const file = path.join(viewer, 'material-store-extend', key);
  const entry = manifest.files[key];
  if (!entry || manifest.version !== 1 || manifest.store?.sha256 !== storeDigest ||
      fs.realpathSync(file) !== file) throw Error('请安装匹配的图鉴扩展包或指定 MATERIAL_ORIGINALS：' + file);
  const data = fs.readFileSync(file);
  if (data.length !== entry.bytes || digest(data) !== entry.sha256) throw Error('扩展文件摘要不符：' + file);
  return matchModel(baseline, 'hair/' + id + '.glb', data);
}

export function calibratedGrip(measured, position, name) {
  if (!measured.position.every(Number.isFinite) || !Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite) ||
      Math.hypot(...measured.position.map((v, i) => v - position[i])) >= 0.0001)
    throw Error('请重新核对盾牌握点：' + name);
  return { position, rotation: measured.rotation };
}
