import type { Pool } from 'pg';
import { generateMap, selectWorld, spatialMap } from '@mmo/shared';
import { configuredSpace } from '../../../shared/config/world-extension/spaceConfig';
import { createPool, migrate } from '../db';
import { errorText } from '../errors';
import { loadGeometry } from './geometry';
import { contentFor } from './worldContent';
import { WorldJournal } from './worldJournal';
import {
  checkStorage, registerStorage, storeId, storeOwner, validateRecipe, WorldLeases,
} from './worldStorage';

/** 保持校验顺序。命名世界先验证账号目录和独占租约，再迁移角色，最后登记绑定。 */
export async function openWorld(seed: number, pool: Pool) {
  const { binding, manifest, snapshot } = selectWorld(process.env.MMO_WORLDS, process.env.MMO_WORLD, seed);
  const directoryUrl = process.env.MMO_DIRECTORY_URL;
  if (!!binding !== !!directoryUrl) throw new Error('Named worlds require a dedicated MMO_DIRECTORY_URL');
  const space = configuredSpace(manifest, process.env.MMO_SPACE);
  const map = space ? spatialMap(manifest.seed, space) : { ...generateMap(manifest.seed), snapshot };
  const extension = space?.geometry ? await loadGeometry(space) : undefined;
  const content = contentFor(map);
  const identity = directoryUrl ? createPool(directoryUrl) : undefined;
  let leases: WorldLeases | undefined;
  let namespace: string | undefined;
  let directoryId: string | undefined;
  if (identity) {
    if (!space) validateRecipe(manifest);
    await migrate(identity, undefined, { kind: 'directory' });
    leases = await WorldLeases.open(identity, pool, manifest.id + '/' + manifest.instance, err => {
      console.error('[world] Lost exclusive storage connection', errorText(err));
      process.exit(1);
    });
    await checkStorage(identity, manifest, pool);
    directoryId = await storeId(identity);
  }
  const scope = directoryId ? { kind: 'world' as const, owner: storeOwner(manifest, directoryId) } : undefined;
  const migrated = await migrate(pool, map, scope).catch((err: unknown) => {
    throw new Error(`PostgreSQL 初始化失败：${errorText(err)}`, { cause: err });
  });
  if (migrated.length > 0) console.log(`[db] 执行了迁移：${migrated.join(', ')}`);
  if (identity) {
    const uid = await storeId(pool);
    await registerStorage(identity, manifest, uid);
    namespace = 'mmo:' + uid + ':' + binding + ':';
  }
  const journal = space?.journal && scope ? new WorldJournal(pool, scope.owner) : undefined;
  return { binding, snapshot, manifest, space, map, extension, content, identity,
    leases, namespace, directoryId, journal };
}
