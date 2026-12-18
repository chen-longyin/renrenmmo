import * as THREE from 'three';

// 世界坐标取样，分块顺序与地图上树石、矿脉的随机源互不影响。
export function speck(seed: number, x: number, z: number): number {
  let a = seed ^ Math.imul(x, 0x1f123bb5) ^ Math.imul(z, 0x5f356495);
  a = Math.imul(a ^ (a >>> 16), 0x7feb352d);
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b);
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296;
}

const saturate = (v: number) => Math.min(1, Math.max(0, v));
const curve = (t: number) => t * t * (3 - 2 * t);
function patch(seed: number, x: number, z: number, scale: number) {
  const u = x / scale, v = z / scale;
  const i = Math.floor(u), j = Math.floor(v);
  const s = curve(u - i), t = curve(v - j);
  return ((1 - s) * speck(seed, i, j) + s * speck(seed, i + 1, j)) * (1 - t) +
    ((1 - s) * speck(seed, i, j + 1) + s * speck(seed, i + 1, j + 1)) * t;
}

type Outline = { x: number; z: number; w: number; d: number };
type HabitatMap = {
  size: number; seed: number; terrain: Uint8Array;
  obstacles: readonly (Outline & { kind: string; h: number })[];
  bridges: readonly Outline[];
  expansion?: { elevation: Uint8Array; biomes: Uint8Array };
};
type TerrainCodes = { Road: number; Water: number; Bank: number; Bridge: number; Forest: number };
type Biomes = { Marsh: number; Grove: number; Pine: number; Rift: number; Canyon: number; Waste: number };

// 两次扫图获得离水、离路距离。8 邻格的对角线不会在弯道上形成直角台阶。
function distances(terrain: Uint8Array, n: number, kind: number) {
  const d = new Float32Array(terrain.length).fill(14);
  for (let i = 0; i < d.length; i++) {
    if (terrain[i] === kind) { d[i] = 0; continue; }
    const x = i % n;
    if (x) d[i] = Math.min(d[i], d[i-1] + 1);
    if (i >= n) d[i] = Math.min(d[i], d[i-n] + 1, x ? d[i-n-1]+1.414 : 14, x<n-1 ? d[i-n+1]+1.414 : 14);
  }
  for (let i = d.length - 1; i >= 0; i--) {
    const x = i % n;
    if (x < n-1) d[i] = Math.min(d[i], d[i+1] + 1);
    if (i+n < d.length) d[i] = Math.min(d[i], d[i+n] + 1, x ? d[i+n-1]+1.414 : 14, x<n-1 ? d[i+n+1]+1.414 : 14);
  }
  return d;
}

/** 像素中心对应格心。生境图为湿度、树冠、草密度、道路横向偏移。
 * 反射图记录树冠、岩石及桥梁的投影高度，最后一层用于桥边激流。 */
