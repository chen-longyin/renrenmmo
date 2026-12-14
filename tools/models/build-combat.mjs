// node tools/models/build-combat.mjs [素材库] [输出目录]
// 只读取查看器已有的动作和骨架约束，输出游戏实际播放的纯动画包。
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { NodeIO } from '@gltf-transform/core';
import { dedup, prune, resample } from '@gltf-transform/functions';
import { materialOutput, materialRoot } from './material-store.mjs';
import axeCarry from '../../packages/client/src/axeCarry.json' with { type: 'json' };
import axeGuard from '../../packages/client/src/axeGuard.json' with { type: 'json' };

const root = materialRoot(process.argv[2]);
const viewer = path.dirname(root);
const target = process.argv[3] ?? new URL('../../local-assets/combat', import.meta.url);
// 材料目录可能是符号链接，查看器项目和原始素材的实际地址都需要保护。
function writer(directory) {
  const raw = materialOutput(root, directory);
  const out = materialOutput(viewer, directory);
  return (file, data) => {
    raw.file(file);
    out.write(file, data);
  };
}
const write = writer(target);
const library = path.join(viewer, 'generated/animations');
const io = new NodeIO();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const assets = [];

const output = new Map();

// 单手携行只导出右臂，双手跑动导出脊柱及以上的骨骼。两者均保留右手挂点。
function axeClips(doc, rig, manifest) {
  const names = ['Axe_2H_Idle', 'Axe_2H_Chop', 'Axe_2H_Swing', 'Axe_2H_Heavy',
    ...Object.values(axeCarry), ...Object.values(axeGuard)];
  const animations = doc.getRoot().listAnimations();
  for (const [base, name] of [...Object.entries(axeCarry), ...Object.entries(axeGuard)]) {
    if (manifest.clips.find(c => c.name === name)?.source !== base)
      throw Error('素材库动作 ' + name + ' 必须使用 ' + base + '，请在查看器中运行 npm run generate:axe');
  }
  for (const name of names) {
    const clip = animations.find(a => a.getName() === name);
    const meta = manifest.clips.find(c => c.name === name);
    const loop = /_(Idle|Run(?:Left|Right|Back|LeanL|LeanR)?|Rest)$/.test(name);
    if (!clip || !meta || meta.loop !== loop || clip.getExtras().loop !== loop)
      throw Error('素材库缺少持斧动作 ' + name + '，请在查看器中运行 npm run generate:axe');
  }
  for (const a of animations) if (!names.includes(a.getName())) a.dispose();
  // 先用完整骨架求出挂点的手部局部坐标，再移除可复用的通用轨道。
  reparentSocket(doc, rig, manifest);
  function subtree(name) {
    const nodes = new Set();
    doc.getRoot().listNodes().find(n => n.getName() === name).traverse(n => nodes.add(n));
    return nodes;
  }
  const arm = subtree('clavicle_r'), upper = subtree('spine_01');
  for (const a of doc.getRoot().listAnimations()) {
    const keep = a.getName().startsWith('Axe_1H_') ? arm : a.getName().startsWith('Axe_2H_Run') ? upper : null;
    if (!keep) continue;
    for (const c of a.listChannels()) if (!keep.has(c.getTargetNode())) c.dispose();
    const used = new Set(a.listChannels().map(c => c.getSampler()));
    for (const sampler of a.listSamplers()) if (!used.has(sampler)) sampler.dispose();
  }
}

