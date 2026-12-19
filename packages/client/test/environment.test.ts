import * as THREE from 'three';
import { describe, it, expect, vi } from 'vitest';
import { parseSpace } from '@mmo/shared';
import example from '../../../docs/space.example.json';
import settings from '../../../docs/shore.example.json';
import { configuredEnvironment } from '../config/world-extension/environmentConfig';
import { FrameFinish } from '../src/world-extension/frameFinish';
import { Grove } from '../src/world-extension/grove';
import { daylight, shore } from '../src/world-extension/shore';
import { spaceSurface } from '../src/world-extension/spaceSurface';

const space = parseSpace(JSON.stringify(example));
const spec = configuredEnvironment(JSON.stringify(settings), true)!;
const near = { x: 14074, z: -64 };
const away = { x: -800, z: -100 };

describe('环境边界', () => {
  it('只接受空间世界已登记的数据，不接收扩展路径或额外属性', () => {
    expect(configuredEnvironment(undefined, true)).toBeNull();
    expect(() => configuredEnvironment(JSON.stringify(spec), false)).toThrow();
    for (const bad of [{ hour: 24 }, { hour: -1 }, { revision: 3 }, { provider: 'file' }, { script: 'abc' },
      { finish: 1 }, { daySeconds: 1 }, { daySeconds: 1.5 }, { daySeconds: 99999 }, { ambience: null }]) {
      expect(() => configuredEnvironment(JSON.stringify({ ...spec, ...bad }), true)).toThrow();
    }
    expect(() => configuredEnvironment('', true)).toThrow();
    expect(() => configuredEnvironment(' '.repeat(2049), true)).toThrow();
  });

  it('按同一时钟切换太阳、夜雾、桥灯及区域音景，关闭环境声保留主题', () => {
    const config = { ...spec, daySeconds: 120, foliage: false };
    const env = shore(config)(space);
    const lamp = env.group.children.find(n => n instanceof THREE.PointLight) as THREE.PointLight;
    env.update(near, 0, false);
    expect(env.soundscape!(near)).toEqual({ theme: 'valley', backdrop: 'birds', nearby: 'river' });
    expect(env.soundscape!(away).nearby).toBeUndefined();
    const power = env.light.sunPower, sky = env.light.sky.clone();
    expect(lamp.intensity).toBe(0);
    env.update(near, 60, true);
    expect(env.light.sunPower).toBeLessThan(power);
    expect(env.light.sky.equals(sky)).toBe(false);
    expect(env.soundscape!(near).backdrop).toBe('forest');
    expect(lamp.intensity).toBeGreaterThan(0);
    expect(daylight(config, 121)).toEqual(daylight(config, 1));
    expect(daylight(spec, 100)).toEqual(daylight(spec, 1));
    env.dispose();
    expect(env.group.children).toHaveLength(0);
    const mute = shore({ ...config, ambience: false, finish: false })(space);
    expect(mute.soundscape!(near)).toEqual({ theme: 'valley' });
    expect(mute.vignette).toBe(0);
    mute.dispose();
  });

  it('淡水覆盖河底，逐次释放几何与材质，保留宿主贴图', () => {
    const grass = new THREE.Texture();
    const shared = vi.spyOn(grass, 'dispose');
    const material = { grass, wood: grass, stone: grass, dirt: grass };
    for (let i = 0; i < 10; i++) {
      const floor = spaceSurface(space, material);
      const water = (floor.group.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[])
        .filter(o => o.material.transparent);
      expect(water).toHaveLength(space.blocks.filter(b => b.kind === 'water').length);
      const disposed = vi.fn();
      for (const mesh of water) {
        expect(mesh.material.depthWrite).toBe(false);
        mesh.geometry.addEventListener('dispose', disposed);
        mesh.material.addEventListener('dispose', disposed);
      }
      floor.dispose();
      expect(disposed).toHaveBeenCalledTimes(2 * water.length);
    }
    expect(shared).not.toHaveBeenCalled();
  });

  it('退出前已经离开区块，迟到的结果不得重挂或二次释放', async () => {
    const releases = vi.fn(), signals: AbortSignal[] = [];
    let resolve!: () => void;
    const wait = new Promise<void>(done => { resolve = done; });
    const grove = new Grove(space, async (_name, signal) => {
      signals.push(signal);
      await wait;
      return { models: new Map(), dispose: releases };
    });
    grove.update(near, false);
    grove.update(away, true);
    grove.dispose();
    resolve();
    await new Promise(r => setTimeout(r, 0));
    grove.update(near, false);
    grove.dispose();
    expect(grove.group.children).toHaveLength(0);
    expect(signals.every(x => x.aborted)).toBe(true);
    expect(releases).toHaveBeenCalledTimes(3);
  });

  it('跨区块只销毁实例，退出才释放源资源，低画质收缩到九格', async () => {
    const geometry = new THREE.BoxGeometry();
    const material = new THREE.MeshStandardMaterial();
    const variant = { parts: [{ geometry, material, castsShadow: false }] };
    const dispose = vi.fn();
    const grove = new Grove(space, async () => ({
      models: new Map([['Grass_Common_Short', variant]]), dispose,
    }));
    const step = async (at: typeof near, reduced: boolean) => {
      for (let i = 0; i < 16; i++) grove.update(at, reduced);
      await new Promise(r => setTimeout(r, 0));
    };
    await step(near, false);
    expect(grove.group.children).toHaveLength(43);
    const mesh = grove.group.getObjectByProperty('isInstancedMesh', true) as THREE.InstancedMesh;
    const dropped = vi.spyOn(mesh, 'dispose');
    await step(away, true);
    expect(grove.group.children).toHaveLength(27);
    expect(dropped).toHaveBeenCalledOnce();
    expect(dispose).not.toHaveBeenCalled();
    grove.dispose();
    expect(dispose).toHaveBeenCalledTimes(3);
    geometry.dispose();
    material.dispose();
  });

  it('全屏通道使用实际缓冲区，异常恢复目标，离屏嵌套不提交到屏幕', () => {
    let current: THREE.WebGLRenderTarget | null = null;
    const seen: (THREE.WebGLRenderTarget | null)[] = [];
    const render = vi.fn(() => { seen.push(current); });
    const renderer = {
      getDrawingBufferSize: () => new THREE.Vector2(1220, 900),
      getRenderTarget: () => current,
      setRenderTarget: (t: typeof current) => { current = t; },
      render,
    } as unknown as THREE.WebGLRenderer;
    const pass = new FrameFinish(), camera = new THREE.PerspectiveCamera();
    const draw = () => pass.draw(renderer, new THREE.Scene(), camera, .25);
    draw();
    expect(seen[0]).toMatchObject({ width: 1220, height: 900 });
    expect(seen[1]).toBeNull();
    const released = vi.spyOn(seen[0]!, 'dispose');
    render.mockImplementationOnce(() => { throw new Error('draw'); });
    expect(draw).toThrow('draw');
    expect(current).toBeNull();
    current = new THREE.WebGLRenderTarget();
    draw();
    expect(seen).toHaveLength(3);
    expect(seen[2]).toBe(current);
    pass.dispose();
    expect(released).toHaveBeenCalledOnce();
    current.dispose();
  });
});
