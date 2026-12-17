import * as THREE from 'three';

export const SKILL_TEXTURES = ['magic_02', 'circle_03', 'slash_02', 'light_01', 'flame_05', 'spark_04'] as const;
export type SkillTexture = typeof SKILL_TEXTURES[number];
export type EffectTextureLoader = Pick<THREE.TextureLoader, 'load'>;
const CAPACITY = 768;

/** 同一贴图的公告板与地面光环合成一次绘制，人数增加不会增加材质或绘制调用。 */
export class SkillParticles {
  private disposed = false;
  private readonly batches = new Map<SkillTexture, {
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    positions: THREE.BufferAttribute;
    colors: THREE.BufferAttribute;
    count: number;
    ready: boolean;
  }>();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly towardCamera = new THREE.Vector3();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly color = new THREE.Color();

  constructor(scene: THREE.Scene, loader: EffectTextureLoader = new THREE.TextureLoader()) {
    for (const name of SKILL_TEXTURES) {
      const geometry = new THREE.BufferGeometry();
      const positions = new THREE.BufferAttribute(new Float32Array(CAPACITY * 12), 3).setUsage(THREE.DynamicDrawUsage);
      const colors = new THREE.BufferAttribute(new Float32Array(CAPACITY * 16), 4).setUsage(THREE.DynamicDrawUsage);
      const uv = new Float32Array(CAPACITY * 8);
      const indices = new Uint16Array(CAPACITY * 6);
      for (let i = 0; i < CAPACITY; i++) {
        uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
        const v = i * 4;
        indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
      }
      geometry.setAttribute('position', positions);
      geometry.setAttribute('color', colors);
      geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      geometry.setDrawRange(0, 0);
      const material = new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false, depthTest: true,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `战技光效_${name}`;
      mesh.frustumCulled = false;
      mesh.visible = false;
      const batch = { mesh, positions, colors, count: 0, ready: false };
      this.batches.set(name, batch);
      scene.add(mesh);
      material.map = loader.load(`${import.meta.env.BASE_URL}effects/${name}.png`, texture => {
        if (this.disposed) { texture.dispose(); return; }
        texture.colorSpace = THREE.SRGBColorSpace;
        batch.ready = true;
      }, undefined, () => { batch.ready = false; });
    }
  }

  begin(camera: THREE.Camera, cameraOffset = .32): void {
    camera.updateWorldMatrix(true, false);
    this.right.setFromMatrixColumn(camera.matrixWorld, 0);
    this.up.setFromMatrixColumn(camera.matrixWorld, 1);
    this.towardCamera.setFromMatrixColumn(camera.matrixWorld, 2).normalize().multiplyScalar(cameraOffset);
    for (const batch of this.batches.values()) batch.count = 0;
  }

  /** 发射挂点已经位于模型表面，弹道不能再叠加身体光效的镜头偏移。 */
  clearCameraOffset(): void { this.towardCamera.setScalar(0); }

  quad(texture: SkillTexture, at: THREE.Vector3, width: number, height: number,
    color: number, opacity: number, angle = 0, ground = false, facing?: THREE.Vector3): void {
    const batch = this.batches.get(texture)!;
    if (!batch.ready || batch.count >= CAPACITY || opacity <= .001) return;
    if (ground) { this.a.set(1, 0, 0); this.b.set(0, 0, -1); }
    else if (facing) {
      this.a.set(facing.z, 0, -facing.x).normalize();
      this.b.set(0, 1, 0);
    } else { this.a.copy(this.right); this.b.copy(this.up); }
    const c = Math.cos(angle), s = Math.sin(angle);
    const ax = (this.a.x * c + this.b.x * s) * width / 2;
    const ay = (this.a.y * c + this.b.y * s) * width / 2;
    const az = (this.a.z * c + this.b.z * s) * width / 2;
    const bx = (this.b.x * c - this.a.x * s) * height / 2;
    const by = (this.b.y * c - this.a.y * s) * height / 2;
    const bz = (this.b.z * c - this.a.z * s) * height / 2;
    // 身体中心的柔光和火焰略靠向镜头，避免完全埋进衣甲；仍接受场景深度遮挡。
    const offset = ground || facing ? 0 : 1;
    const x = at.x + this.towardCamera.x * offset;
    const y = at.y + this.towardCamera.y * offset;
    const z = at.z + this.towardCamera.z * offset;
    const i = batch.count++ * 4;
    batch.positions.setXYZ(i, x - ax - bx, y - ay - by, z - az - bz);
    batch.positions.setXYZ(i + 1, x + ax - bx, y + ay - by, z + az - bz);
    batch.positions.setXYZ(i + 2, x + ax + bx, y + ay + by, z + az + bz);
    batch.positions.setXYZ(i + 3, x - ax + bx, y - ay + by, z - az + bz);
    this.color.setHex(color);
    for (let v = i; v < i + 4; v++) batch.colors.setXYZW(v, this.color.r, this.color.g, this.color.b, opacity);
  }

  end(): void {
    for (const { mesh, positions, colors, count } of this.batches.values()) {
      mesh.visible = count > 0;
      mesh.geometry.setDrawRange(0, count * 6);
      if (!count) continue;
      positions.clearUpdateRanges(); positions.addUpdateRange(0, count * 12); positions.needsUpdate = true;
      colors.clearUpdateRanges(); colors.addUpdateRange(0, count * 16); colors.needsUpdate = true;
    }
  }

  get stats(): { quads: number; drawCalls: number } {
    let quads = 0, drawCalls = 0;
    for (const batch of this.batches.values()) { quads += batch.count; if (batch.count) drawCalls++; }
    return { quads, drawCalls };
  }

  dispose(): void {
    this.disposed = true;
    for (const { mesh } of this.batches.values()) {
      mesh.removeFromParent(); mesh.material.map?.dispose(); mesh.material.dispose(); mesh.geometry.dispose();
    }
    this.batches.clear();
  }
}
