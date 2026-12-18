import * as THREE from 'three';

export const SURFACE_Y = .008;
export const BANK_PADDING = .85;

/** 对河岸距离做一次 3×3 平滑，保留格心的水陆符号，留足波纹偏移量。 */
export function smoothBanks(layers: Uint8Array, size: number) {
  const a = new Uint8Array(size * size);
  for (let i = 0; i < a.length; i++) a[i] = layers[4 * i + 3];
  for (let z = 1; z < size - 1; z++) for (let x = 1; x < size - 1; x++) {
    const i = z * size + x;
    const v = a[i];
    if (v === 0 || v === 255) continue;
    const sides = a[i - 1] + a[i + 1] + a[i - size] + a[i + size];
    const corners = a[i - size - 1] + a[i - size + 1] + a[i + size - 1] + a[i + size + 1];
    const result = Math.round((4 * v + 2 * sides + corners) / 16);
    layers[4 * i + 3] = v >= 128 ? Math.max(140, result) : Math.min(115, result);
  }
}

type V3 = [number, number, number];
export interface RiverDetail {
  layer: 'rock' | 'gravel' | 'plant';
  name: string;
  position: V3;
  size: V3;
  yaw: number;
  slope: number;
}

/** 每行两条支流，分汊前后把两条流线逐渐并回主河。跨桥、过区块都使用相同坐标。 */
export function channelAxes(spans: Uint16Array, size: number) {
  const left = new Float32Array(size), right = new Float32Array(size);
  for (let z = 0; z < size; z++) {
    const i = z * 4;
    left[z] = (spans[i] + spans[i + 1]) / 2;
    right[z] = spans[i + 2] ? (spans[i + 2] + spans[i + 3]) / 2 : left[z];
    if (!spans[i + 2]) {
      for (let d = 1; d < 10; d++) {
        if (!spans[i + d * 4 + 2] && !spans[i - d * 4 + 2]) continue;
        const shift = (spans[i + 1] - spans[i]) * .25 * (10 - d) / 9;
        left[z] -= shift;
        right[z] += shift;
        break;
      }
    }
  }
  return [left, right];
}

function grade(axis: Float32Array, z: number) {
  return (axis[Math.min(axis.length - 1, z + 3)] - axis[Math.max(0, z - 3)]) / 6;
}

