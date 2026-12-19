import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseSpace, spatialMap } from '@mmo/shared';
import example from '../../../docs/space.example.json';
import { groundFor } from '../src/world-extension/ground';
import { BossTelegraphs } from '../src/effects';
import { footprintSurface } from '../src/footprints';
import { stepCue } from '../src/valleyAudio';

const s = parseSpace(JSON.stringify(example));
const map = spatialMap(20261127, s);
const ground = groundFor(s);

describe('空间地表', () => {
  it('草地、坡道、湿岸、木桥和水面共用坐标', () => {
    expect(groundFor(s)).toBe(ground);
    expect(groundFor(structuredClone(s))).not.toBe(ground);
    const print = (x: number, z: number) => footprintSurface(map, new Uint8Array(), new Set(), x, z);
    expect(print(-501, 32)).toBeTruthy();
    expect(print(14076, -75)).not.toEqual(print(14112, -72));
    expect(print(14080, -64)).toBeNull();
    expect(print(14080, -72)).toBeNull();
    expect(ground.sample(16500, 0)).toBeNull();
    expect(stepCue(map, 14080, -64, true)).toBe('stepWood');
    expect(stepCue(map, 14076, -72, false)).toBe('bareWet');
    expect(stepCue(map, 14124, -64, true)).toBe('stepStone');
    expect(stepCue(map, -880, 114, false)).toBe('bareGrass');
    expect(ground.height(14080, -64)).toBe(.03);
    expect(ground.height(14112, -64)).toBe(2);
    expect(Math.tan(ground.tilt(14112, -64))).toBeCloseTo(1 / 6);
  });

  it('从不同镜头角度经投影再反查真实坡面和桥板', () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, .1, 300);
    const ray = new THREE.Raycaster();
    for (const [x, z] of [[14080,-64],[14103,-65],[14112,-70],[14122,-75],[-890,0]]) {
      for (let angle = 0; angle < 6.28; angle += .3) for (const dist of [8, 28, 60]) {
        const p = new THREE.Vector3(x, ground.height(x,z), z);
        camera.position.set(x + dist*Math.cos(angle), 1 + dist*.76, z + dist*Math.sin(angle));
        camera.lookAt(p.clone().addScalar(.5)); camera.updateMatrixWorld();
        const screen = p.clone().project(camera);
        ray.setFromCamera(new THREE.Vector2(screen.x, screen.y), camera);
        const hit = ground.pick(ray.ray);
        expect(hit?.x).toBeCloseTo(x, 6);
        expect(hit?.z).toBeCloseTo(z, 6);
      }
    }
    expect(ground.pick(new THREE.Ray(new THREE.Vector3(17000,1,0),new THREE.Vector3(0,-1,0)))).toBeNull();
  });

  it('预警覆盖坡面且释放时移除', () => {
    const scene = new THREE.Scene(), fx = new BossTelegraphs(scene, ground);
    fx.set(2, { skill: 'slam', x: 14112, z: -42, yaw: 1, resolvesAt: 2000 });
    const mesh = scene.children[0] as THREE.Mesh;
    const a = mesh.geometry.getAttribute('position');
    for (let i = 0; i < a.count; i++) {
      const vertex = mesh.localToWorld(new THREE.Vector3().fromBufferAttribute(a, i));
      expect(vertex.y).toBeCloseTo(ground.height(vertex.x, vertex.z) + .065);
    }
    fx.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
