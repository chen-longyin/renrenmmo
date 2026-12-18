import * as THREE from 'three';
interface FireSite { id:string; kind:string; x:number; z:number }

/** 使用授权贴图的轻量公告板特效，场景道具仍全部来自真实模型。 */
export class CampEffects {
  private readonly root = new THREE.Group();
  private readonly fires: { object: FireSite; sprites: THREE.Sprite[] }[] = [];
  private readonly sparks: THREE.Sprite[] = [];
  private readonly light = new THREE.PointLight(0xffb252, 0, 7, 2);
  private readonly textures: THREE.Texture[] = [];
  private disposed = false;
  private elapsed = 0;
  private burstLeft = 0;
  private burstAt = new THREE.Vector3();
  constructor(scene: THREE.Scene, objects: readonly FireSite[],
    url=(file:string)=>`${import.meta.env.BASE_URL}effects/${file}`) {
    scene.add(this.root);
    this.root.add(this.light);
    const loader = new THREE.TextureLoader();
    const load = (file: string) => {
      const map = loader.load(
        url(file),
        (texture) => {
          if (this.disposed) texture.dispose();
        },
        undefined,
        () => {
          /* 贴图失败不阻断场景交互。 */
        },
      );
      // Kenney 粒子灰度表示能量强度，按线性遮罩采样，避免日光下火苗消失。
      map.colorSpace = THREE.NoColorSpace;
      this.textures.push(map);
      return map;
    };
    const flame = load('flame_01.png'),
      spark = load('spark_04.png');
    const sprite = (map: THREE.Texture, color: number) => {
      const result = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map,
          color,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      result.material.color.multiplyScalar(2.5);
      result.visible = false;
      this.root.add(result);
      return result;
    };
    for (const object of objects)
      if (object.kind === 'campfire' || object.kind === 'hearth')
        this.fires.push({ object, sprites: Array.from({ length: 3 }, () => sprite(flame, 0xffa435)) });
    for (let i = 0; i < 8; i++) this.sparks.push(sprite(spark, 0xffcf73));
  }
  forge(object: FireSite): void {
    this.burstAt.set(object.x, 1.05, object.z);
    this.burstLeft = 0.65;
  }
  update(x: number, z: number, dt: number, reduced: boolean, burning?: ReadonlySet<string>): void {
    this.elapsed += dt;
    this.burstLeft = Math.max(0, this.burstLeft - dt);
    let closest: FireSite | undefined,
      distance = 12;
    for (const { object, sprites } of this.fires) {
      if (object.kind === 'hearth' && !burning?.has(object.id)) {
        for (const sprite of sprites) sprite.visible=false;
        continue;
      }
      const d = Math.hypot(object.x - x, object.z - z);
      if (d < distance) {
        distance = d;
        closest = object;
      }
      sprites.forEach((s, i) => {
        s.visible = d < (reduced ? 16 : 28) && (!reduced || i === 0);
        if (!s.visible) return;
        const phase = this.elapsed * (2.1 + i * 0.17) + i * 2;
        s.position.set(object.x + Math.sin(phase) * .085, .64 + i * .06, object.z + Math.cos(phase) * .085);
        s.scale.set(.92 + Math.sin(phase * 1.7) * .095, 1.16 + Math.cos(phase) * .14, 1);
        s.material.rotation = Math.cos(phase)*.16;
        s.material.opacity = i === 0 ? .98 : .49;
      });
    }
    // 只保留一盏不投影的局部光；低画质关闭强度，不新增阴影通道。
    this.light.intensity =
      closest && !reduced ? (1.5 + Math.sin(this.elapsed * 5) * 0.2) * (1 - distance / 12) : 0;
    if (closest) this.light.position.set(closest.x, 0.9, closest.z);
    this.sparks.forEach((s, i) => {
      s.visible =
        this.burstLeft > 0 && (!reduced || i < 4) && Math.hypot(x - this.burstAt.x, z - this.burstAt.z) < 24;
      if (!s.visible) return;
      const t = 0.65 - this.burstLeft,
        a = i * 2.4;
      s.position.set(this.burstAt.x + Math.sin(a) * t, this.burstAt.y + t * 1.8 - t * t * 2, this.burstAt.z + Math.cos(a) * t);
      s.scale.setScalar(0.1);
      s.material.opacity = this.burstLeft / 0.65;
    });
  }
  dispose(): void {
    this.disposed = true;
    this.root.removeFromParent();
    for (const { sprites } of this.fires) for (const sprite of sprites) sprite.material.dispose();
    for (const sprite of this.sparks) sprite.material.dispose();
    for (const texture of this.textures) texture.dispose();
    this.light.dispose();
  }
}
