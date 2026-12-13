// 由 node tools/models/build-ground.mjs 从 renrenmmo-3dview 同步，勿手改。
// 素材库和游戏共用的地表着色与足印参数。坐标为米，坡度图用线性空间。
// field 的 RG 存自然地表坡度，B 存色斑。slabs 的 RG 存石缝坡度，B 存落叶。
export const groundShader = {
  uniforms: `
    uniform sampler2D uGrass, uDirt, uStone, uField, uSlabs;
    uniform float uGroundQuality;
  `,
  // 输入 metres、region、blend。仅对地表着色，保持河道和通行边界不动。
  surface: `
    vec2 turfUV = metres / 6.2;
    vec2 roadUV = metres / 7.5;
    vec2 stoneUV = metres / 5.7;
    vec3 turf = texture2D(uGrass, turfUV).rgb;
    vec3 earth = texture2D(uDirt, roadUV).rgb;
    vec3 paving = texture2D(uStone, stoneUV).rgb;
    vec3 grain = vec3(0.5);
    vec3 slabs = vec3(0.5, 0.5, 0.0);
    float patchTone = region.a;
    if (uGroundQuality > 0.5) {
      vec2 grainUV = metres / 4.35;
      grainUV += (region.a - .5) * vec2(.62, -.48);
      grain = texture2D(uField, grainUV).rgb;
      if (uGroundQuality > 1.5) {
        patchTone = mix(patchTone, texture2D(uField, mat2(.8, -.6, .6, .8) * metres / 21.3).b, .68);
        slabs = texture2D(uSlabs, stoneUV).rgb;
      }
    }
    float pavingAmount = blend.g;
    float speckle = grain.b - 0.5;
    float roadEdge = 4.0 * blend.r * max(0.0, 1.0 - blend.r - pavingAmount);
    float dirtAmount = clamp(blend.r + roadEdge * (speckle * .96 + (patchTone - .5) * .44), 0., 1. - pavingAmount);
    float grassAmount = max(0., 1. - dirtAmount - pavingAmount);
    float damp = smoothstep(.02, .87, blend.b + speckle * .23);
    float forest = 1.0 - smoothstep(.68, .84, region.r);
    float dry = smoothstep(.44, .84, patchTone + speckle * .4) * (1.0 - damp);
    turf *= region.rgb * 1.1 * mix(vec3(.89, .98, .95), vec3(1.23, 1.02, .76), dry);
    turf *= 1. + speckle * .28;
    earth *= mix(vec3(1.), region.rgb * vec3(1.18, 1.26, 1.58), smoothstep(.06, .28, abs(region.b - region.r)));
    earth *= mix(vec3(1.01, .99, .96), vec3(.47, .61, .61), damp) * (1. + speckle * .24);
    earth *= 1. - .16 * roadEdge + .21 * (patchTone - .5);
    vec3 groundColor = turf * grassAmount + earth * dirtAmount + paving * pavingAmount;
    float nearDetail = 1. - smoothstep(38., 92., vViewPosition.z);
    float leaves = nearDetail * slabs.b * grassAmount * forest * smoothstep(.31, .60, patchTone + speckle);
    groundColor = mix(groundColor, vec3(.28, .155, .046) * (.88 + speckle), leaves * .85);
    diffuseColor.rgb *= groundColor * (mix(.79, 1.18, region.a) + .25 * (patchTone - .5));
    vec2 slopes = nearDetail * mix((grain.rg - .5) * (.56 - .18 * damp), (slabs.rg - .5) * .8, pavingAmount);
    float groundRoughness = mix(.96 - .09 * dry, .76 + .12 * speckle, pavingAmount) - .57 * damp;
  `,
  normal: `
    normal = normalize((viewMatrix * vec4(slopes.x, 1., slopes.y, 0.)).xyz);
  `,
  roughness: `
    float roughnessFactor = clamp(groundRoughness, .33, .99);
  `,
};

// 图集左半是裸足，右半是靴底。原始左脚朝 +Z，另一只脚在局部 X 轴镜像。
export const sole = {
  width: .21, length: .39,
  grass: { ms: 3000, opacity: .32 },
  dirt: { ms: 4000, opacity: .51 },
  wet: { ms: 6000, opacity: .65 },
  vertex: `
    attribute vec3 stamp;
    varying vec3 vStamp;
    void main() {
      vStamp = vec3((.5 + (uv.x - .5) * stamp.x + stamp.y) * .5, 1. - uv.y, stamp.z);
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
    }
  `,
  fragment: `
    uniform sampler2D uSoles;
    varying vec3 vStamp;
    void main() {
      vec2 pressure = texture2D(uSoles, vStamp.xy).rg;
      vec3 depression = pressure.r * vec3(.9, .97, 1.) - pressure.g * vec3(.36, .31, .21);
      gl_FragColor = vec4(1. - depression * vStamp.z, 1.);
    }
  `,
};
