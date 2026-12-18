import * as THREE from 'three';

interface Sky {
  night: number;
  twilight: number;
  setting: boolean;
  x: number;
  z: number;
  lamps: number;
}

function palette(fog: number, water: number, top: number, ground: number, source: number,
  ambient: number, direct: number, reflection: number) {
  return {
    fog: new THREE.Color(fog), water: new THREE.Color(water), top: new THREE.Color(top),
    ground: new THREE.Color(ground), source: new THREE.Color(source), ambient, direct, reflection,
  };
}

const noon = palette(0xacbeb6, 0xa3cceb, 0xe8f2ff, 0x626e5c, 0xffe7c1, 1.20, 1.95, .95);
const dawn = palette(0xe3b7ab, 0xe9bda1, 0xcecefb, 0x805e5d, 0xffba84, 1.15, 1.62, .74);
const dusk = palette(0xd89378, 0xff9759, 0xc9b9ec, 0x894459, 0xff9c4e, 1.04, 1.76, .62);
const moon = palette(0x384870, 0x587bd2, 0x93b6fa, 0x727fab, 0xaccbff, .99, .81, .53);

type RiverSky = { sky: { value: THREE.Color }; orb: { value: THREE.Vector4 } };

/** 共享光照、雾和水面天空。固定一张阴影贴图，保留夜间人物轮廓与路面反差。 */
export class ValleyLight {
  readonly sun = new THREE.DirectionalLight();
  readonly ambient = new THREE.HemisphereLight();
  readonly horizon = new THREE.Color();
  readonly water = new THREE.Color();
  readonly orb = new THREE.Vector4();
  reflection = noon.reflection;
  yaw = 0;
  lamps = 0;
  slope = { x: 0, z: .53 };

  apply(s: Sky) {
    const warm = s.setting ? dusk : dawn;
    const day = 1 - s.night - s.twilight;
    const quantity = (key: 'ambient' | 'direct' | 'reflection') =>
      day * noon[key] + s.night * moon[key] + s.twilight * warm[key];
    const tint = (out: THREE.Color, key: 'fog' | 'water' | 'top' | 'ground' | 'source') => {
      const a = noon[key], b = moon[key], c = warm[key];
      out.setRGB(day * a.r + s.night * b.r + s.twilight * c.r,
        day * a.g + s.night * b.g + s.twilight * c.g,
        day * a.b + s.night * b.b + s.twilight * c.b);
    };
    tint(this.horizon, 'fog');
    tint(this.water, 'water');
    tint(this.sun.color, 'source');
    tint(this.ambient.color, 'top');
    tint(this.ambient.groundColor, 'ground');
    this.sun.intensity = quantity('direct');
    this.ambient.intensity = quantity('ambient');
    this.reflection = quantity('reflection');
    // 反射全景的原始亮斑在 (-35,60,25)。渲染器采样时使用环境旋转矩阵的转置。
    this.yaw = Math.atan2(s.x,s.z) - Math.atan2(-35,25);
    this.slope.x = s.x;
    this.slope.z = s.z;
    this.orb.set(s.x, s.z, s.night, s.twilight);
    this.lamps = s.lamps;
  }

  focus(x: number, z: number) {
    this.sun.target.position.set(x,0,z);
    this.sun.position.set(x + this.slope.x * 60, 60, z + this.slope.z * 60);
    this.sun.target.updateMatrixWorld();
  }

  reflect(river: RiverSky) {
    river.sky.value.copy(this.water);
    river.orb.value.copy(this.orb);
  }
}

/** 仅外墙使用暖光副本。进屋时仍使用原玻璃，让屋顶和朝镜头一侧的墙透明。 */
export class WindowLights {
  private readonly panes = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  private brightness = 0;

  bind(wall: THREE.Object3D) {
    const pane = (source: THREE.Material) => {
      if (!(source instanceof THREE.MeshStandardMaterial) || source.name !== 'MI_WindowGlass') return source;
      let copy = this.panes.get(source);
      if (!copy) {
        copy = source.clone();
        copy.emissive.setHex(0xffa543);
        this.panes.set(source, copy);
        this.adjust(source, copy);
      }
      return copy;
    };
    wall.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.material = Array.isArray(obj.material) ? obj.material.map(pane) : pane(obj.material);
    });
  }

  private adjust(source: THREE.MeshStandardMaterial, copy: THREE.MeshStandardMaterial) {
    copy.emissiveIntensity = this.brightness * 1.65;
    copy.opacity = THREE.MathUtils.lerp(source.opacity, .87, this.brightness);
  }

  update(brightness: number) {
    if (brightness === this.brightness) return;
    this.brightness = brightness;
    for (const [source, copy] of this.panes) this.adjust(source, copy);
  }

  dispose() {
    for (const copy of this.panes.values()) copy.dispose();
    this.panes.clear();
  }
}
