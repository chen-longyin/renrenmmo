// node tools/models/build-combat.mjs [素材库] [输出目录]
// 只读取查看器已有的动作和骨架约束，输出游戏实际播放的纯动画包。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { NodeIO } from '@gltf-transform/core';
import { dedup, prune, resample } from '@gltf-transform/functions';
import { materialOutput, materialRoot } from './material-store.mjs';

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
const source = name => import(pathToFileURL(path.join(viewer, 'scripts', name)).href);
const io = new NodeIO();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const assets = [];

// 查看器暂未发布健壮体型，按同一组关键帧对它自己的骨长和掌心重求姿势。
async function superhero(kind, id, manifest) {
  const { bake, encode, sampleCurve } = await source('animation.mjs');
  const family = kind === 'Staff' ? 'staff' : 'axe';
  const factory = await source(family + '/rig.mjs');
  const { motions, samplePose } = await source(family + '/poses.mjs');
  const bytes = fs.readFileSync(path.join(root, '人物/体型', id + '_FullBody.glb'));
  const skeleton = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
  const rig = (factory.createStaffRig ?? factory.createRig)(skeleton);
  // 沿用查看器施法时躯干先行、手指稍后收势的节奏。
  function staffPose(motion, frame) {
    const edge = Math.min(1, frame / 2, (motion.keys.at(-1)[0] - frame) / 2);
    const lead = sampleCurve(motion, frame + 0.68 * edge);
    const lag = sampleCurve(motion, frame - 0.45 * edge);
    return sampleCurve(motion, frame).map((v, i) => i >= 12 && i < 19
      ? 0.36 * v + 0.64 * lead[i] : 0.8 * v + 0.2 * lag[i]);
  }
  const doc = bake(rig, kind, motions, manifest, samplePose ?? staffPose);
  return { bytes: await encode(doc, id + '.glb'), rig };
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
    if (!clip.loop) impacts[clip.name] = clip.impactFrames[0] / manifest.fps;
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
  socket.setExtras({ scale: rig.scale, spacing: rig.spacing, palms: rig.palms, impacts });
}

// 在优化采样前按源事件帧拼接。读条和收势分开，取消读条时绝不自动播放爆发。
function staffClips(doc, manifest, rig) {
  const original = doc.getRoot().listAnimations();
  const bolt = manifest.clips.find(c => c.name === 'Staff_Fireball_Release');
  if (bolt.events.find(e => e.name === 'fireballRelease').frame / bolt.frames !== 6 / 21)
    throw Error('法杖释放帧已变化，请同步 weaponMotions.ts 的施法节奏');
  const clip = name => original.find(a => a.getName() === 'Staff_' + name);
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
  for (const a of original) if (a !== clip('Idle') && a !== clip('Fireball_Release')) a.dispose();
  doc.getRoot().listNodes().find(n => n.getName() === 'StaffSocket').setExtras({ scale: rig.scale });
}

for (const kind of ['Staff', 'TwoHandAxe']) {
  const dir = path.join(library, kind);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')));
  for (const type of ['Regular', 'Teen', 'Superhero']) for (const sex of ['Male', 'Female']) {
    const id = type + '_' + sex;
    const entry = manifest.rigs[id];
    const { bytes, rig } = entry ? { bytes: fs.readFileSync(path.join(dir, entry.file)), rig: entry }
      : await superhero(kind, id, manifest);
    const doc = await io.readBinary(bytes);
    if (kind === 'Staff') staffClips(doc, manifest, rig);
    else {
      for (const a of doc.getRoot().listAnimations()) {
        if (!['Idle', 'Chop', 'Swing', 'Heavy'].includes(a.getName().slice('Axe_2H_'.length))) a.dispose();
      }
      reparentSocket(doc, rig, manifest);
    }
    for (const skin of doc.getRoot().listSkins()) skin.dispose();
    await doc.transform(resample(), prune({ keepLeaves: true }), dedup());
    // 已删片段的采样器仍可能持有访问器，纯动画包只保留实际引用的数据。
    const used = new Set(doc.getRoot().listAnimations().flatMap(a => a.listSamplers().flatMap(s => [s.getInput(), s.getOutput()])));
    for (const accessor of doc.getRoot().listAccessors()) if (!used.has(accessor)) accessor.dispose();
    const binary = await io.writeBinary(doc);
    const file = (kind === 'Staff' ? 'staff' : 'two-hand') + '/human_' + sex.toLowerCase() +
      (type === 'Superhero' ? '' : '_' + type.toLowerCase()) + '.glb';
    if (binary.byteLength > 384 * 1024) throw Error(file + ' 超出动画体积预算');
    write(file, binary);
    assets.push({ file, bytes: binary.byteLength, source: kind + '/' + id, retargeted: !entry,
      sourceSha256: hash(bytes), sha256: hash(binary), clips: doc.getRoot().listAnimations().map(a => a.getName()) });
    console.log(file, binary.byteLength);
  }
}
const index = JSON.stringify({ source: 'renrenmmo-3dview', generatedBy: 'tools/models/build-combat.mjs', assets }, null, 2) + '\n';
write('manifest.json', index);
// 公开仓库只收录版本清单。临时导出不更新项目内的清单。
if (!process.argv[3]) writer(new URL('../../packages/client/', import.meta.url))('combat-manifest.json', index);