export function environmentField(map: HabitatMap, T: TerrainCodes, B: Biomes) {
  const { size: n, seed, terrain, expansion } = map;
  const cover = new Uint8Array(n * n * 4);
  const mirrors = new Uint8Array(cover.length);
  const shore = distances(terrain, n, T.Water);
  const roads = distances(terrain, n, T.Road);
  for (const {kind, x, z, w, d, h} of map.obstacles) {
    if (kind !== 'tree' && kind !== 'rock') continue;
    const tree = kind === 'tree';
    const rx = tree ? h * .52 : w * .76;
    const rz = tree ? rx : d * .76;
    for (let j = Math.max(0, Math.floor(z+d*.5-rz)); j < Math.min(n, z+d*.5+rz); j++) {
      for (let i = Math.max(0, Math.floor(x+w*.5-rx)); i < Math.min(n, x+w*.5+rx); i++) {
        const r = ((i+.5-x-w*.5)/rx)**2 + ((j+.5-z-d*.5)/rz)**2;
        const a = (j*n+i)*4;
        if (tree) cover[a+1] = Math.min(255, cover[a+1]+Math.round(235*saturate(1-r)**2));
        const channel = tree ? a : a+1;
        mirrors[channel] = Math.max(mirrors[channel], Math.round(255*saturate(h/9) * saturate(1-r*(tree ? 2.4 : 1))));
      }
    }
  }
  for (const { x,z,w,d } of map.bridges) {
    for (let j=Math.max(0,z-2);j<Math.min(n,z+d+3);j++) {
      for (let i=x;i<x+w;i++) {
        const a = (j*n+i)*4;
        if (terrain[j*n+i] === T.Bridge) mirrors[a+2] = 255;
        else if (terrain[j*n+i] === T.Water) {
          const edge = j<z ? z-j : j-z-d+1;
          const pier = Math.cos((i-x+.5)*Math.PI*2/3.1);
          mirrors[a+3] = Math.round(250*(.6+.4*pier)*(1-(edge-1)/3));
        }
      }
    }
  }
  const heights = expansion?.elevation;
  for (let i=0;i<terrain.length;i++) {
    const x=i%n, z=Math.floor(i/n), a=i*4, biome=expansion?.biomes[i];
    const h=z*(n+1)+x;
    const slope=heights ? saturate((Math.abs(heights[h]-heights[h+1])+Math.abs(heights[h]-heights[h+n+1]))/12) : 0;
    const crown=cover[a+1]/255;
    const bank=curve(saturate(1-shore[i]/8));
    const dry=biome===B.Waste || biome===B.Rift || biome===B.Canyon;
    const forest=biome===B.Pine || biome===B.Grove || terrain[i]===T.Forest;
    const patchiness=.62*patch(seed^0x657af,x,z,5.4)+.38*patch(seed^0xf303b,x,z,15);
    const moisture=saturate(.12+.25*patchiness+.65*bank+.16*crown+.17*Number(biome===B.Marsh)
      -.34*slope-.14*Number(dry)*(1-bank));
    const fertility=patchiness*1.45-.32+.21*moisture+.13*Number(forest)-.23*crown;
    const edge=roads[i]===0 ? 0 : roads[i]===1 ? .61 : 1;
    const density=saturate(fertility) * edge * (1-slope) * (dry ? .36+.64*bank : 1);
    cover[a]=Math.round(255*moisture);
    cover[a+2]=Math.round(255*density);
    // 车辙沿路轴延伸。路口与宽广场留空，防止出现十字网格。
    if (terrain[i]===T.Road) {
      let left=0,right=0,up=0,down=0;
      while(left<7 && left<x && terrain[i-left-1]===T.Road) left++;
      while(right<7 && x+right+1<n && terrain[i+right+1]===T.Road) right++;
      while(up<7 && z>up && terrain[i-(up+1)*n]===T.Road) up++;
      while(down<7 && z+down+1<n && terrain[i+(down+1)*n]===T.Road) down++;
      const across = left+right < up+down ? left-right : up-down;
      if (Math.min(left+right,up+down)>=2 && Math.abs(left+right-up-down)>2)
        cover[a+3]=Math.round(128+Math.max(-126,Math.min(126,across*19)));
    }
  }
  return {cover,mirrors};
}


// 与地表原有的微法线、碎叶纹理共用采样。路面双车辙会跟随弯道移位。
export const soilFinish = `
  vec4 fieldCover = texture2D(uCover, vTerrain);
  float soilWet = fieldCover.r;
  float shade = fieldCover.g;
  float growth = fieldCover.b;
  float tracks = smoothstep(.24,.33,fieldCover.a) * (1. - smoothstep(.014, .059,
    abs(abs(fieldCover.a-.502 + speckle*.031) - .119))) * smoothstep(.78,.97,dirtAmount);
  vec3 foliageTint = mix(vec3(1.20,1.01,.76), vec3(.66,.94,.89), growth);
  vec3 shadowSoil = mix(vec3(.165,.097,.037),vec3(.054,.109,.046),growth);
  float clump = smoothstep(.18,.74,shade+.22*speckle);
  vec3 meadow = groundColor*foliageTint;
  meadow = mix(meadow,shadowSoil*(.86+speckle*.36),clump*.66);
  float wrack = clamp(nearDetail * slabs.b * (clump+forest*.23),0.,1.);
  meadow = mix(meadow,vec3(.29,.127,.034)*(.86+speckle),wrack);
  groundColor = mix(groundColor,meadow,grassAmount);
  float silt = smoothstep(.49,.97,soilWet+speckle*.15)*dirtAmount;
  groundColor = mix(groundColor,vec3(.18,.148,.086)*(1.+.33*speckle+.38*(patchTone-.5)),silt*.72);
  groundColor *= (1.-.42*shade)*(1.-.145*tracks);
  diffuseColor.rgb = groundColor * (mix(.81,1.16,region.a) + .21*(patchTone-.5));
  groundRoughness -= .10*tracks + .083*silt;
`;

export const meadowColors = [0x819844,0x93a64e,0xb3ae5d,0x9eb054] as const;
export const fernColors = [0x587335,0x456634,0x728a40,0x839244] as const;
export const reedColors = [0x738849,0x678450,0xa3a76a,0x95a251] as const;
export const heathColors = [0x9d7640,0xbaa35c,0xb99555,0xaa8a51] as const;
export const bloomColors = [0xffce54,0xfff8d6,0xc4a2ee,0xe78e94] as const;