export function riverDetails(spans: Uint16Array, size: number, water: (x: number, z: number) => boolean,
  rand: () => number): RiverDetail[] {
  const axes = channelAxes(spans, size);
  const results: RiverDetail[] = [];
  let salt = 613;
  const bankRand = () => (salt = Math.imul(1664525,salt)+1013904223 >>> 0) / 4294967296;
  for (let row = 3; row < size - 3; row++) for (let branch = 0; branch < 2; branch++) {
    const i = row * 4 + branch * 2, a = spans[i], b = spans[i + 1];
    if (b <= a || !water(a, row)) continue;
    const axis = axes[branch], slope = grade(axis, row);
    const curve = grade(axis, row + 2) - grade(axis, row - 2);
    const inner = curve < 0 ? -1 : 1;
    const put = (layer: RiverDetail['layer'], name: string, x: number, y: number, z: number, size: V3, roll = rand) => {
      const col = Math.floor(x), r = Math.floor(z);
      if (!water(col, r) || !water(col, r - 1) || !water(col, r + 1)) return;
      results.push({ layer, name, position: [x, y, z], size, yaw: roll() * Math.PI * 2, slope });
    };
    // 湿地植物在内湾聚簇。高穗、短叶和圆叶交错，根部沉在水下。
    if (rand() < .24) {
      const side = rand() < .7 ? inner : -inner;
      const n = 4 + Math.floor(9 * rand());
      for (let j = 0; j < n; j++) {
        const z = row + rand() * 4 - 1.5;
        const index = 4 * Math.floor(z) + branch * 2;
        const reach = .08 + rand() ** 1.8 * 1.72;
        const x = (side > 0 ? spans[index + 1] : spans[index]) - side * reach;
        const h = (.48 + rand() * .94) * (1 - .22 * reach);
        const model = reach > 1 ? 'Grass_Wide_Short' : j % 4 ? 'Grass_Common_Tall' : 'Grass_Wispy_Short';
        put('plant', model, x, -.12, z, [.49 + rand() * .23, h, .48 + rand() * .34]);
      }
    }
    // 弯道外侧冲刷出乱石，内侧为芦滩。使用自己的噪声，保留两岸格心。
    if (Math.abs(curve) > .16 && bankRand() < .34) {
      const side = -inner;
      for (let k=0;k<4;k++) {
        const r = .13 + bankRand() ** 2 * .57;
        const reach = .35 + bankRand() * .86;
        const edge = side > 0 ? b : a;
        put('gravel', 'Pebble_Round_2', edge - side * reach, -r*.24, row + bankRand() * 1.6,
          [r*1.4, r*.64, r], bankRand);
      }
    }
    const rapid = Math.abs(slope) > .53;
    if (rand() > (rapid ? .22 : .114)) continue;
    const x = rand() < .42 ? a + (b - a) * (.3 + rand() * .4) : (inner > 0 ? a : b) + inner * (1.25 + rand());
    const radius = .39 + rand() ** 2 * .85;
    for (let j = 0; j < 7; j++) {
      const width = j ? radius * (.21 + rand() * .71) : radius * 1.78;
      const z = row + .5 + (j ? (rand() - .5) * 3.9 : 0);
      const xx = x + (j ? rand() * 2.8 - 1.4 + slope * (z - row) : 0);
      const h = width * (.56 + rand() * .46);
      const rock = width > .56;
      if (!water(Math.floor(xx - width * .58), Math.floor(z)) ||
          !water(Math.floor(xx + width * .58), Math.floor(z))) continue;
      put(rock ? 'rock' : 'gravel', rock ? (j % 2 ? 'Rock_Medium_2' : 'Rock_Medium_1') : 'Pebble_Round_2',
        xx, -h * (.25 + rand() * .32), z, [width, h, width * .86]);
    }
  }
  return results;
}

