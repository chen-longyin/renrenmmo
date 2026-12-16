import fs from 'node:fs';
import { createHash } from 'node:crypto';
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
export function materialOutput(root, directory, extraRoots = []) {
  // 原始工程也可能作为输入。无论本次读哪个包，输出都不能覆盖基础库和图鉴扩展包。
  const source = fs.realpathSync(root);
  const protectedRoots = new Set([path.resolve(root), source, materialRoot()]);
  for (const dir of extraRoots) protectedRoots.add(path.resolve(dir instanceof URL ? fileURLToPath(dir) : dir));
  for (const base of [...protectedRoots]) {
    if (path.basename(base) === 'material-store')
      protectedRoots.add(path.join(path.dirname(base), 'material-store-extend'));
  }
  if (process.env.MATERIAL_VIEWER) {
    for (const name of ['material-store', 'material-store-extend'])
      protectedRoots.add(path.resolve(process.env.MATERIAL_VIEWER, name));
  }
  for (const base of protectedRoots) if (fs.existsSync(base)) protectedRoots.add(fs.realpathSync(base));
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
    const resolved = fs.realpathSync(existing);
    for (const base of protectedRoots) if (contains(base, target) || contains(base, resolved)) {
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

// 一次构建的模型、图标、清单及清理操作共用一批。生成失败时尚未写盘。
export function materialBatch(root, extraRoots = []) {
  const pending = new Map();
  function output(directory) {
    const out = materialOutput(root, directory, extraRoots);
    function queue(name, data) {
      const file = out.file(name);
      if (pending.has(file)) throw Error('重复的素材输出：' + file);
      pending.set(file, { out, name, data });
    }
    return { file: out.file, write: (name, data) => queue(name, Buffer.from(data)), remove: name => queue(name, null) };
  }
  function commit() {
    const changes = [];
    for (const { out, name, data } of pending.values()) {
      const file = out.file(name);
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error('拒绝覆盖目录、符号链接或硬链接：' + file);
      const previous = stat ? fs.readFileSync(file) : null;
      if (data === null ? !stat : previous?.equals(data)) continue;
      const apply = bytes => bytes === null ? fs.rmSync(out.file(name), { force: true }) : out.write(name, bytes);
      changes.push({ apply, previous, data });
    }
    const started = [];
    try {
      for (const change of changes) {
        started.push(change);
        change.apply(change.data);
      }
    } catch (error) {
      const failures = [error];
      for (const change of started.reverse()) {
        try { change.apply(change.previous); } catch (restoreError) { failures.push(restoreError); }
      }
      if (failures.length > 1) throw new AggregateError(failures, '素材写入失败且未能完整恢复原文件');
      throw error;
    }
    pending.clear();
  }
  return { output, commit };
}

// 同名模型可能分属不同套系。按清单中的完整来源路径匹配，只读取当前保留的文件。
export function openMaterialStore(directory) {
  const root = materialRoot(directory);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, '.manifest.json'), 'utf8'));
  const entries = new Map(manifest.entries.map(entry => [entry.input, entry]));
  const outputs = new Map(manifest.entries.map(entry => [entry.output, entry.input]));
  function file(input) {
    const relative = entries.get(input)?.output;
    if (!relative) throw new Error(`素材库未收录：${input}`);
    if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) {
      throw new Error(`素材路径超出素材库：${relative}`);
    }
    return path.join(root, relative);
  }
  // 既保留原始包的索引，也标明游戏工具实际读取的 GLB。多个输入可能指向同一份 GLB。
  function provenance(input, data = fs.readFileSync(file(input))) {
    const entry = entries.get(input);
    const hash = createHash('sha256').update(data).digest('hex');
    if (entry?.sha256 !== hash || !/^[0-9a-f]{64}$/.test(entry.sha))
      throw new Error(`原件记录缺失或素材摘要不符：${input} → ${entry?.output}`);
    return { input, inputSha256: entry.sha, source: entry.output, sourceSha256: hash };
  }
  // 解码与校验使用同一份字节，不能在模型写出后再读一次文件补摘要。
  function read(input) {
    const data = fs.readFileSync(file(input));
    return { data, origin: provenance(input, data) };
  }
  // 职业配方按整理库相对路径引用模型，只使用这一层的内容和摘要。
  function readOutput(name) {
    const input = outputs.get(name);
    if (!input) throw Error('素材库未收录：' + name);
    return read(input);
  }
  return { root, file, read, readOutput, provenance, entry: input => entries.get(input) };
}