// 同一簇用相近颜色。两层频率随风掠过，根部在地表保持不动。
// 变形在实例的世界坐标中完成，随机旋转的树干不会各自朝不同方向摆动。
export function windMaterial(source: THREE.Material, clock: { value: number }, detail: { value: number },
  tree: boolean, instanced = true) {
  const material = source.clone();
  material.customProgramCacheKey = () => 'valley-wind-' + Number(tree) + Number(instanced) + source.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile(shader, renderer);
    shader.uniforms.uWindTime = clock;
    shader.uniforms.uWindQuality = detail;
    shader.vertexShader = 'uniform float uWindTime, uWindQuality;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vec4 placement = vec4(transformed, 1.);
      ${instanced ? 'placement = instanceMatrix * placement;' : ''}
      vec4 standing = modelMatrix * placement;
      float top = clamp(position.y,0.,1.);
      float phase = dot(standing.xz, vec2(.34,.19));
      float gust = sin(phase - uWindTime*1.76);
      if (uWindQuality > .5) gust += .41*sin(phase*2.65-uWindTime*3.1+top);
      float reach = ${tree ? 'top*top*.098' : 'top*top*.060'};
      standing.xz += reach * vec2(gust*.85, .46*gust+.37);
      vec4 mvPosition = viewMatrix * standing;
      gl_Position = projectionMatrix * mvPosition;
    `);
  };
  return material;
}


type Tuft = 'grass' | 'fern' | 'bloom';
type Vec = [number, number, number];
type CoverBatch = {
  add(shape: Tuft, at: Vec, size: Vec, color: number, opts: { detail: boolean; yaw: number }): void;
  addNature(layer: 'plant', name: string, at: Vec, size: Vec, yaw: number): boolean;
};

/** 只给可走且未预留的格子种植。种子固定在格心，叶尖可以自然越过格界。 */
export function plantPatch(out: CoverBatch, seed: number, x: number, z: number,
  humidity: number, canopy: number, growth: number, bank: boolean, exposed: boolean) {
  const damp = humidity > .62 || bank;
  const forest = canopy > .23;
  const cluster = speck(seed ^ 0x971211, x, z);
  const chance = bank ? .40 + growth*.37 : .016 + growth*growth*.79 + canopy*.09;
  if (cluster >= chance) return;
  const variant = speck(seed ^ 0x223543, x, z);
  const phi = variant * Math.PI * 2;
  const colors = damp ? reedColors : forest ? fernColors : exposed ? heathColors : meadowColors;
  const tint = colors[Math.min(3, Math.floor(variant*colors.length))];
  const height = (bank ? .68 : forest ? .38 : exposed ? .24 : .435) * (.53 + growth*.86);
  const count = 1 + Math.floor(2.6 * growth);
  const cx = x+.28+speck(seed^73,x,z)*.44, cz = z+.28+speck(seed^824,x,z)*.44;
  const flowering = !damp && !forest && !exposed && variant > .79 && growth > .45;
  const petal = bloomColors[Math.floor(patch(seed ^ 7, x, z, 6)*4)];
  for (let k=0;k<count;k++) {
    const angle=phi+k*2.39996, radius=.11+.14*(k%2);
    const px=cx+Math.cos(angle)*radius, pz=cz+Math.sin(angle)*radius;
    const h=height*(.70+.44*speck(seed^k,x,z));
    const w=h*(forest?1.86:bank ? .84 : 1.34);
    out.add(forest ? 'fern' : 'grass',[px,0,pz],[w,h,w],tint,{yaw:angle,detail:true});
    if (flowering && k<2) out.add('bloom',[px,h*.83,pz],[.15,.1,.15],petal,{yaw:angle,detail:true});
  }
  if (forest && variant < .073) {
    const size = .62;
    out.addNature('plant','Fern_2',[cx,0,cz],[size,size,size],phi);
  }
}

/** 树的根和原地图碰撞固定，仅更换混生林的品种和树冠比例。 */
export function treeGrowth(seed: number, x: number, z: number, model: string, pine: boolean, grove: boolean) {
  const p = speck(seed ^ 0xaa4d118,x,z);
  const mixed = patch(seed ^ 0x77bc51,x,z,17);
  if (grove && mixed > .55 && p < .44) model = p>.2 ? 'Pine_5' : 'Pine_4';
  if (pine && mixed > .58 && p > .67) model = 'Birch_3';
  return { model, spread: .89 + .24*p, height: .94 + .12*mixed };
}
