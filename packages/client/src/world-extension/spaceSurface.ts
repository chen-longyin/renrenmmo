import * as THREE from 'three';
import { bridgeDecks, heightAt, type Rect, type Space } from '@mmo/shared';

/** 空间验收用的几何底图。按平地和坡面断点切三角形，不生成每米网格。 */
export function spaceSurface(s: Space) {
  const group = new THREE.Group();
  const { start, end } = s.slope;
  function slab(rect: Rect, color: number, height: number) {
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
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide }));
    mesh.receiveShadow = true;
    mesh.castShadow = height > .1;
    group.add(mesh);
  }
  slab(s.scenery, 0x6c7665, -.12);
  slab(s.bounds, 0x94ab68, 0);
  for (const r of s.blocks) {
    if (r.kind === 'water') slab(r, 0x448da8, .025);
    else slab(r, r.kind === 'wall' ? 0xb78b60 : 0x62584b, 1.45);
  }
  for (const r of bridgeDecks(s)) {
    const boards = Math.min(r.w * 2, 24);
    for (let i = 0; i < boards; i++)
      slab({ ...r, x: r.x + i * r.w / boards, w: r.w / boards - .01 }, i % 2 ? 0xbc905b : 0xaf8049, .03);
  }
  for (const p of s.places) {
    slab({ x: p.x - 1, z: p.z - 1, w: 2, d: 2 }, p.spawn ? 0xd6b574 : 0xe0cb91, .015);
  }
  return {
    group, reserved: new Set<number>(), layers: new Uint8Array(),
    update() {}, setReducedDetail() {},
    dispose() {
      for (const mesh of group.children) if (mesh instanceof THREE.Mesh) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
