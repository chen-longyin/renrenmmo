import * as THREE from 'three';

/** 仅在独立加载的矿场模型上使用。掉落实例和行囊图标保留原配色。 */
export function silverOre(source: THREE.Object3D) {
  source.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return;
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      const iron = /pink/i.test(mat.name);
      mat.color.setHex(iron ? 0xb7d7eb : 0x4b5768);
      mat.roughness = iron ? .29 : .86;
      mat.metalness = iron ? .48 : .16;
      if (iron) mat.emissive.setHex(0x475877);
    }
  });
}

export const veinStyle = {
  core: { scale: 4.35, label: 2.61, height: .55 },
  refined: { scale: 2.5, label: 1.65, height: .55 },
};

export function assembleVein(source: THREE.Object3D, core: boolean) {
  const vein = new THREE.Group();
  const crystals = core ? [[0, 0, 0, 1.28, .22], [-.27, .01, .08, .76, 1.1], [.28, 0, -.03, .81, -1.6]]
    : [[0, 0, 0, 1, -.66], [.23, 0, .04, .62, .7]];
  for (const [x, y, z, size, yaw] of crystals) {
    const part = source.clone();
    part.scale.multiplyScalar(size);
    part.position.set(x, y, z);
    part.rotation.y = yaw;
    vein.add(part);
  }
  return vein;
}
