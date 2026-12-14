// 把 Quaternius 的素材处理成游戏里用的人物模型。
//
// 用法：
//   node build.mjs [素材库] [输出目录] [--complete] [--bodies-only]
//
// 按素材库的分类读取人物，贴图来源通过清单核对。
// --complete 使用 Source 人物和 Pro 动作库，检查六个体型和三十二个发型导出。
// --bodies-only 更新身体和配套步频表，不重建发型和共享造型目录。
// 身体和发型分别输出为 GLB，浏览器可以共用配件。

import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, prune, quantize, resample } from '@gltf-transform/functions';
import sharp from 'sharp';
import { materialOutput, openMaterialStore } from './material-store.mjs';
import { addShieldSocket } from './shield-socket.mjs';

const args = process.argv.slice(2);
const complete = args.includes('--complete');
const bodiesOnly = args.includes('--bodies-only');
const mageOnly = args.includes('--mage-only');
const [directory, localOut] = args.filter((arg) => arg !== '--complete' && arg !== '--bodies-only' && arg !== '--mage-only');
const { root: sourceDir, file: sourceFile } = openMaterialStore(directory);
const models = materialOutput(sourceDir, localOut ?? new URL('../../packages/client/public/models', import.meta.url));
const ANIMATIONS = path.join(sourceDir, '动作/UAL1.glb');
const characterTexture = name => sourceFile('Universal Base Characters[Source]/Base Characters/Textures/' + name);

/** 游戏里用到的动作。 */
const CLIPS = [
  'Idle_Loop', 'Idle_LookAround_Loop', 'Idle_Talking_Loop', 'Idle_Tired_Loop', 'Jog_Fwd_Loop',
  'Jog_Fwd_LeanL_Loop', 'Jog_Fwd_LeanR_Loop', 'Jog_Bwd_Loop', 'Jog_Left_Loop', 'Jog_Right_Loop',
  'Punch_Jab', 'Punch_Cross', 'Sword_Idle', 'Sword_Attack',
  'Hit_Chest', 'Hit_Head', 'Hit_Shoulder_L', 'Hit_Shoulder_R', 'Hit_Stomach',
  'Drink', 'Death01', 'Death02',
  'Roll', 'Fixing_Kneeling', 'Kick', 'Jump_Start', 'Jump_Loop', 'Jump_Land',
  'GroundSit_Enter', 'GroundSit_Idle_Loop', 'GroundSit_Exit', 'Interact',
  'Pistol_Idle_Loop', 'Pistol_Aim_Down', 'Pistol_Aim_Neutral', 'Pistol_Aim_Up', 'Pistol_Shoot', 'Pistol_Reload',
];
const REDUCED_CLIPS = new Map([
  ['Jog_Fwd_LeanL_Loop', 2], ['Jog_Fwd_LeanR_Loop', 2],
  ['Jog_Bwd_Loop', 2], ['Jog_Left_Loop', 2], ['Jog_Right_Loop', 2],
  ['Idle_LookAround_Loop', 2],
]);
/** 这些骨头保留位移，其余骨头只保留旋转，骨头的长短以人物自己的为准。 */
const TRANSLATED_BONES = new Set(['root', 'pelvis']);

const AVATAR_MODELS = ['male', 'female'];
const BODY_TYPES = ['superhero', 'regular', 'teen'];
const HAIR_FAMILIES = {
  balding: { label: '秃顶', model: 'male' },
  beard: { label: '络腮胡', model: 'male' },
  bob: { label: '波波头', model: 'female' },
  buns: { label: '双丸子头', model: 'female' },
  buzzed: { label: '寸头', model: 'male' },
  'buzzed-female': { label: '短寸', model: 'female' },
  dreads: { label: '脏辫', model: 'male' },
  long: { label: '披肩长发', model: 'female' },
  'long-dreads': { label: '长脏辫', model: 'female' },
  mohawk: { label: '莫西干', model: 'male' },
  moustache: { label: '小胡子', model: 'male' },
  'mutton-chops': { label: '络腮鬓角', model: 'male' },
  ponytail: { label: '马尾', model: 'male' },
  'ponytail-2': { label: '高马尾', model: 'female' },
  'simple-parted': { label: '侧分短发', model: 'male' },
  'slick-back': { label: '背头', model: 'male' },
};

