import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';

const { digest, calibratedCandle, calibratedGrip, cachedHair, staticHairSource } = await import(
  new URL('../../../tools/models/game-baseline.mjs', import.meta.url).href
);
const { openMaterialStore } = await import(new URL('../../../tools/models/material-store.mjs', import.meta.url).href);

function fixture() {
  const parent = fileURLToPath(new URL('../../../test/', import.meta.url));
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, 'baseline-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

it('按原始路径保留指向同一个模型的两个来源，拒绝错误的整理库摘要', () => {
  const root = fixture();
  const data = Buffer.from('model');
  const entries = ['静态.gltf', '绑定.gltf'].map(input =>
    ({ input, sha: digest(input), output: '发型.glb', sha256: digest(data) }));
  writeFileSync(join(root, '.manifest.json'), JSON.stringify({ entries }));
  writeFileSync(join(root, '发型.glb'), data);
  const store = openMaterialStore(root);
  expect(store.provenance('静态.gltf')).toEqual({
    input: '静态.gltf', inputSha256: digest('静态.gltf'), source: '发型.glb', sourceSha256: digest(data),
  });
  expect(store.provenance('绑定.gltf').inputSha256).toBe(digest('绑定.gltf'));
  writeFileSync(join(root, '发型.glb'), 'changed');
  expect(() => store.provenance('静态.gltf')).toThrow(/摘要不符/);
});

it('静态发型逐项核对原件和依赖，错误时不能退回缓存', () => {
  const root = fixture();
  const input = 'Hair.gltf', source = 'Hair.glb';
  const json = JSON.stringify({ buffers: [{ uri: 'mesh.bin' }], images: [] });
  const entry = { input, output: source, sha: digest(json), sha256: digest('glb'), dependencies: { 'mesh.bin': digest('bin') } };
  writeFileSync(join(root, '.manifest.json'), JSON.stringify({ entries: [entry] }));
  writeFileSync(join(root, input), json);
  writeFileSync(join(root, 'mesh.bin'), 'bin');
  writeFileSync(join(root, source), 'glb');
  const store = openMaterialStore(root);
  const baseline = { hair: { bob: store.provenance(input) } };
  const read = () => staticHairSource(store, baseline, { id: 'bob', file: store.file(input) }, root);
  expect(read().resources['mesh.bin'].toString()).toEqual('bin');
  writeFileSync(join(root, 'mesh.bin'), 'other');
  expect(read).toThrow(/原件摘要不符/);
});

it('新发型候选独立使用当前清单，常规构建仍锁定旧来源，两者都核对原件', () => {
  const root = fixture();
  const input = 'Universal Base Characters[Source]/Hairstyles/Origin at 0/glTF (Godot)/Hair_Bob.gltf';
  const output = '人物/发型/女/Hair_Bob.glb';
  const json = JSON.stringify({ buffers: [], images: [] });
  const entry = { input, output, sha: digest(json), sha256: digest('current') };
  mkdirSync(dirname(join(root, input)), { recursive: true });
  mkdirSync(dirname(join(root, output)), { recursive: true });
  writeFileSync(join(root, input), json);
  writeFileSync(join(root, output), 'current');
  writeFileSync(join(root, '.manifest.json'), JSON.stringify({ entries: [entry] }));
  const store = openMaterialStore(root);
  const spec = { id: 'bob', file: store.file(input) };
  const old = { hair: { bob: { ...store.provenance(input), sourceSha256: digest('previous') } } };
  expect(() => staticHairSource(store, old, spec, root)).toThrow('基础库不匹配');
  expect(staticHairSource(store, null, spec, root).json).toEqual(JSON.parse(json));
  writeFileSync(join(root, input), '{}');
  expect(() => staticHairSource(store, null, spec, root)).toThrow('原件摘要不符');
});

it('恢复的发型必须同时符合扩展清单、基础库和游戏成品基准', () => {
  const viewer = fixture();
  const key = 'game-preview/hair_bob.glb';
  const folder = join(viewer, 'material-store-extend');
  mkdirSync(join(folder, 'game-preview'), { recursive: true });
  writeFileSync(join(folder, key), 'hair');
  const baseline = { models: { 'hair/bob.glb': digest('hair') } };
  const manifest = { version: 1, store: { sha256: 'store' }, files: { [key]: { bytes: 4, sha256: digest('hair') } } };
  const read = () => cachedHair(viewer, baseline, 'bob', manifest, 'store');
  expect(read().toString()).toBe('hair');
  manifest.store.sha256 = 'other';
  expect(read).toThrow(/扩展包/);
  manifest.store.sha256 = 'store';
  writeFileSync(join(folder, key), 'fake');
  expect(read).toThrow(/摘要不符/);
  manifest.files[key].sha256 = digest('fake');
  expect(read).toThrow(/基准不一致/);
});

it('烛台只对已核对的原始网格应用量化法线，输出再核对成品摘要', async () => {
  const data = new Int16Array([1, 2, 3, 4, 5, 6]);
  const attribute = { getArray: () => data, getCount: () => 2, getElementSize: () => 3 };
  const mesh = { listPrimitives: () => [{ getAttribute: () => attribute }] };
  const doc = { getRoot: () => ({ listMeshes: () => [mesh] }) };
  const io = { writeBinary: () => Buffer.from(data.buffer) };
  const expected = Buffer.from(new Int16Array([1, 2, 3, -4, 5, 6]).buffer);
  const baseline = { models: { 'item_candle.glb': digest(expected) },
    candle: { before: digest(io.writeBinary()), normals: [[1, -4, 5, 6]] } };
  await expect(calibratedCandle(doc, io, baseline)).resolves.toEqual(expected);
  await expect(calibratedCandle(doc, io, baseline)).rejects.toThrow(/输入发生变化/);
});

it('盾牌复用完整精度的握点，偏差达到 0.1 毫米时须重新标定', () => {
  const measured = { position: [0, 0, 0], rotation: [0, 0, 0, 1] };
  const position = [0.000024123456789, 0, 0];
  expect(calibratedGrip(measured, position, 'shield')).toEqual({ position, rotation: measured.rotation });
  expect(() => calibratedGrip(measured, [0.0001, 0, 0], 'shield')).toThrow(/握点/);
  expect(() => calibratedGrip(measured, [0, NaN, 0], 'shield')).toThrow(/握点/);
});