// 查看器把双手挂点放在骨架根下。改成右手局部轨道，才能与跑步下半身、转身和跳跃混合。
function reparentSocket(doc, rig, manifest) {
  const nodes = doc.getRoot().listNodes();
  const hand = nodes.find(n => n.getName() === 'hand_r');
  const socket = nodes.find(n => n.getName() === 'AxeSocket');
  const rest = nodes.map(n => n.getMatrix());
  const matrix = new Matrix4(), inverse = new Matrix4(), q = new Quaternion(), previous = new Quaternion();
  const position = new Vector3(), scale = new Vector3();
  const impacts = {};
  for (const animation of doc.getRoot().listAnimations()) {
    const clip = manifest.clips.find(c => c.name === animation.getName());
    if (clip.impactFrames) impacts[clip.name] = clip.impactFrames[0] / manifest.fps;
    const channels = animation.listChannels();
    const tracks = channels.filter(c => c.getTargetNode() === socket);
    const samples = tracks[0].getSampler().getInput().getCount();
    // 重新分配挂点的输出，避免改写与其他关节共享的访问器。
    const outputs = tracks.map(c => c.getSampler().getOutput().clone());
    for (let i = 0; i < samples; i++) {
      for (const c of channels) {
        const v = c.getSampler().getOutput().getElement(i, []);
        if (c.getTargetPath() === 'rotation') c.getTargetNode().setRotation(v);
        else c.getTargetNode().setTranslation(v);
      }
      matrix.fromArray(socket.getWorldMatrix()).premultiply(inverse.fromArray(hand.getWorldMatrix()).invert());
      matrix.decompose(position, q, scale);
      if (i && q.dot(previous) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      previous.copy(q);
      for (const [j, c] of tracks.entries()) {
        outputs[j].setElement(i, c.getTargetPath() === 'rotation' ? q.toArray() : position.toArray());
      }
    }
    tracks.forEach((c, j) => c.getSampler().setOutput(outputs[j]));
  }
  nodes.forEach((node, i) => node.setMatrix(rest[i]));
  hand.addChild(socket);
  for (const channel of doc.getRoot().listAnimations().find(a => a.getName() === 'Axe_2H_Idle').listChannels()) {
    if (channel.getTargetNode() !== socket) continue;
    const v = channel.getSampler().getOutput().getElement(0, []);
    if (channel.getTargetPath() === 'rotation') socket.setRotation(v);
    else socket.setTranslation(v);
  }
  const { gripArc } = socket.getExtras();
  for (const bone of ['upperarm_r', 'lowerarm_r']) {
    const q = gripArc?.[bone];
    if (!Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite) || Math.abs(Math.hypot(...q) - 1) > .0001)
      throw Error('缺少换手过渡 ' + bone + '，请在查看器中运行 npm run generate:axe');
  }
  socket.setExtras({ scale: rig.scale, spacing: rig.spacing, palms: rig.palms, impacts, gripArc });
}

// 在优化采样前按源事件帧拼接。读条和收势分开，取消读条时绝不自动播放爆发。
function staffClips(doc, manifest, rig) {
  const original = doc.getRoot().listAnimations();
  const bolt = manifest.clips.find(c => c.name === 'Staff_Fireball_Release');
  if (bolt.events.find(e => e.name === 'fireballRelease').frame / bolt.frames !== 6 / 21)
    throw Error('法杖释放帧已变化，请同步 weaponMotions.ts 的施法节奏');
  const clip = name => original.find(a => a.getName() === 'Staff_' + name);
  if (!clip('Run')?.getExtras().loop || !manifest.clips.some(c => c.name === 'Staff_Run' && c.loop))
    throw Error('素材库缺少循环持杖奔跑动作，请在查看器中运行 npm run generate:staff');
  const area = manifest.clips.find(c => c.name === 'Staff_Area_Release');
  const impact = area.events.find(e => e.name === 'areaImpact').frame * area.sampleRate / manifest.fps;
  function join(name, parts) {
    const anim = doc.createAnimation('Staff_' + name);
    for (const [index, first] of clip(parts[0][0]).listChannels().entries()) {
      const times = [], values = [];
      for (const [part, start = 0, end] of parts) {
        const c = clip(part).listChannels()[index];
        if (c.getTargetNode() !== first.getTargetNode() || c.getTargetPath() !== first.getTargetPath()) throw Error('施法轨道顺序不一致');
        const sampler = c.getSampler(), t = sampler.getInput(), v = sampler.getOutput();
        const offset = (times.at(-1) ?? 0) - t.getScalar(start);
        for (let i = start + (times.length ? 1 : 0); i <= (end ?? t.getCount() - 1); i++) {
          times.push(t.getScalar(i) + offset);
          values.push(...v.getElement(i, []));
        }
      }
      const copy = first.getSampler();
      const sampler = doc.createAnimationSampler()
        .setInput(copy.getInput().clone().setArray(new Float32Array(times)))
        .setOutput(copy.getOutput().clone().setArray(new Float32Array(values)));
      anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setSampler(sampler)
        .setTargetNode(first.getTargetNode()).setTargetPath(first.getTargetPath()));
    }
  }
  join('Burst', [['Charge_Enter'], ['Charge_Loop'], ['Area_Release', 0, impact]]);
  join('Recover', [['Area_Release', impact]]);
  join('Shield', [['Charge_Enter'], ['Charge_Exit']]);
  for (const a of original) if (!['Staff_Idle', 'Staff_Run', 'Staff_Fireball_Release'].includes(a.getName())) a.dispose();
  doc.getRoot().listNodes().find(n => n.getName() === 'StaffSocket').setExtras({ scale: rig.scale });
}