const SKIN_TEXTURE_SIZE = 1024;
const HAIR_TEXTURE_SIZE = 512;
const EYE_TEXTURE_SIZE = 256;
const KEPT_ATTRIBUTES = new Set(['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']);
/** 衣服的默认颜色，游戏里会按角色再换。 */
const CLOTH_COLORS = {
  Shirt: [0.25, 0.35, 0.55, 1],
  Pants: [0.07, 0.08, 0.1, 1],
  Boots: [0.04, 0.03, 0.025, 1],
};
/** 握在手里的东西的中心，离手指根部的连线有多远（米）：朝手心一侧、朝指尖一侧。 */
const GRIP_TOWARD_PALM = 0.03;
const GRIP_TOWARD_FINGERTIPS = 0.015;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

function bodySpecs() {
  const specs = [];
  for (const modelSeries of AVATAR_MODELS) {
    for (const body of BODY_TYPES) {
      const name = (body + '_' + modelSeries).replace(/(^|_)[a-z]/g, part => part.toUpperCase());
      const file = path.join(sourceDir, '人物/体型', name + '_FullBody.glb');
      // 源包把这一张贴图命名为 Ligh。
      const skin = characterTexture(name === 'Superhero_Male' ? 'T_Superhero_Male_Ligh.png' : `T_${name}_Light_BaseColor.png`);
      const out = body === 'superhero' ? `human_${modelSeries}.glb` : `human_${modelSeries}_${body}.glb`;
      specs.push({ id: `${modelSeries}-${body}`, name, modelSeries, body, file, skin, out: `characters-v2/${out}` });
    }
  }
  return specs;
}

