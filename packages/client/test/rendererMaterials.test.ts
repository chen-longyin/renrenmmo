import { MeshBasicMaterial, Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { trackRendererMaterials } from '../src/rendererMaterials';

// Emulate the r187 program listener, using real Three material disposal events.
function context() {
  const active = new Map<unknown, object>();
  const dispose = vi.fn(() => active.clear());
  const renderer = {
    properties: {
      has: (key: unknown) => active.has(key),
      get(key: unknown) {
        if (!active.has(key)) {
          active.set(key, {});
          if (key instanceof MeshBasicMaterial) {
            const release = () => {
              key.removeEventListener('dispose', release);
              active.delete(key);
            };
            key.addEventListener('dispose', release);
          }
        }
        return active.get(key);
      },
      remove: (key: unknown) => { active.delete(key); },
      update: vi.fn(), dispose: vi.fn(),
    },
    dispose: () => { dispose(); },
  };
  trackRendererMaterials(renderer);
  return { renderer, dispose, use: renderer.properties.get, has: renderer.properties.has };
}

describe('renderer material ownership', () => {
  it('releases a cached material once per context without destroying its texture', () => {
    const map = new Texture();
    const material = new MeshBasicMaterial({ map });
    const onDispose = vi.fn(), onTexture = vi.fn();
    material.addEventListener('dispose', onDispose);
    map.addEventListener('dispose', onTexture);
    for (let round = 1; round <= 30; round++) {
      const { use, renderer, dispose } = context();
      use(map);
      expect(use(material)).toBe(use(material));
      renderer.dispose();
      renderer.dispose();
      expect(dispose).toHaveBeenCalledTimes(1);
      expect(onDispose).toHaveBeenCalledTimes(round);
      expect(material.map).toBe(map);
    }
    expect(onTexture).not.toHaveBeenCalled();
  });

  it.each([true, false])('keeps shared programs live until the last owner exits (preview first %s)', first => {
    const world = context(), preview = context();
    const [a, b] = first ? [preview, world] : [world, preview];
    const shared = new MeshBasicMaterial();
    const unique = new MeshBasicMaterial();
    const release = vi.fn(), ownRelease = vi.fn();
    shared.addEventListener('dispose', release);
    unique.addEventListener('dispose', ownRelease);
    a.use(shared);
    a.use(unique);
    const program = b.use(shared);
    a.renderer.dispose();
    expect(ownRelease).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    expect(b.use(shared)).toBe(program);
    b.renderer.dispose();
    expect(release).toHaveBeenCalledOnce();
  });

  it('respects early disposal and reuse of an effect in the same context', () => {
    const { renderer, use, has } = context();
    const effect = new MeshBasicMaterial(), retired = new MeshBasicMaterial();
    const removed = vi.fn(), reused = vi.fn();
    retired.addEventListener('dispose', removed);
    effect.addEventListener('dispose', reused);
    use(retired);
    use(effect);
    retired.dispose();
    effect.dispose();
    expect(has(effect)).toBe(false);
    use(effect);
    renderer.dispose();
    expect(removed).toHaveBeenCalledOnce();
    expect(reused).toHaveBeenCalledTimes(2);
  });
});
