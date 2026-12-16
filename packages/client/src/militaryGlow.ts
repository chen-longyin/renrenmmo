import * as THREE from 'three';

interface GlowChoice {
  set: string;
  pieces: number;
  tier: number;
  glow: { color: number; intensity: number; layers: number; particles: number; rings: number };
}

function glowTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(.35, 'rgba(255,255,255,.65)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

// 同一页面的所有角色复用贴图、材质和环形几何；随页面生命周期保留。
let sharedTexture: THREE.Texture | null | undefined;
const spriteMaterials = new Map<string, THREE.SpriteMaterial>();
const ringMaterials = new Map<string, THREE.MeshBasicMaterial>();
const ringGeometries: THREE.RingGeometry[] = [];

function spriteMaterial(set: string, color: number): THREE.SpriteMaterial {
  let material = spriteMaterials.get(set);
  if (!material) {
    sharedTexture ??= glowTexture();
    material = new THREE.SpriteMaterial({
      ...(sharedTexture ? { map: sharedTexture } : {}),
      color, transparent: true, opacity: .55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    spriteMaterials.set(set, material);
  }
  return material;
}

function ringResources(set: string, index: number, color: number): [THREE.RingGeometry, THREE.MeshBasicMaterial] {
  ringGeometries[index] ??= new THREE.RingGeometry(.55 + index * .18, .62 + index * .18, 40);
  const key = `${set}:${index}`;
  let material = ringMaterials.get(key);
  if (!material) {
    material = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: .32 - index * .08,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    ringMaterials.set(key, material);
  }
  return [ringGeometries[index]!, material];
}

interface EdgeMaterial {
  material: THREE.MeshStandardMaterial;
  emissive: THREE.Color;
  intensity: number;
}

/**
 * 套装发光只作用于防具边缘、肩部和脚下，不碰武器附魔。
 * 用材质自发光和加法混合的 Sprite/Ring，不做全屏 Bloom。
 */
export class MilitaryGlow {
  private readonly root = new THREE.Group();
  private readonly choice: GlowChoice;
  private readonly edgeMaterials: EdgeMaterial[] = [];
  private readonly particles: THREE.Sprite[] = [];
  private readonly rings: THREE.Mesh[] = [];
  private readonly color: THREE.Color;
  private elapsed = 0;
  private reduced = false;
  private foreground = false;

  constructor(parent: THREE.Object3D, choice: GlowChoice, source: THREE.Object3D) {
    this.choice = choice;
    this.color = new THREE.Color(choice.glow.color);
    this.root.name = `set_glow_${choice.set}`;
    parent.add(this.root);
    this.collectEdgeMaterials(source);
  }

  get set(): string { return this.choice.set; }
  get pieces(): number { return this.choice.pieces; }
  get layerCount(): number { return this.choice.glow.layers + (this.pieces >= 5 ? 1 : 0); }

  setReduced(reduced: boolean): void {
    this.reduced = reduced;
    this.applyVisibility();
  }

  setForeground(foreground: boolean): void {
    this.foreground = foreground;
    this.applyVisibility();
  }

  private collectEdgeMaterials(source: THREE.Object3D): void {
    source.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        const standard = material as THREE.MeshStandardMaterial;
        if (!standard.userData.militaryTier || standard.userData.militaryTier < this.choice.tier || !standard.isMeshStandardMaterial) continue;
        this.edgeMaterials.push({
          material: standard,
          emissive: standard.emissive.clone(),
          intensity: standard.emissiveIntensity,
        });
      }
    });
  }

  private buildParticles(): void {
    if (this.particles.length) return;
    const count = this.pieces >= 5 ? this.choice.glow.particles : this.pieces >= 4 ? Math.floor(this.choice.glow.particles / 2) : 0;
    for (let i = 0; i < count; i++) {
      const sprite = new THREE.Sprite(spriteMaterial(this.choice.set, this.choice.glow.color));
      sprite.scale.setScalar((this.choice.tier === 7 ? .068 : .1) + (i % 3) * .021);
      const angle = (i / Math.max(1, count)) * Math.PI * 2;
      sprite.position.set(Math.cos(angle) * .55, .7 + (i % 4) * .18, Math.sin(angle) * .55);
      this.particles.push(sprite);
      this.root.add(sprite);
    }
  }

  private buildRings(): void {
    if (this.pieces < 5 || this.rings.length) return;
    const count = this.choice.glow.rings;
    for (let i = 0; i < count; i++) {
      const [geometry, material] = ringResources(this.choice.set, i, this.choice.glow.color);
      const ring = new THREE.Mesh(geometry, material);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = .03 + i * .015;
      this.rings.push(ring);
      this.root.add(ring);
    }
  }

  private applyVisibility(): void {
    const visible = this.foreground;
    if (visible && !this.reduced) { this.buildParticles(); this.buildRings(); }
    for (const particle of this.particles) particle.visible = visible && !this.reduced;
    for (const ring of this.rings) ring.visible = visible && !this.reduced;
    if (!visible) for (const edge of this.edgeMaterials) {
      edge.material.emissive.copy(this.color);
      edge.material.emissiveIntensity = this.choice.glow.intensity * .08;
    }
  }

  update(dt: number): void {
    this.sample(this.elapsed + dt);
  }

  sample(time: number): void {
    this.elapsed = time;
    if (!this.foreground) return;
    const base = this.choice.glow.intensity * (this.pieces >= 5 ? 1.5 : this.pieces >= 4 ? 1.2 : 1);
    const pulse = Math.sin(this.elapsed * 2.2) * .04;
    const intensity = Math.max(0.01, base + pulse) * .12;
    for (const edge of this.edgeMaterials) {
      edge.material.emissive.copy(this.color);
      edge.material.emissiveIntensity = intensity;
    }
    this.root.rotation.y = this.elapsed * .25;
    for (let i = 0; i < this.particles.length; i++) {
      const sprite = this.particles[i]!;
      const angle = this.elapsed * .7 + (i / Math.max(1, this.particles.length)) * Math.PI * 2;
      sprite.position.x = Math.cos(angle) * .55;
      sprite.position.z = Math.sin(angle) * .55;
      sprite.position.y = this.choice.tier === 7
        ? .09 + ((this.elapsed * .40 + i * .337) % 1.34)
        : .7 + (i % 4) * .18 + Math.sin(this.elapsed * 1.8 + i) * .06;
    }
    for (const ring of this.rings) ring.rotation.z = this.elapsed * .4;
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const edge of this.edgeMaterials) {
      edge.material.emissive.copy(edge.emissive);
      edge.material.emissiveIntensity = edge.intensity;
    }
    this.root.clear();
  }
}