function hairSpecs() {
  const byId = new Map();
  const dir = path.join(sourceDir, '人物/发型');
  for (const relative of fs.readdirSync(dir, { recursive: true }).sort()) {
    const file = path.join(dir, relative);
    const name = path.basename(file, '.glb');
    if (!/^Hair_/i.test(name) || !relative.endsWith('.glb')) continue;
    const id = name.slice(5).replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[_ ]+/g, '-').toLowerCase();
    const teen = id.endsWith('-teen');
    const family = teen ? id.slice(0, -5) : id;
    const metadata = HAIR_FAMILIES[family];
    if (!metadata) throw new Error(`没有给发型 ${id} 配置名称和适用人物`);
    if (!byId.has(id)) byId.set(id, {
      id,
      family,
      file,
      label: metadata.label,
      model: metadata.model,
      bodies: teen ? ['teen'] : ['superhero', 'regular'],
      anchor: `${metadata.model}${teen ? '-teen' : ''}`,
    });
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

async function webp(file, size) {
  return sharp(file).resize(size, size, { fit: 'inside' }).webp({ quality: 82, effort: 6 }).toBuffer();
}

function nodesByName(doc) {
  return new Map(doc.getRoot().listNodes().map((node) => [node.getName(), node]));
}

function nodeByName(doc, name) {
  const node = nodesByName(doc).get(name);
  if (!node) throw new Error(`找不到节点 ${name}`);
  return node;
}

// ---------- 四元数 [x, y, z, w] ----------

function multiply([ax, ay, az, aw], [bx, by, bz, bw]) {
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function conjugate([x, y, z, w]) {
  return [-x, -y, -z, w];
}

function rotate(q, [x, y, z]) {
  const [rx, ry, rz] = multiply(multiply(q, [x, y, z, 0]), conjugate(q));
  return [rx, ry, rz];
}

function angleBetween(a, b) {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI;
}

/** 三个互相垂直的单位向量（旋转后的 X、Y、Z 轴）对应的四元数。 */
function fromAxes(x, y, z) {
  const trace = x[0] + y[1] + z[2];
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    return [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  }
  if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    return [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  }
  if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    return [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  }
  const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
  return [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
}

// ---------- 向量 [x, y, z] ----------

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const subtract = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a) => scale(a, 1 / Math.hypot(...a));

// ---------- 身体 ----------

/**
 * 躯干、上臂、前臂和手掌必须能独立隐藏；无袖胸甲不能顺带切掉手臂。
 * 只分配原有三角面，不改变顶点、UV 或蒙皮。旧材质名继续供装备遮盖和 NPC 配色使用。
 */
function makeClassifier(doc) {
  const at = (name) => nodeByName(doc, name).getWorldTranslation();
  const ankle = at('foot_l')[1];
  const knee = at('calf_l')[1];
  const waist = at('pelvis')[1] + 0.07;
  const neck = at('neck_01');
  const wrist = Math.abs(at('hand_l')[0]);
  const bootTop = ankle + 0.4 * (knee - ankle);
  return ([x, y, z], upper, lower) => {
    if (y < bootTop) return 'Boots';
    if (y < waist) return 'Pants';
    // T 形站姿，手臂沿 x 轴伸开：袖子到手腕为止。
    if (Math.abs(x) > wrist - 0.02) return 'Hands';
    if (y > neck[1] + 0.05) return 'Skin';
    if (y > neck[1] - 0.03 && Math.hypot(x, z - neck[2]) < 0.085) return 'Skin';
    // 用当前体型的蒙皮权重找肩线和肘部，避免按固定宽度裁掉健壮或少年体型的腋下。
    if (upper + lower >= 0.5) return lower > upper ? 'LowerSleeves' : 'UpperSleeves';
    return 'Shirt';
  };
}

function splitBody(doc, mesh, materials) {
  const classify = makeClassifier(doc);
  const buffer = doc.getRoot().listBuffers()[0];
  const [source] = mesh.listPrimitives();
  const position = source.getAttribute('POSITION');
  const indices = source.getIndices().getArray();
  // 先沿用旧版四个材质区完成压缩，避免增加分区改变共享蒙皮属性的量化结果。
  const groups = { Skin: [], Shirt: [], Pants: [], Boots: [] };
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const c = [0, 0, 0];
  for (let i = 0; i < indices.length; i += 3) {
    position.getElement(indices[i], a);
    position.getElement(indices[i + 1], b);
    position.getElement(indices[i + 2], c);
    const center = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const region = classify(center, 0, 0);
    groups[region === 'Hands' ? 'Skin' : region].push(indices[i], indices[i + 1], indices[i + 2]);
  }
  for (const [name, list] of Object.entries(groups)) {
    if (list.length === 0) throw new Error(`${name} 没有分到任何三角形`);
    const part = source.clone();
    part.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(list)).setBuffer(buffer));
    part.setMaterial(materials[name]);
    mesh.addPrimitive(part);
  }
  mesh.removePrimitive(source);
  source.dispose();
}

/** 量化完成后只重分索引，骨骼、权重和边界两侧的顶点仍与旧版逐字节一致。 */
function splitSleeves(doc, mesh) {
  const classify = makeClassifier(doc);
  const buffer = doc.getRoot().listBuffers()[0];
  const skin = mesh.listParents().find(parent => parent.propertyType === PropertyType.NODE && parent.getSkin())?.getSkin();
  if (!skin) throw new Error('身体缺少用于分区的骨架');
  const names = skin.listJoints().map(bone => bone.getName());
  const counts = {};
  for (const source of mesh.listPrimitives()) {
    const originalName = source.getMaterial().getName();
    const indices = source.getIndices().getArray();
    if (originalName !== 'Skin' && originalName !== 'Shirt') {
      counts[originalName] = indices.length / 3;
      continue;
    }
    const groups = originalName === 'Skin' ? { Skin: [], Hands: [] } : { Shirt: [], UpperSleeves: [], LowerSleeves: [] };
    const position = source.getAttribute('POSITION');
    const joints = source.getAttribute('JOINTS_0'), weights = source.getAttribute('WEIGHTS_0');
    if (!joints || !weights) throw new Error('身体缺少用于分区的蒙皮数据');
    for (let i = 0; i < indices.length; i += 3) {
      const center = [0, 0, 0];
      let upper = 0, lower = 0;
      for (let vertex = 0; vertex < 3; vertex++) {
        const p = [], js = [], ws = [];
        position.getElement(indices[i + vertex], p);
        joints.getElement(indices[i + vertex], js); weights.getElement(indices[i + vertex], ws);
        for (let axis = 0; axis < 3; axis++) center[axis] += p[axis] / 3;
        for (let channel = 0; channel < 4; channel++) {
          if (/^upperarm/.test(names[js[channel]])) upper += ws[channel] / 3;
          if (/^lowerarm/.test(names[js[channel]])) lower += ws[channel] / 3;
        }
      }
      const region = classify(center, upper, lower);
      if (!groups[region]) throw new Error(`量化前后身体分区边界不一致：${originalName}/${region}`);
      groups[region].push(indices[i], indices[i + 1], indices[i + 2]);
    }
    for (const [name, list] of Object.entries(groups)) {
      if (!list.length) throw new Error(`${name} 没有分到任何三角形`);
      const part = source.clone();
      part.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(list)).setBuffer(buffer));
      if (name !== originalName) part.setMaterial(source.getMaterial().clone().setName(name));
      mesh.addPrimitive(part);
      counts[name] = list.length / 3;
    }
    const oldIndices = source.getIndices();
    mesh.removePrimitive(source); source.dispose();
    if (oldIndices.listParents().every(parent => parent.propertyType === PropertyType.ROOT)) oldIndices.dispose();
  }
  mesh.setExtras({ bodyLayers: 2, sourceTriangles: Object.values(counts).reduce((sum, count) => sum + count, 0), trianglesByLayer: counts });
}

