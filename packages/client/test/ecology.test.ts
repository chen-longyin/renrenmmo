import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Biome, emptyMap, Terrain, generateMap } from '@mmo/shared';
import { environmentField, plantPatch, speck } from '../src/ecology';
import { Scenery, SceneryResources } from '../src/scenery';
import { terrainLayers } from '../src/terrain';

describe('河谷生境', () => {
  it('岸边更湿，林下有树冠，路面不长草，投影与桥头激流同水面分开存储', () => {
    const map = emptyMap(48, 179);
    for (let z=0;z<48;z++) {
      map.terrain.fill(Terrain.Water,z*48+3,z*48+8);
      map.terrain.fill(Terrain.Road,z*48+32,z*48+36);
    }
    map.terrain.fill(Terrain.Bridge,24*48+3,24*48+8);
    const {cover, mirrors} = environmentField({...map,obstacles:[
      {kind:'tree',x:22,z:23,w:1,d:1,h:6}, {kind:'rock',x:9,z:22,w:2,d:2,h:3},
    ],bridges:[{x:3,z:24,w:5,d:1}]},Terrain,Biome);
    const at = (x:number,z:number) => 4*(z*48+x);
    expect(cover[at(8,16)]).toBeGreaterThan(cover[at(23,16)]);
    expect(cover[at(22,23)+1]).toBeGreaterThan(200);
    expect(cover[at(33,24)+2]).toBe(0);
    expect(cover[at(33,24)+3]).toBeLessThan(cover[at(34,24)+3]);
    expect(mirrors[at(22,23)]).toBeGreaterThan(0);
    expect(mirrors[at(9,22)+1]).toBeGreaterThan(0);
    expect(mirrors[at(4,24)+2]).toBe(255);
    expect(mirrors[at(4,25)+3]).toBeGreaterThan(0);
    expect(mirrors[at(4,30)+3]).toBe(0);
  });

  it('同一种子按格独立，植株根部与花朵不越入相邻的预留格', () => {
    const map = generateMap(20261127);
    const before = map.blocked.slice();
    const {cover,mirrors} = terrainLayers(map);
    expect(cover.length).toBe(4*map.size**2);
    expect(mirrors.some(n=>n>0)).toBe(true);
    expect(Buffer.from(before).equals(Buffer.from(map.blocked))).toBe(true);
    let error = 0, n = 0;
    for (let x=1;x<100;x++) for (let z=1;z<100;z++) {
      const check = ([px,,pz]:number[]) => {
        if (Math.floor(px)!==x || Math.floor(pz)!==z) error++;
        n++;
      };
      plantPatch({add:(_,p)=>check(p),addNature:(_l,_n,p)=>{ check(p); return true; }},
        54,x,z,.54,.06,speck(71,x,z),false,false);
    }
    expect(error).toBe(0);
    expect(n).toBeGreaterThan(1000);
  });

  it('裁剪树丛后能恢复原实例、颜色和顺序', () => {
    const scenery = new Scenery();
    const resources = new SceneryResources(new THREE.Texture(), new THREE.Texture());
    for (const x of [1,7,13]) scenery.add('grass',[x,0,1],[1,1,1],0x334400+x);
    scenery.build(resources);
    const mesh = scenery.group.children[0] as THREE.InstancedMesh;
    const transforms = mesh.instanceMatrix.array.slice();
    const colors = mesh.instanceColor!.array.slice();
    function look(x:number, radius:number) {
      const cam = new THREE.OrthographicCamera(-radius,radius,4,-4,.1,40);
      cam.position.set(x,1,10);
      cam.updateMatrixWorld();
      scenery.update(new THREE.Frustum().setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)));
    }
    look(13,1);
    expect(mesh.count).toBe(1);
    expect(mesh.instanceMatrix.array[12]).toBe(13);
    expect(mesh.instanceColor!.array[2]).toBe(colors[8]);
    look(1,1);
    expect(mesh.instanceMatrix.array[12]).toBe(1);
    look(7,18);
    expect(mesh.count).toBe(3);
    expect(mesh.instanceMatrix.array).toEqual(transforms);
    expect(mesh.instanceColor!.array).toEqual(colors);
    scenery.dispose(); resources.dispose();
  });
});
