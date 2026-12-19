import * as THREE from 'three';
import { bridgeDecks, heightAt, type Rect, type Space } from '@mmo/shared';
import type { LandscapeTextures } from '../terrain';

/** 空间验收用的几何底图。按平地和坡面断点切三角形，不生成每米网格。 */
export function spaceSurface(s: Space, textures?: LandscapeTextures) {
  const group = new THREE.Group();
  const { start, end } = s.slope;
  const flow = { value: 0 };
  function slab(rect: Rect, color: number, height: number, map?: THREE.Texture, water = false) {
    const x1 = rect.x + rect.w, z1 = rect.z + rect.d;
    const cuts = [rect.x, ...[start, end].filter(x => x > rect.x && x < x1), x1];
    const vertices: number[] = [];
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1], b = cuts[i], z = rect.z;
      const ya = heightAt(s, a), yb = heightAt(s, b);
      const u = ya + height, v = yb + height;
      vertices.push(a,u,z, a,u,z1, b,v,z, b,v,z, a,u,z1, b,v,z1);
      if (height > .1) {
        vertices.push(a,ya,z, a,u,z, b,v,z, a,ya,z, b,v,z, b,yb,z,
          a,ya,z1, b,v,z1, a,u,z1, a,ya,z1, b,yb,z1, b,v,z1);
        for (const x of [a, b]) {
          const y = heightAt(s, x);
          vertices.push(x,y,z, x,y+height,z, x,y,z1, x,y,z1, x,y+height,z, x,y+height,z1);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide });
    if (map) {
      const uv = [];
      for (let i = 0; i < vertices.length; i += 9) {
        const normal = geometry.getAttribute('normal');
        const side = Math.abs(normal.getY(i / 3)) < .5;
        for (let j = i; j < i + 9; j += 3) {
          const x = side && Math.abs(normal.getX(i / 3)) > .5 ? vertices[j + 2] : vertices[j];
          uv.push(x / 4, vertices[j + (side ? 1 : 2)] / 4);
        }
      }
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      material.map = map;
      material.color.setHex(0xffffff);
    } else if (water) {
      material.transparent = true;
      material.opacity = .72;
      material.onBeforeCompile = shader => {
        shader.uniforms.flow = flow;
        shader.vertexShader = 'varying vec2 riverUV;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', '#include <begin_vertex>\n riverUV = position.xz;');
        shader.fragmentShader = 'varying vec2 riverUV; uniform float flow;\n' + shader.fragmentShader.replace(
          '#include <color_fragment>', `
            #include <color_fragment>
            vec2 p = riverUV;
            float phase = p.y * 5. + sin(p.x * 3. + flow * .6) + flow * 2.;
            float streak = sin(phase + sin(p.y * 4. - p.x + flow)) * sin(p.x * 4. + p.y * 3. - flow);
            diffuseColor.rgb += vec3(.17, .3, .32) * smoothstep(.74, 1., streak);
            diffuseColor.a *= .93 + .07 * sin(phase);`);
      };
      material.depthWrite = false;
      material.roughness = .26;
      material.side = THREE.FrontSide;
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.castShadow = height > .1;
    group.add(mesh);
  }
  slab(s.scenery, 0x6c7665, -.12);
  slab(s.bounds, 0x94ab68, 0, textures?.grass);
  for (const r of s.blocks) {
    if (r.kind === 'water') {
      if (textures) slab(r, 0xffffff, .009, textures.dirt);
      slab(r, 0x448da8, .025, undefined, !!textures);
    } else slab(r, r.kind === 'wall' ? 0xb78b60 : 0x62584b, 1.45, textures?.stone);
  }
  for (const r of bridgeDecks(s)) {
    const boards = Math.min(r.w * 2, 24);
    for (let i = 0; i < boards; i++)
      slab({ ...r, x: r.x + i * r.w / boards, w: r.w / boards - .01 }, i % 2 ? 0xbc905b : 0xaf8049, .03, textures?.wood);
  }
  for (const p of s.places) {
    slab({ x: p.x - 1, z: p.z - 1, w: 2, d: 2 }, p.spawn ? 0xd6b574 : 0xe0cb91, .015, textures?.dirt);
  }
  return {
    group, reserved: new Set<number>(), layers: new Uint8Array(),
    update(_camera: THREE.Camera, seconds: number) { flow.value = seconds; },
    setReducedDetail() {},
    dispose() {
      for (const mesh of group.children) if (mesh instanceof THREE.Mesh) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