function headMeasurements(doc) {
  const head = nodeByName(doc, 'Head');
  const position = head.getWorldTranslation();
  const skin = doc.getRoot().listMeshes().find((mesh) => /^MI_(Superhero|Regular|Teen)/i.test(mesh.listPrimitives()[0]?.getMaterial()?.getName()));
  if (!skin) throw new Error('没有找到身体的模型');
  const top = skin.listPrimitives()[0].getAttribute('POSITION').getMax([])[1];
  return { position, height: top - position[1], bodyHeight: top };
}

/** 发型以原素材的站立坐标导出，挂点把四种参考头型的坐标换成当前角色骨头的局部坐标。 */
function addHairSockets(doc, referenceHeads, target) {
  const head = nodeByName(doc, 'Head');
  if (head.getWorldScale().some((s) => Math.abs(s - 1) > 1e-4)) throw new Error('头部骨头带缩放，没法直接挂头发');
  const inverse = conjugate(head.getWorldRotation());
  for (const [anchor, source] of Object.entries(referenceHeads)) {
    const ratio = target.height / source.height;
    head.addChild(doc.createNode(`Hair_${anchor}`)
      .setRotation(inverse)
      .setScale([ratio, ratio, ratio])
      .setTranslation(rotate(inverse, scale(source.position, -ratio))));
  }
}

async function buildHair(spec) {
  const doc = await io.read(spec.file);
  // 库内发型为头骨绑定版，顶点已处于静止姿势。只取静态网格，避免重复骨架截获人物动作。
  const root = doc.getRoot(), scene = root.getDefaultScene() ?? root.listScenes()[0];
  const nodes = root.listNodes().filter(node => node.getMesh());
  if (nodes.length !== 1) throw new Error(`${spec.id} 应该只有一个发型网格`);
  const [hair] = nodes;
  const variant = hair.getMesh().listPrimitives()[0].getMaterial().getName().match(/^MI_Hair_(\d+)$/)?.[1];
  if (!variant) throw new Error(`未识别发型材质：${spec.id}`);
  const texturePath = characterTexture(`T_Hair_${variant}_BaseColor.png`);
  scene.addChild(hair.setSkin(null));
  for (const skin of root.listSkins()) skin.dispose();
  for (const node of root.listNodes()) if (node !== hair) node.dispose();
  const map = doc.createTexture('Hair').setImage(await webp(texturePath, HAIR_TEXTURE_SIZE)).setMimeType('image/webp');
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const material = doc.createMaterial('Hair').setRoughnessFactor(0.85).setBaseColorTexture(map);
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      primitive.setMaterial(material).setAttribute('JOINTS_0', null).setAttribute('WEIGHTS_0', null);
      for (const semantic of primitive.listSemantics()) {
        if (!KEPT_ATTRIBUTES.has(semantic)) primitive.setAttribute(semantic, null);
      }
    }
  }
  await doc.transform(prune(), quantize({ pattern: /^(NORMAL|TEXCOORD_\d+)$/ }));
  models.write(`hair/${spec.id}.glb`, await io.writeBinary(doc));
}

