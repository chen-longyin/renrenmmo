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
  normal: { scale: 1.9, label: 1.25, height: .56 },
  rich: { scale: 2.4, label: 1.9, height: .56 },
  core: { scale: 4.35, label: 2.61, height: .55 },
  refined: { scale: 2.5, label: 1.65, height: .55 },
};

/** 富铁矿顶部的宝石保留自身材质，与可点击的矿簇一同隐藏。 */
export function veinGem(source: THREE.Object3D) {
  const gem = source.clone();
  gem.scale.setScalar(.75);
  gem.position.set(.1,.21,.08);
  return gem;
}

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

export type StrikePoint = { x: number; y: number; z: number };
type WorkSite = { x: number; z: number; at: {x:number;z:number}; rockHeight?: number };

/** 两岸沿用天然岩石做矿床，最近的站位离岩心仅一米。
 * 将背景岩盘与顶部矿晶一起后收，给镐尖留出迎向操作点的矿面。矿面和阻挡不随它移动。 */
export function veinBed(site: WorkSite & { mine?: string }) {
  const height = site.rockHeight ?? 1;
  if (site.mine !== 'normal' && site.mine !== 'rich') return { x: site.x, z: site.z, scale: 1, height };
  const dx = site.x - site.at.x, dz = site.z - site.at.z;
  const distance = Math.hypot(dx, dz);
  const inset = .32 / (distance || 1);
  return {
    x: site.x + dx * inset, z: site.z + dz * inset,
    scale: .71, height: Math.min(height, distance < 1.1 ? 1.45 : 2.3),
  };
}

/** 矿晶沿岩盘近侧伸出。根据操作点而非岩盘中心选择近地矿层，高矿盘也能开采。 */
export function seamPoint(site: WorkSite): StrikePoint {
  const dx=site.x-site.at.x, dz=site.z-site.at.z;
  const distance=Math.hypot(dx,dz) || 1;
  const reach=.875;
  return {x:site.at.x+dx/distance*reach, z:site.at.z+dz/distance*reach,
    y: .82 + Math.min(.014, .006*(site.rockHeight??1))};
}

/** 用实物矿石的最高顶点标定刃尖，材质不污染掉落和主矿晶。 */
export function exposedSeam(source: THREE.Object3D, site: WorkSite) {
  const point=seamPoint(site);
  const root=new THREE.Group(), crystal=source.clone();
  const layers: { material:THREE.MeshStandardMaterial; base:THREE.Color; glow:THREE.Color }[] = [];
  const scale = 1.28;
  crystal.scale.multiplyScalar(scale);
  crystal.rotation.y=Math.atan2(site.x-site.at.x,site.z-site.at.z);
  crystal.updateMatrixWorld(true);
  const top = new THREE.Vector3(0,-Infinity,0), vertex = new THREE.Vector3();
  crystal.traverse(obj=>{
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.material instanceof THREE.MeshStandardMaterial) {
      const material = obj.material = obj.material.clone();
      layers.push({material,base:material.color.clone(),glow:material.emissive.clone()});
    }
    const position = obj.geometry.getAttribute('position');
    for (let i=0;i<position.count;i++) {
      vertex.fromBufferAttribute(position,i).applyMatrix4(obj.matrixWorld);
      if (vertex.y>top.y) top.copy(vertex);
    }
  });
  if (Number.isFinite(top.y)) crystal.position.sub(top);
  root.position.set(point.x-site.x,point.y,point.z-site.z);
  root.add(crystal);
  const foot=crystal.clone();
  foot.position.y-=.4;
  root.add(foot);
  let lastBeat = -Infinity, strikes = 0, dim = false, pulse = 0;
  // 只有服务端确认采空才塌落。凿痕随击打加深，打断后一段时间内自行消退。
  function update(now:number, depleted:boolean) {
    const age = Math.max(0, now-lastBeat);
    const flash = Math.max(0,1-age/180);
    const mark = Math.min(4,strikes)*.072 * Math.max(0,Math.min(1,(1300-age)/380));
    if (!pulse && !flash && !mark && depleted === dim) return;
    pulse = flash + mark;
    dim = depleted;
    root.scale.y = depleted ? .56 : 1;
    root.position.y = point.y*root.scale.y;
    for (const {material,base,glow} of layers) {
      material.color.copy(base).multiplyScalar(depleted ? .27 : 1-mark);
      material.emissive.copy(glow).multiplyScalar(depleted ? 0 : 1-mark);
      if (!depleted && flash) material.emissive.lerp(flashTint,flash);
    }
  }
  const flashTint = new THREE.Color(0xffdc87);
  return {root,point,update,hit(now:number, beat:number) { lastBeat=now; strikes=beat; }};
}