for (const kind of ['Staff', 'TwoHandAxe']) {
  const dir = path.join(library, kind);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')));
  for (const type of ['Regular', 'Teen', 'Superhero']) for (const sex of ['Male', 'Female']) {
    const id = type + '_' + sex;
    const rig = manifest.rigs[id];
    const sourcePath = path.join(dir, id + '.glb');
    if (rig?.file !== id + '.glb' || !fs.existsSync(sourcePath))
      throw Error('素材库缺少 ' + kind + '/' + id + '，请在查看器中运行 npm run generate:' + (kind === 'Staff' ? 'staff' : 'axe'));
    const bytes = fs.readFileSync(sourcePath);
    const doc = await io.readBinary(bytes);
    if (kind === 'Staff') staffClips(doc, manifest, rig);
    else axeClips(doc, rig, manifest);
    for (const skin of doc.getRoot().listSkins()) skin.dispose();
    await doc.transform(resample(), prune({ keepLeaves: true }), dedup());
    // 已删片段的采样器仍可能持有访问器，纯动画包只保留实际引用的数据。
    const used = new Set(doc.getRoot().listAnimations().flatMap(a => a.listSamplers().flatMap(s => [s.getInput(), s.getOutput()])));
    for (const accessor of doc.getRoot().listAccessors()) if (!used.has(accessor)) accessor.dispose();
    const binary = await io.writeBinary(doc);
    const file = (kind === 'Staff' ? 'staff' : 'two-hand') + '/human_' + sex.toLowerCase() +
      (type === 'Superhero' ? '' : '_' + type.toLowerCase()) + '.glb';
    if (binary.byteLength > 384 * 1024) throw Error(file + ' 超出动画体积预算');
    output.set(file, binary);
    assets.push({ file, bytes: binary.byteLength, source: kind + '/' + id, retargeted: false,
      sourceSha256: hash(bytes), sha256: hash(binary), clips: doc.getRoot().listAnimations().map(a => a.getName()) });
    console.log(file, binary.byteLength);
  }
}
const index = JSON.stringify({ source: 'renrenmmo-3dview', generatedBy: 'tools/models/build-combat.mjs', assets }, null, 2) + '\n';
// 所有体型处理成功后再发布，旧版四体型库不能写出半套动作。
for (const [file, binary] of output) write(file, binary);
write('manifest.json', index);
// 公开仓库只收录版本清单。临时导出不更新项目内的清单。
if (!process.argv[3]) writer(new URL('../../packages/client/', import.meta.url))('combat-manifest.json', index);