/**
 * 在右手的骨头下面加一个空节点 Weapon_R，表示“握在手里的东西”的位置和朝向。
 * 游戏里把武器模型放到这个节点下面，武器就跟着手动。约定：
 *   原点 是握住的那一段的中心；
 *   Y 轴 从小指一侧指向食指一侧，剑身沿这个方向伸出去；
 *   X 轴 指向指尖的方向，剑刃在 X–Y 平面里。
 * 位置和朝向都是用站立姿势下手和手指根部的骨头算出来的，男女模型的手大小不同，各算各的。
 */
function addWeaponSocket(doc) {
  const hand = nodeByName(doc, 'hand_r');
  if (hand.getWorldScale().some((s) => Math.abs(s - 1) > 1e-4)) throw new Error('右手的骨头带缩放，没法直接挂武器');
  const at = (name) => nodeByName(doc, name).getWorldTranslation();
  const index = at('index_01_r');
  const pinky = at('pinky_01_r');
  const y = normalize(subtract(index, pinky));
  const toFingers = normalize(subtract(at('middle_01_r'), at('hand_r')));
  const x = normalize(subtract(toFingers, scale(y, dot(toFingers, y))));
  // 右手：X × Y 指向手背，手心在反方向。
  const z = cross(x, y);
  const center = add(
    add(scale(add(index, pinky), 0.5), scale(z, -GRIP_TOWARD_PALM)),
    scale(x, GRIP_TOWARD_FINGERTIPS),
  );
  const inverse = conjugate(hand.getWorldRotation());
  const socket = doc
    .createNode('Weapon_R')
    .setRotation(multiply(inverse, fromAxes(x, y, z)))
    .setTranslation(rotate(inverse, subtract(center, hand.getWorldTranslation())));
  hand.addChild(socket);
  // 手枪的枪口沿 +Z，握把向上沿 +Y；保留近战武器原有的坐标约定。
  hand.addChild(doc.createNode('Pistol_R')
    .setRotation(multiply(inverse, fromAxes(scale(z, -1), y, x)))
    .setTranslation(rotate(inverse, subtract(center, hand.getWorldTranslation()))));
}

// ---------- 动作 ----------

/**
 * 把动作库里的动作搬到人物的骨架上。
 *
 * 两副骨架的骨头名字一样，但关节的位置不同，所以每根骨头站立时的朝向也不同，
 * 直接照搬旋转会让脖子、肩膀歪掉。这里保持“相对站立姿势转了多少”不变：
 *   人物的旋转 = A · 动作库的旋转 · B
 * A 和 B 是由两边站立姿势算出来的常量。
 */
