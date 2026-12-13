import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function materialRoot(directory) {
  return path.resolve(directory || process.env.MATERIAL_ROOT || '/root/workspace/renrenmmo-3dview/material-store');
}

function contains(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// 先检查输出目录，再逐个检查文件，防止子目录或已有文件通过链接指回素材库。
export function materialOutput(root, directory) {
  const source = fs.realpathSync(root);
  const dir = path.resolve(directory instanceof URL ? fileURLToPath(directory) : directory);
  function file(name) {
    const target = path.resolve(dir, name);
    if (!contains(dir, target)) throw new Error(`路径超出输出目录：${target}`);
    // 尚未创建的路径从最近的已有上级解析。断开的符号链接交给 realpath 报错。
    let existing = target;
    while (!fs.lstatSync(existing, { throwIfNoEntry: false })) {
      const parent = path.dirname(existing);
      if (parent === existing) throw new Error(`无法解析输出路径：${target}`);
      existing = parent;
    }
    if (contains(root, target) || contains(source, fs.realpathSync(existing))) {
      throw new Error(`素材库只读，请将输出放在库外：${target}`);
    }
    return target;
  }
  file('.');
  function write(name, data) {
    const target = file(name);
    const stat = fs.statSync(target, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.nlink > 1) throw new Error(`拒绝覆盖有硬链接的文件：${target}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
  return { file, write };
}

// 同名模型可能分属不同套系。按清单中的完整来源路径匹配，只读取当前保留的文件。
export function openMaterialStore(directory) {
  const root = materialRoot(directory);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, '.manifest.json'), 'utf8'));
  const outputs = new Map(manifest.entries.map(({ input, output }) => [input, output]));
  function file(input) {
    const relative = outputs.get(input);
    if (!relative) throw new Error(`素材库未收录：${input}`);
    if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) {
      throw new Error(`素材路径超出素材库：${relative}`);
    }
    return path.join(root, relative);
  }
  return { root, file };
}
