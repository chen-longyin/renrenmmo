// 本文件由图鉴维护，游戏通过 build-professions.mjs 同步。
// 对分件穿戴处保留一圈相邻原面。头颈不参与扩展，完整套装仍只留原头颈。
import { BufferGeometry, type Object3D, type SkinnedMesh } from 'three';

// 裤脚高度各不相同。只穿裤子时保留到膝盖的原小腿，避免沿靴筒分区截断裸腿。
type Calf = { position: { getY(index: number): number }; knee: number };
export function seamIndices(exposed: Iterable<number>, covered: number[], calf?: Calf) {
  const edge = new Set(exposed);
  const result: number[] = [];
  for (let i = 0; i < covered.length; i += 3) {
    const a = covered[i], b = covered[i+1], c = covered[i+2];
    if (edge.has(a) || edge.has(b) || edge.has(c) || (calf &&
      (calf.position.getY(a) + calf.position.getY(b) + calf.position.getY(c)) / 3 <= calf.knee)) result.push(a,b,c);
  }
  return result;
}

// 游戏人物分区共用位置、权重和 UV，只替换实例皮肤层的索引，不改动缓存中的几何体。
export function skinSeams(root: Object3D) {
  const layers = new Map<string,SkinnedMesh>();
  root.traverse(node => {
    const mesh = node as SkinnedMesh;
    if (mesh.isSkinnedMesh && !Array.isArray(mesh.material) && mesh.geometry.index) layers.set(mesh.material.name,mesh);
  });
  const skin = layers.get('Skin');
  if (!skin) return;
  const original = skin.geometry;
  const joint = skin.skeleton?.bones.findIndex(bone => bone.name === 'calf_l');
  const inverse = skin.skeleton?.boneInverses[joint];
  const calf = inverse && { position:original.attributes.position,
    knee:skin.bindMatrix.clone().invert().multiply(inverse.clone().invert()).elements[13] };
  let geometry: BufferGeometry | undefined;
  let previous = '';
  function reset() {
    if (!geometry || !skin) return;
    skin.geometry = original;
    // WebGL 只释放本实例的索引缓冲。
    geometry.attributes = {};
    geometry.dispose();
    geometry = undefined;
  }
  function update(hidden: ReadonlySet<string>) {
    const key = [...hidden].sort().join('/');
    if (key === previous || !skin) return;
    previous = key;
    reset();
    if (!hidden.size) return;
    const exposed: number[] = [], covered: number[] = [];
    for (const [name,mesh] of layers) {
      if (mesh === skin || mesh.geometry.attributes.position !== original.attributes.position) continue;
      const indices = hidden.has(name) ? covered : exposed;
      for (const index of mesh.geometry.index!.array) indices.push(index);
    }
    if (!exposed.length) return;
    const seam = seamIndices(exposed, covered, hidden.has('Pants') && !hidden.has('Boots') ? calf : undefined);
    if (!seam.length) return;
    geometry = new BufferGeometry();
    geometry.attributes = { ...original.attributes };
    geometry.setIndex([...original.index!.array, ...seam]);
    skin.geometry = geometry;
  }
  return { update, dispose:reset };
}
