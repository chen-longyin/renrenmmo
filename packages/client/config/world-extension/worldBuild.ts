import { configuredTheme } from './themeConfig.ts';
import { configuredAvatar } from './avatarConfig.ts';
import { configuredEnvironment } from './environmentConfig.ts';
import { configuredSpace } from '../../../shared/config/world-extension/spaceConfig.ts';
import { selectWorld } from '../../../shared/src/world-extension/worldRegistry.ts';

/** 保持部署侧校验独立。未选择外部渲染器时不改宿主的模块解析。 */
export function worldBuild(env: NodeJS.ProcessEnv) {
  const { binding, manifest, snapshot } = selectWorld(env.MMO_WORLDS, env.MMO_WORLD);
  const space = configuredSpace(manifest, env.MMO_SPACE);
  const environment = configuredEnvironment(env.MMO_ENVIRONMENT, !!space);
  const avatar = configuredAvatar(env.MMO_AVATAR, !!binding);

  return {
    define: {
      __MMO_THEME__: JSON.stringify(configuredTheme(env.MMO_THEME, !!binding)),
      'import.meta.env.WORLD_AVATAR': JSON.stringify(avatar),
      'import.meta.env.WORLD_ENVIRONMENT': JSON.stringify(environment),
      'import.meta.env.WORLD_ENTRY': JSON.stringify(binding ? { binding, snapshot, space, seed: manifest.seed, label: manifest.label } : null),
    },
  };
}