function copyAnimations(doc, source, clips = CLIPS, sideSteps) {
  const buffer = doc.getRoot().listBuffers()[0];
  const targets = nodesByName(doc);
  const globalRest = (node) => (node ? node.getWorldRotation() : [0, 0, 0, 1]);
  const missing = new Set(clips);
  let largestCorrection = 0;

  for (const sourceAnimation of source.getRoot().listAnimations()) {
    if (!missing.delete(sourceAnimation.getName())) continue;
    const animation = doc.createAnimation(sourceAnimation.getName());
    for (const channel of sourceAnimation.listChannels()) {
      const sourceNode = channel.getTargetNode();
      const targetPath = channel.getTargetPath();
      const name = sourceNode.getName();
      const keep = targetPath === 'rotation' || (targetPath === 'translation' && TRANSLATED_BONES.has(name));
      if (!keep) continue;
      const node = targets.get(name);
      if (!node) throw new Error(`人物的骨架里没有 ${name}`);
      const sourceSampler = channel.getSampler();
      if (sourceSampler.getInterpolation() === 'CUBICSPLINE') throw new Error('不支持三次样条插值的动作');

      const output = sourceSampler.getOutput();
      const leg = targetPath === 'rotation' ? sideSteps?.[sourceAnimation.getName()]?.[name] : undefined;
      // 跑动转向、侧移和待机张望由平滑插值衔接，隔帧取样可守住六种身体的下载预算。
      const sourceCount = output.getCount();
      const sampleIndices = [];
      const stride = leg ? 1 : REDUCED_CLIPS.get(sourceAnimation.getName()) ?? 1;
      for (let i = 0; i < sourceCount; i += stride) sampleIndices.push(i);
      if (sampleIndices.at(-1) !== sourceCount - 1) sampleIndices.push(sourceCount - 1);
      const count = sampleIndices.length;
      let values;
      if (leg) {
        // 素材库已按身体骨长解算支撑脚，保留完整采样，不能再做一次骨架重定向。
        if (leg.length !== count * 4 || count !== gaits.frames + 1) throw Error(`横移轨道帧数不一致：${name}`);
        values = new Float32Array(leg.length);
        for (let i = 0; i < leg.length; i += 4) {
          const q = leg.slice(i, i + 4);
          const length = Math.hypot(...q);
          if (Math.abs(length - 32767) > 2) throw Error(`横移轨道旋转无效：${name}`);
          values.set(q.map(v => v / length), i);
        }
      } else if (targetPath === 'rotation') {
        const a = multiply(conjugate(globalRest(node.getParentNode())), globalRest(sourceNode.getParentNode()));
        const b = multiply(conjugate(globalRest(sourceNode)), globalRest(node));
        largestCorrection = Math.max(largestCorrection, angleBetween(b, [0, 0, 0, 1]));
        values = new Float32Array(count * 4);
        const q = [0, 0, 0, 1];
        for (let i = 0; i < count; i++) values.set(multiply(multiply(a, output.getElement(sampleIndices[i], q)), b), i * 4);
      } else {
        // 位移按两边骨头的长度比例缩放，腿长的人物胯部相应高一些。
        const from = Math.hypot(...sourceNode.getTranslation());
        const ratio = from > 1e-6 ? Math.hypot(...node.getTranslation()) / from : 1;
        const parentDifference = angleBetween(globalRest(node.getParentNode()), globalRest(sourceNode.getParentNode()));
        if (parentDifference > 0.1) throw new Error(`${name} 的父骨头朝向不同，位移不能直接照搬`);
        values = new Float32Array(count * 3);
        const p = [0, 0, 0];
        for (let i = 0; i < count; i++) {
          output.getElement(sampleIndices[i], p);
          values.set([p[0] * ratio, p[1] * ratio, p[2] * ratio], i * 3);
        }
      }

      const sampler = doc
        .createAnimationSampler()
        .setInterpolation(sourceSampler.getInterpolation())
        .setInput(
          doc.createAccessor().setType('SCALAR').setArray(Float32Array.from(sampleIndices.map(i => sourceSampler.getInput().getArray()[i]))).setBuffer(buffer),
        )
        .setOutput(
          doc
            .createAccessor()
            .setType(targetPath === 'rotation' ? 'VEC4' : 'VEC3')
            .setArray(values)
            .setBuffer(buffer),
        );
      animation
        .addSampler(sampler)
        .addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(targetPath).setSampler(sampler));
    }
  }
  if (missing.size > 0) throw new Error(`动作库里没有这些动作：${[...missing].join('、')}`);
  return largestCorrection;
}

// ---------- 组装 ----------

