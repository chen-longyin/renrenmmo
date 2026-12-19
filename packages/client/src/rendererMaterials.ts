import type { Material, WebGLRenderer } from 'three';

// Three r187 drops its properties map on renderer.dispose(), but a material still
// holds that renderer's program disposal listener until Material.dispose().
// A preview and the world may use the same material at the same time.
const users = new WeakMap<Material, number>();

/** Track only materials actually requested by this context, including objects that
 * already left the scene. Never keep a transient material alive until logout. */
export function trackRendererMaterials(renderer: Pick<WebGLRenderer, 'properties' | 'dispose'>): void {
  const properties = renderer.properties;
  const get = properties.get;
  const seen = new WeakSet<Material>();
  const refs = new Set<WeakRef<Material>>();
  const collected = new FinalizationRegistry<WeakRef<Material>>(ref => refs.delete(ref));
  properties.get = object => {
    const material = object as Material;
    if (material.isMaterial && !seen.has(material)) {
      seen.add(material);
      users.set(material, (users.get(material) ?? 0) + 1);
      const ref = new WeakRef(material);
      refs.add(ref);
      collected.register(material, ref, ref);
    }
    return get.call(properties, object);
  };

  const dispose = renderer.dispose;
  let closed = false;
  renderer.dispose = () => {
    if (closed) return;
    closed = true;
    properties.get = get;
    try {
      for (const ref of refs) {
        collected.unregister(ref);
        const material = ref.deref();
        if (!material) continue;
        const remaining = users.get(material)! - 1;
        if (remaining) {
          users.set(material, remaining);
          continue;
        }
        users.delete(material);
        // Explicit disposal (e.g. a transient effect) already removed the entry.
        // Keep CPU assets, textures and geometry reusable on the next login.
        if (properties.has(material)) material.dispose();
      }
    } finally {
      refs.clear();
      dispose.call(renderer);
    }
  };
}