/** 将岩石的迎水面和下游 V 形尾流烘进一个窄带蒙版，不给每块石头新增绘制调用。 */
export function wakeTexture(details: readonly RiverDetail[], size: number) {
  const scale = 3, width = details.length ? Math.min(size, 160) * scale : 1;
  const height = details.length ? size * scale : 1;
  const data = new Uint8Array(width * height);
  for (const { position: [x,,z], size: [w], slope, layer } of details) {
    if (layer !== 'rock') continue;
    const cx = (x - size / 2) * scale + width / 2, cz = z * scale;
    const r = w * .48, step = Math.ceil(w * scale * 2.6), len = Math.hypot(1, slope);
    for (let y = Math.max(0, Math.floor(cz) - step); y <= Math.min(height - 1, cz + step); y++)
      for (let u = Math.max(0, Math.floor(cx) - step); u <= Math.min(width - 1, cx + step); u++) {
        const dx = (u + .5 - cx) / scale, dz = (y + .5 - cz) / scale;
        const across = Math.abs(dx - slope * dz) / len, along = (dz + slope * dx) / len;
        const bow = 1 - Math.abs(Math.hypot(dx, dz) - r) / (.17 + r * .17);
        const tail = (1 - Math.abs(across - r - .24 * along) / (.19 + .11 * along)) *
          Math.max(0, 1 - along / (r * 5));
        const f = Math.max(0, bow, along > 0 ? tail : 0);
        data[y * width + u] = Math.max(data[y * width + u], Math.round(f * 255));
      }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RedFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** 周期噪声用于画材质，纹理接缝处的值和斜率能对上。 */
export function periodicNoise(cols: number, rows: number, random: () => number): (u: number, v: number) => number {
  const values = Float32Array.from({ length: cols * rows }, random);
  return (u, v) => {
    const px = (u - Math.floor(u)) * cols;
    const py = (v - Math.floor(v)) * rows;
    const x = Math.floor(px);
    const y = Math.floor(py);
    const dx = THREE.MathUtils.smoothstep(px - x, 0, 1);
    const dy = THREE.MathUtils.smoothstep(py - y, 0, 1);
    const east = (x + 1) % cols;
    const south = ((y + 1) % rows) * cols;
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(values[y * cols + x], values[y * cols + east], dx),
      THREE.MathUtils.lerp(values[south + x], values[south + east], dx), dy,
    );
  };
}

export function repeatingTexture(data: Uint8Array, side: number, color = false): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, side, side);
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** 四个通道分别存水纹坡度的两个分量、流纹强度和河床砂石。 */
function paintCurrent(random: () => number): THREE.DataTexture {
  const side = 128;
  const data = new Uint8Array(side * side * 4);
  const broad = periodicNoise(11, 7, random);
  const breaks = periodicNoise(23, 15, random);
  const grains = periodicNoise(83, 71, random);
  const stoneSide = 16;
  const pebbles = Array.from({ length: stoneSide ** 2 }, () => ({
    u: 0.30 + random() * 0.4, v: 0.31 + random() * 0.38, radius: 0.12 + random() ** 1.32 * 0.22, tone: 0.34 + random() * 0.45,
  }));
  const wave = (u: number, v: number) => broad(u, v) * 0.73 + breaks(u, v) * 0.27;
  const byte = (value: number) => Math.round(THREE.MathUtils.clamp(value, 0, 1) * 255);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const u = (x + 0.5) / side;
      const v = (y + 0.5) / side;
      const point = pebbles[Math.floor(v * stoneSide) * stoneSide + Math.floor(u * stoneSide)];
      const du = (u * stoneSide) % 1 - point.u;
      const dv = (v * stoneSide) % 1 - point.v;
      const distance = Math.hypot(du, dv * 1.25);
      const pebble = 1 - THREE.MathUtils.smoothstep(distance, point.radius * 0.78, point.radius);
      const sand = 0.28 + wave(u, v) * 0.15 + (grains(u, v) - 0.5) * 0.17;
      const shine = Math.max(0, -dv) * 0.48;
      data.set([
        byte(0.5 + 2.2 * (wave(u + 0.004, v) - wave(u - 0.004, v))),
        byte(0.5 + 2.2 * (wave(u, v + 0.006) - wave(u, v - 0.006))),
        byte(wave(u, v)),
        byte(THREE.MathUtils.lerp(sand, point.tone + shine, pebble)),
      ], (y * side + x) * 4);
    }
  }
  return repeatingTexture(data, side);
}

