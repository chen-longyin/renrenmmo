import { Color, Vector4 } from 'three';
import type { MeshStandardMaterial } from 'three';

/** 保留底图明暗。独立材质在蒙皮前取得局部坐标，纹饰随衣料一起移动。 */
export function militaryTint(base: number): [number, number, number] {
  const color = new Color(base);
  return [color.r, color.g, color.b];
}

export function militaryFabric(material: MeshStandardMaterial, style: { base: number; trim: number; stripes: number },
  tier: number, slot: string): void {
  const base = new Color(style.base), trim = new Color(style.trim);
  const design = new Vector4(tier, style.stripes, slot === 'chest' ? 1 : 0, slot === 'hands' ? 1 : 0);
  material.color.setHex(0xffffff);
  material.userData.militaryTier = tier;
  material.customProgramCacheKey = () => 'military-fabric-v2';
  material.onBeforeCompile = shader => {
    shader.uniforms.uniformBase = { value: base };
    shader.uniforms.uniformTrim = { value: trim };
    shader.uniforms.uniformDesign = { value: design };
    shader.vertexShader = 'varying vec3 fabricPosition;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nfabricPosition = position;');
    shader.fragmentShader = `varying vec3 fabricPosition;
uniform vec3 uniformBase;
uniform vec3 uniformTrim;
uniform vec4 uniformDesign;
` + shader.fragmentShader.replace('#include <color_fragment>', `
#include <color_fragment>
{
  vec3 p = fabricPosition;
  float t = uniformDesign.x;
  float x = abs(p.x), y = p.y;
  float shade = dot(diffuseColor.rgb, vec3(.27,.6,.13));
  float lightness = clamp(.17 + shade * 1.55, .19, 1.24);
  vec3 dyed = uniformBase * lightness;
  float chest = uniformDesign.z;
  float sleeve = uniformDesign.w;
  // 领口双折边、两侧肩饰和袖口。所有档位共用一个着色器程序。
  float h = mix(y + .77, y - .17 - x*.64, chest);
  h = mix(h, x - .75, sleeve);
  float width = clamp(fwidth(h), .002, .045);
  float band = 1. - smoothstep(.013, .013 + width, abs(h));
  band += step(2.,t) * (1. - smoothstep(.008, .008 + width, abs(h + .075)));
  float shoulder = smoothstep(.35,.58,x) * smoothstep(.22,.48,y) * chest;
  float braid = abs(fract((y - .32*x) * (uniformDesign.y + 1.)) - .5);
  band += shoulder * (.23 + .77 * (1. - smoothstep(.07,.14,braid))) * min(1., t / 3.);
  float rhombus = abs(x + abs(y - .36)*.72 - .125);
  band += chest * step(3., t) * (1. - smoothstep(.016,.016+width,rhombus));
  float hem = abs(h + .13 + .04 * abs(fract(x * 8.)-.5)*2.);
  band += step(5.,t) * (1. - smoothstep(.012,.012+width,hem));
  if (t > 6.) {
    // 大元帅专属黑金菱纹与胸前金星。
    float filigree = abs(abs(fract(x*5.)-.5) + abs(fract(y*3.)-.5) - .48);
    float weave = max(.022, min(.12, fwidth(filigree)));
    band += .32 * (.022 / weave) * (1. - smoothstep(.01,.01 + weave,filigree));
    band += chest * (1. - smoothstep(.042,.068, min(x*3. + abs(y-.36)*.6, abs(y-.36)*3. + x*.6)));
  }
  float edging = clamp(band, 0., 1.);
  diffuseColor.rgb = mix(dyed, uniformTrim * (.52 + lightness * .65), edging);
  // 荣誉光只打在绣线和肩章上，保留黑金档的深色底料。
  totalEmissiveRadiance *= edging;
}
`);
  };
}
