import { isAbsolute, resolve } from 'node:path';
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
  const modulePath = env.MMO_CLIENT_MODULE;
  if (!!modulePath !== !!space?.geometry || (modulePath && (!isAbsolute(modulePath) || environment)))
    throw new Error('Expected a single matching build-time world renderer');

  return {
    resolve: modulePath ? {
      dedupe: ['three'],
      alias: [
        { find: './noRenderer', replacement: modulePath },
        { find: './vendor/three.module.js', replacement: resolve('node_modules/three/build/three.module.js') },
      ],
    } : undefined,
    define: {
      'import.meta.env.WORLD_GEOMETRY': JSON.stringify(!!modulePath),
      __MMO_THEME__: JSON.stringify(configuredTheme(env.MMO_THEME, !!binding)),
      'import.meta.env.WORLD_AVATAR': JSON.stringify(avatar),
      'import.meta.env.WORLD_ENVIRONMENT': JSON.stringify(environment),
      'import.meta.env.WORLD_ENTRY': JSON.stringify(binding ? { binding, snapshot, space, seed: manifest.seed, label: manifest.label } : null),
    },
  };
}