async function buildCharacter(spec, animationSource, referenceHeads) {
  const doc = await io.read(spec.file);
  const head = headMeasurements(doc);
  const root = doc.getRoot();
  doc.createExtension(EXTTextureWebP).setRequired(true);

  const texture = async (name, file, size) =>
    doc.createTexture(name).setImage(await webp(file, size)).setMimeType('image/webp');
  const material = (name, map) => {
    const m = doc.createMaterial(name).setRoughnessFactor(0.85).setMetallicFactor(0);
    if (map) m.setBaseColorTexture(map);
    if (CLOTH_COLORS[name]) m.setBaseColorFactor(CLOTH_COLORS[name]);
    return m;
  };
  const skinTexture = await texture('Skin', spec.skin, SKIN_TEXTURE_SIZE);
  const materials = {
    Skin: material('Skin', skinTexture),
    Shirt: material('Shirt'),
    Pants: material('Pants'),
    Boots: material('Boots'),
    Hair: material('Hair', await texture('Hair', characterTexture('T_Hair_1_BaseColor.png'), HAIR_TEXTURE_SIZE)),
    Eyes: material('Eyes', await texture('Eyes', characterTexture('T_Eye_Brown.png'), EYE_TEXTURE_SIZE)),
  };

  let foundBody = false;
  for (const mesh of root.listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      for (const semantic of primitive.listSemantics()) {
        if (!KEPT_ATTRIBUTES.has(semantic)) primitive.setAttribute(semantic, null);
      }
    }
    const [primitive] = mesh.listPrimitives();
    const original = primitive.getMaterial().getName();
    let name;
    if (/^MI_(Superhero|Regular|Teen)/i.test(original)) {
      name = 'Body';
      splitBody(doc, mesh, materials);
      foundBody = true;
    } else if (original.startsWith('MI_Hair')) {
      name = 'Eyebrows';
      primitive.setMaterial(materials.Hair);
    } else if (original === 'MI_Eyes') {
      name = 'Eyes';
      primitive.setMaterial(materials.Eyes);
    } else {
      throw new Error(`没见过的材质 ${original}`);
    }
    mesh.setName(name);
    for (const parent of mesh.listParents()) if (parent.propertyType === PropertyType.NODE) parent.setName(name);
  }
  if (!foundBody) throw new Error('没有找到身体的模型');

  addHairSockets(doc, referenceHeads, head);
  addWeaponSocket(doc);
  const largestCorrection = copyAnimations(doc, animationSource, CLIPS, gaits.rigs[spec.name]);
  addShieldSocket(doc);

  await doc.transform(
    resample(),
    // 空挂点不能清掉；纯色身体分区的 UV 也要保留，玩家会在运行时复用原皮肤贴图。
    prune({ keepLeaves: true, keepAttributes: true }),
    // 材质不合并：上衣、裤子、鞋要各自换色。
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }),
    // 位置保持原样，其余属性压成整数，文件更小。
    quantize({ pattern: /^(NORMAL|TEXCOORD_\d+|WEIGHTS_\d+)$/ }),
  );
  splitSleeves(doc, root.listMeshes().find(mesh => mesh.getName() === 'Body'));

  const bytes = await io.writeBinary(doc);
  if (bytes.byteLength > 1.6 * 1024 * 1024) throw new Error(`${spec.out} ${(bytes.byteLength / 1024).toFixed(0)} KB，超过 1.6 MiB 人物模型预算`);
  models.write(spec.out, bytes);
  console.log(`${spec.out}  ${(bytes.byteLength / 1024).toFixed(0)} KB，动作按站立姿势最多修正了 ${largestCorrection.toFixed(1)}°`);
}