export function makeWater(geometry: THREE.BufferGeometry, size: number, axes: readonly (Float32Array | Uint16Array)[],
  shores: THREE.Texture, details: readonly RiverDetail[], rand: () => number, reflections?: THREE.Texture) {
  const clock = { value: 0 };
  const detail = { value: 1 };
  const sky = { value: new THREE.Color(0xa3cceb) };
  // 水面到光源的水平斜率、月光权重和晨昏权重。
  const orb = { value: new THREE.Vector4(0,.53,0,0) };
  const current = paintCurrent(rand);
  const wake = wakeTexture(details, size);
  const [west, east] = axes;
  const origin = Math.min(...west, ...east);
  const range = Math.max(1, Math.max(...west, ...east) - origin);
  const data = new Uint8Array(size * 4);
  for (let row = 0; row < size; row++) {
    for (const [i, axis] of axes.entries()) {
      let sum = 0;
      for (let j = -2; j <= 2; j++) sum += axis[Math.max(0, Math.min(size - 1, row + j))] * (3 - Math.abs(j));
      data[row * 4 + i] = Math.round((sum / 9 - origin) * 255 / range);
    }
  }
  const path = new THREE.DataTexture(data, 1, size);
  path.magFilter = path.minFilter = THREE.LinearFilter;
  path.needsUpdate = true;
  const domain = new THREE.Vector2(origin, range);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.36 });
  material.customProgramCacheKey = () => 'valley-shallows-and-reflections';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uSky: sky, uOrb: orb, uReflections: { value: reflections ?? null }, uShore: { value: shores }, uPath: { value: path }, uCurrent: { value: current },
      uWake: { value: wake }, uPathDomain: { value: domain }, uWaterSize: { value: size }, uClock: clock, uDetail: detail,
    });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vRiver; varying vec3 vWaterPoint;\nattribute float runningWater; varying float vCurrent;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterPoint = (modelMatrix * vec4(position,1.)).xyz; vRiver = position.xz; vCurrent = runningWater;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vRiver;
      varying vec3 vWaterPoint;
      varying float vCurrent;
      uniform vec3 uSky;
      uniform vec4 uOrb;
      uniform sampler2D uShore, uPath, uCurrent, uWake, uReflections;
      uniform vec2 uPathDomain;
      uniform float uWaterSize, uClock, uDetail;
    `).replace('#include <map_fragment>', `
      float shoreline = texture2D(uShore, vRiver / uWaterSize).a - 0.5;
      if (shoreline < -0.04) discard;

      vec2 axes = uPathDomain.x + uPathDomain.y * texture2D(uPath, vec2(0.5, vRiver.y / uWaterSize)).rg;
      float centre = mix(axes.x, axes.y, smoothstep(-3.5, 3.5, vRiver.x - 0.5 * (axes.x + axes.y)));
      vec2 stream = vec2(vRiver.x - centre * vCurrent, vRiver.y);
      float drift = mix(0.007, 0.113, vCurrent);
      vec2 flowUV = stream * vec2(0.19, 0.11) + vec2(0.0, -uClock * drift);
      vec4 currentA = texture2D(uCurrent, flowUV);
      float surge = (currentA.b - 0.5) * 0.024 + (texture2D(uCurrent, vRiver * 0.084).b - 0.5) * 0.058;
      float edge = shoreline + surge;
      if (edge < 0.0) discard;

      float depth = smoothstep(0.0, 0.48, edge);
      vec2 slopes = (currentA.rg - 0.5) * 0.44;
      float streamShade = currentA.b;
      if (uDetail > 0.5) {
        vec2 crossUV = vec2(stream.x * 0.17 + stream.y * 0.041, stream.y * 0.18 - stream.x * 0.075);
        vec4 currentB = texture2D(uCurrent, crossUV + vec2(uClock * 0.024, -uClock * drift * 1.55));
        slopes += (currentB.rg - 0.5) * 0.24;
        streamShade = mix(streamShade, currentB.b, 0.41);
      }
      vec3 riverNormal = normalize(vec3(-slopes.x, 1.0, -slopes.y));
      vec3 eye = normalize(cameraPosition - vWaterPoint);
      float reflectSky = pow(1.0 - clamp(dot(eye, riverNormal), 0.0, 1.0), 2.45);

      // 浅水保留河床纹理，向深处渐渐过渡到水体本身的颜色。
      float bed = 0.48;
      if (edge < 0.38) {
        bed = texture2D(uCurrent, vRiver * 0.205 + slopes * 0.027).a;
      }
      vec3 gravel = mix(vec3(0.047, 0.109, 0.106), vec3(0.245, 0.283, 0.187), bed);
      // 折射偏移只影响河床，岸线用原始距离判定，运动时不会淹到干地。
      vec2 refracted = vRiver + slopes * (.34 + depth * 1.8);
      float submerged = texture2D(uShore, refracted/uWaterSize).a;
      float thickness = mix(depth, smoothstep(.52, .99, submerged), .37);
      vec3 glass = uSky * vec3(.54,.67,.74);
      float pier = texture2D(uReflections, vRiver/uWaterSize).a;
      float horizon = 1.;
      if (uDetail > .5) {
        // 高度图近似镜像。从水面反向追向岸边，每个高度带只取一个样本。
        vec2 axis = -eye.xz / max(.34, eye.y);
        vec2 origin = vRiver + slopes * 2.2 + (currentA.rr-.5)*.47;
        vec3 nearBank = texture2D(uReflections, (origin+.66*axis)/uWaterSize).rgb;
        vec3 bank = texture2D(uReflections, (origin+1.6*axis)/uWaterSize).rgb;
        vec3 crown = texture2D(uReflections, (origin+3.9*axis)/uWaterSize).rgb;
        float wood = smoothstep(.03,.91,nearBank.b+bank.b*.61);
        float leaf = smoothstep(.02,.59,max(crown.r,bank.r*.56));
        float stone = smoothstep(.015,.25,max(nearBank.g,bank.g*.72));
        glass = mix(glass,vec3(.055,.131,.066),leaf);
        glass = mix(glass,vec3(.096,.124,.130),stone);
        glass = mix(glass,vec3(.064,.038,.029),wood);
        horizon -= max(max(leaf,stone),wood);
        // 俯视镜头下通过水面看星月。倒影随观察方向移动，靠岸时被树冠和桥梁遮住。
        if (uOrb.z + uOrb.w > .001) {
          vec2 bearing = -eye.xz / max(.22,eye.y) - slopes*.35;
          float span = length(bearing - uOrb.xy);
          float disc = 1. - smoothstep(.042,.059,span);
          float gleam = 1. - smoothstep(.02,.31,span);
          vec3 glow = mix(vec3(1.,.48,.12),vec3(.57,.77,1.),uOrb.z);
          vec3 reflection = glow*(disc*.87+gleam*gleam*.19)*(uOrb.z+uOrb.w);
          if (uDetail > 1.5 && uOrb.z > .01) {
            vec2 stars = (-eye.xz/max(.22,eye.y) - slopes*.06)*23.;
            vec2 tile = floor(stars);
            vec3 hash = fract(tile.xyx * vec3(.1031,.1030,.0973));
            hash += dot(hash,hash.yzx+33.33);
            hash = fract((hash.xxy+hash.yzz)*hash.zyx);
            float star = 1. - smoothstep(.006,.057,length(fract(stars)-(.17+.66*hash.xy)));
            reflection += vec3(.55,.77,1.)*star*smoothstep(.86,1.,hash.z)*uOrb.z;
          }
          totalEmissiveRadiance += reflection*horizon*thickness;
        }
      }
      vec3 deep = mix(vec3(.020,.123,.122),vec3(.012,.088,.116),vCurrent);
      vec2 wakeUV = vec2(0.5 + (vRiver.x - 0.5 * uWaterSize) / min(160.0, uWaterSize), vRiver.y / uWaterSize);
      float whiteWater = texture2D(uWake, wakeUV + (currentA.rg - 0.5) * vec2(0.0018, 0.0004)).r
        * vCurrent * smoothstep(0.25, 0.71, currentA.b);
      float ribbons = 1.0 - smoothstep(0.012, 0.061, abs(streamShade - 0.53));
      float shallowsLight = ribbons * (1.0 - smoothstep(0.028, 0.30, edge));
      float flecks = smoothstep(0.56, 0.82, streamShade) * smoothstep(-0.03, 0.14, slopes.y);
      float sheen = ribbons * smoothstep(0.032, 0.105, slopes.x) * depth;
      float lightFoam = (1.0 - smoothstep(0.009, 0.061, edge)) * smoothstep(0.34, 0.67, currentA.b);
      float brokenEdge = (1.0 - smoothstep(0.007, 0.029, abs(edge - 0.044))) * smoothstep(0.61, 0.79, streamShade);
      float shimmer = smoothstep(.75,.965,streamShade + slopes.y*.39);
      float crash = pier * pier * smoothstep(.43,.72,streamShade + slopes.y);
      float caustic = (1.-thickness)*smoothstep(.46,.63,currentA.b)*smoothstep(.026,.11,abs(slopes.x));
      diffuseColor.rgb *= mix(mix(gravel, deep, thickness), glass, .048+.51*reflectSky+.075*depth)
        + vec3(.15,.179,.092)*caustic + vec3(.32,.43,.41)*crash
        + uSky*(.085*shimmer + .23*flecks*sheen)
        + vec3(0.024, 0.046, 0.036) * shallowsLight
        + vec3(0.038, 0.072, 0.071) * flecks
        + vec3(0.030, 0.061, 0.070) * sheen
        + vec3(0.156, 0.195, 0.157) * (lightFoam + brokenEdge * 0.57)
        + vec3(0.45, 0.63, 0.62) * whiteWater;
    `).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      normal = normalize((viewMatrix * vec4(riverNormal, 0.0)).xyz);
    `);
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return {
    mesh, clock, detail, sky, orb,
    dispose() { geometry.dispose(); wake.dispose(); material.dispose(); path.dispose(); current.dispose(); },
  };
}
