import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const { materialOutput, materialRoot, openMaterialStore } = await import(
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
