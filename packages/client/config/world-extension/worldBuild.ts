import { selectWorld } from '../../../shared/src/world-extension/worldRegistry.ts';

/** 保持部署侧校验独立。未选择外部渲染器时不改宿主的模块解析。 */
export function worldBuild(env: NodeJS.ProcessEnv) {
  const { binding, manifest } = selectWorld(env.MMO_WORLDS, env.MMO_WORLD);

  return {
    define: {
      'import.meta.env.WORLD_ENTRY': JSON.stringify(binding ? { binding, seed: manifest.seed, label: manifest.label } : null),
    },
  };
}
