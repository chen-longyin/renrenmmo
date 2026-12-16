import fs, { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const { materialBatch, materialOutput, materialRoot, openMaterialStore } = await import(
  new URL('../../../tools/models/material-store.mjs', import.meta.url).href
);

function fixture() {
  const parent = fileURLToPath(new URL('../../../test/', import.meta.url));
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(path.join(parent, 'model-store-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, '素材库');
  mkdirSync(root);
  return { root, output: path.join(dir, '素材库 产物#1') };
}

describe('离线素材库', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('命令行目录优先于环境变量，默认使用人人大陆素材库', () => {
    vi.stubEnv('MATERIAL_ROOT', undefined);
    expect(materialRoot()).toBe('/root/workspace/renrenmmo-3dview/material-store');
    vi.stubEnv('MATERIAL_ROOT', 'env-store');
    expect(materialRoot()).toBe(path.resolve('env-store'));
    expect(materialRoot('cli-store')).toBe(path.resolve('cli-store'));
  });

  it('按完整来源路径区分同名模型，拒绝缺项及越界映射', () => {
    const { root } = fixture();
    const entries = [
      { input: 'Big/Demon.gltf', output: '怪物/大型/Demon.glb' },
      { input: 'Flying/Demon.gltf', output: '怪物/飞行/Demon.glb' },
      { input: 'outside', output: '../outside.glb' },
      { input: 'absolute', output: '/absolute.glb' },
    ];
    writeFileSync(path.join(root, '.manifest.json'), JSON.stringify({ entries }));
    const store = openMaterialStore(root);
    expect(store.file('Big/Demon.gltf')).toBe(path.join(root, '怪物/大型/Demon.glb'));
    expect(store.file('Flying/Demon.gltf')).toBe(path.join(root, '怪物/飞行/Demon.glb'));
    expect(() => store.file('Demon.gltf')).toThrow('未收录');
    expect(() => store.file('outside')).toThrow('超出素材库');
    expect(() => store.file('absolute')).toThrow('超出素材库');
  });

  it('拒绝将素材库本身、已有子目录和待创建的子目录作为输出目录', () => {
    const { root } = fixture();
    const source = path.join(root, '贴图/粒子特效');
    mkdirSync(source, { recursive: true });
    expect(() => materialOutput(root, root)).toThrow('素材库只读');
    expect(() => materialOutput(root, source)).toThrow('素材库只读');
    expect(() => materialOutput(root, path.join(source, '新增/特效'))).toThrow('素材库只读');
    expect(existsSync(path.join(source, '新增'))).toBe(false);
  });

  it('默认文件 URL 正确解码中文、空格和井号，命令行路径保留字面百分号', () => {
    const { root, output } = fixture();
    const out = materialOutput(root, pathToFileURL(output));
    out.write('hair/01.glb', 'first');
    out.write('hair/01.glb', 'second');
    expect(readFileSync(path.join(output, 'hair/01.glb'), 'utf8')).toBe('second');
    expect(() => out.write('../other.glb', 'invalid')).toThrow('超出输出目录');
    const custom = path.join(output, '保留%20');
    materialOutput(root, custom).write('manifest.json', '{}');
    expect(readFileSync(path.join(custom, 'manifest.json'), 'utf8')).toBe('{}');
  });

  it('后续来源摘要错误时，保留整批旧模型、图标和待清理文件', () => {
    const { root, output } = fixture();
    const entries = [{ input: '源.gltf', output: '源.glb', sha: 'a'.repeat(64), sha256: 'b'.repeat(64) }];
    writeFileSync(path.join(root, '.manifest.json'), JSON.stringify({ entries }));
    writeFileSync(path.join(root, '源.glb'), 'changed');
    const store = openMaterialStore(root);
    mkdirSync(output);
    writeFileSync(path.join(output, 'old.glb'), 'old');
    writeFileSync(path.join(output, 'model.glb'), 'published');
    const batch = materialBatch(root);
    const models = batch.output(output);
    models.remove('old.glb');
    models.write('model.glb', 'new');
    batch.output(path.join(output, 'ui')).write('icon.webp', 'icon');
    expect(() => store.read('源.gltf')).toThrow('摘要不符');
    expect(() => store.readOutput('源.glb')).toThrow('摘要不符');
    expect(readFileSync(models.file('model.glb'), 'utf8')).toBe('published');
    expect(readFileSync(models.file('old.glb'), 'utf8')).toBe('old');
    expect(existsSync(models.file('ui/icon.webp'))).toBe(false);
  });

  it('提交前重新检查全批路径，末尾出现硬链接也不覆盖前面的模型', () => {
    const { root, output } = fixture();
    const batch = materialBatch(root);
    const models = batch.output(output);
    mkdirSync(output);
    writeFileSync(models.file('model.glb'), 'published');
    models.write('model.glb', 'new');
    models.write('manifest.json', 'new-manifest');
    linkSync(models.file('model.glb'), models.file('manifest.json'));
    expect(() => batch.commit()).toThrow('硬链接');
    expect(readFileSync(models.file('model.glb'), 'utf8')).toBe('published');
  });

  it('写入中途失败时还原已清理的文件，重试后再一起生效', () => {
    const { root, output } = fixture();
    const batch = materialBatch(root);
    const models = batch.output(output);
    mkdirSync(output);
    writeFileSync(models.file('old.glb'), 'old');
    models.remove('old.glb');
    models.write('new.glb', 'new');
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => { throw Error('模拟写入失败'); });
    try {
      expect(() => batch.commit()).toThrow('模拟写入失败');
    } finally {
      write.mockRestore();
    }
    expect(readFileSync(models.file('old.glb'), 'utf8')).toBe('old');
    expect(existsSync(models.file('new.glb'))).toBe(false);
    batch.commit();
    expect(existsSync(models.file('old.glb'))).toBe(false);
    expect(readFileSync(models.file('new.glb'), 'utf8')).toBe('new');
  });

  it('从原始工程构建时仍保护基础库和扩展包，拒绝输出目录的别名', () => {
    const { root, output } = fixture();
    const viewer = path.join(output, 'viewer');
    vi.stubEnv('MATERIAL_VIEWER', viewer);
    for (const name of ['material-store', 'material-store-extend']) {
      const dir = path.join(viewer, name);
      expect(() => materialOutput(root, dir)).toThrow('素材库只读');
      mkdirSync(dir, { recursive: true });
      const alias = path.join(output, name + '-alias');
      symlinkSync(dir, alias, 'junction');
      expect(() => materialOutput(root, alias)).toThrow('素材库只读');
    }
  });

  it('检查素材库别名和输出子目录链接，不能在库内新建目录', () => {
    const { root, output } = fixture();
    const alias = root + '-alias';
    symlinkSync(root, alias, 'junction');
    expect(() => materialOutput(alias, root)).toThrow('素材库只读');
    expect(() => materialOutput(root, path.join(alias, '新增'))).toThrow('素材库只读');
    const out = materialOutput(root, output);
    mkdirSync(output);
    symlinkSync(root, path.join(output, 'hair'), 'junction');
    expect(() => out.write('hair/新增/01.glb', 'new')).toThrow('素材库只读');
    expect(existsSync(path.join(root, '新增'))).toBe(false);
  });

  it('输出文件通过符号链接或硬链接指向原图时保留原始内容', () => {
    const { root, output } = fixture();
    const original = path.join(root, 'flame_01.png');
    writeFileSync(original, 'original');
    mkdirSync(output);
    const out = materialOutput(root, output);
    symlinkSync(original, path.join(output, 'flame_01.png'), 'file');
    linkSync(original, path.join(output, 'shared.png'));
    expect(() => out.write('flame_01.png', 'resized')).toThrow('素材库只读');
    expect(() => out.write('shared.png', 'resized')).toThrow('硬链接');
    expect(readFileSync(original, 'utf8')).toBe('original');
  });
});