const bodies = bodySpecs();
const hairs = hairSpecs();
if (complete && (bodies.length !== 6 || hairs.length !== 32)) {
  throw new Error(`完整素材应含 6 个体型和 32 款发型，当前找到 ${bodies.length} 个体型和 ${hairs.length} 款发型`);
}
if (mageOnly) {
  const source = await io.read(ANIMATIONS);
  const clips = source.getRoot().listAnimations().map(a => a.getName()).filter(name => name.startsWith('Spell_'));
  if (clips.length !== 8) throw new Error('施法动作库必须包含八种 Spell 动作');
  const assets = [];
  for (const spec of bodies) {
    const doc = await io.read(spec.file);
    for (const animation of doc.getRoot().listAnimations()) animation.dispose();
    copyAnimations(doc, source, clips);
    for (const node of doc.getRoot().listNodes()) { node.setMesh(null); node.setSkin(null); }
    await doc.transform(resample(), prune({ keepLeaves: true }), dedup());
    const bytes = await io.writeBinary(doc), output = `mage/${path.basename(spec.out)}`;
    if (bytes.byteLength > 512 * 1024) throw new Error(`${output} 超过 512 KiB`);
    models.write(output, bytes);
    assets.push({ body: spec.id, output, bytes: bytes.byteLength, clips });
    console.log(`${output} ${(bytes.byteLength / 1024).toFixed(1)} KiB`);
  }
  const { createHash } = await import('node:crypto');
  const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  models.write('mage/manifest.json', JSON.stringify({
    generatedBy: 'tools/models/build.mjs --complete --mage-only', source: path.relative(sourceDir, ANIMATIONS),
    sourceSha256: sha(ANIMATIONS), license: 'CC0-1.0', assets,
  }, null, 2) + '\n');
  process.exit(0);
}
const measurements = {};
for (const spec of bodies) measurements[spec.id] = headMeasurements(await io.read(spec.file));
const referenceHeads = {};
for (const modelSeries of AVATAR_MODELS) {
  const adult = `${modelSeries}-superhero`;
  const teen = `${modelSeries}-teen`;
  if (!measurements[adult] || !measurements[teen]) throw new Error(`找不到 ${modelSeries} 的完整参考模型`);
  referenceHeads[modelSeries] = measurements[adult];
  referenceHeads[`${modelSeries}-teen`] = measurements[teen];
  const base = measurements[adult].bodyHeight;
  for (const spec of bodies.filter((body) => body.modelSeries === modelSeries)) {
    spec.scale = measurements[spec.id].bodyHeight / base;
  }
}
const animationSource = await io.read(ANIMATIONS);
const viewer = path.dirname(sourceDir);
const gaits = JSON.parse(fs.readFileSync(path.join(viewer, 'generated/side-steps.json'), 'utf8'));
const rateData = fs.readFileSync(path.join(viewer, 'src/lib/runGaits.json'));
if (gaits.fps !== 30 || gaits.frames !== 28 || JSON.stringify(gaits.rates) !== JSON.stringify(JSON.parse(rateData)))
  throw Error('横移数据与步频不一致，请在素材库运行 npm run generate:gaits');
for (const spec of bodies) for (const clip of ['Jog_Left_Loop', 'Jog_Right_Loop']) {
  const tracks = gaits.rigs[spec.name]?.[clip];
  for (const limb of ['thigh', 'calf', 'foot']) for (const side of ['l', 'r']) {
    if (!tracks?.[limb + '_' + side]) throw Error(`${spec.name} 缺少横移轨道 ${clip} ${limb}_${side}`);
  }
}
for (const spec of bodies) await buildCharacter(spec, animationSource, referenceHeads);
const client = localOut ? models : materialOutput(sourceDir, new URL('../../packages/client/src', import.meta.url));
client.write('runGaits.json', rateData);
client.write('stridePose.ts', fs.readFileSync(path.join(viewer, 'src/lib/stridePose.ts')));
if (!bodiesOnly) {
  for (const spec of hairs) await buildHair(spec);
  const catalog = localOut ? models : materialOutput(sourceDir, new URL('../../packages/shared/src', import.meta.url));
  const emit = (value) => JSON.stringify(value, null, 2);
  catalog.write('avatarCatalog.ts', `// 由 tools/models/build.mjs 按实际导出的素材生成。
export const AVATAR_BODIES = ${emit(bodies.map(({ id }) => id))} as const;

export const AVATAR_HAIRSTYLES = ${emit(Object.fromEntries(hairs.map(({ id, label }) => [id, label])))} as const;

export const AVATAR_HAIR_ANCHORS = ${emit(Object.fromEntries(hairs.map(({ id, anchor }) => [id, anchor])))} as const;

export const AVATAR_HAIR_COMPATIBILITY = ${emit(Object.fromEntries(hairs.map(({ id, model, bodies }) => [id, { model, bodies }] )))} as const;

export const AVATAR_HAIR_FAMILIES = ${emit(Object.fromEntries(hairs.map(({ id, family }) => [id, family])))} as const;

export const AVATAR_BODY_SCALES = ${emit(Object.fromEntries(bodies.map(({ id, scale }) => [id, Number(scale.toFixed(5))])))} as const;
`);
}
console.log(`已输出 ${bodies.length} 个分区体型${bodiesOnly ? '，沿用既有发型与造型目录' : `和 ${hairs.length} 款发型`}`);
