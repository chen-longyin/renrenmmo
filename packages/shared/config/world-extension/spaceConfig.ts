// 仅在 Node（服务端、机器人、构建工具）使用。不要从浏览器的 shared 入口导出。
import { createHash } from 'node:crypto';
import { parseSpace, type Space } from '../../src/world-extension/space';
import type { WorldManifest } from '../../src/world-extension/worldRegistry';

// The complete descriptor is embedded in the client. Digest verification alone cannot
// protect a descriptor with accidental private fields and a freshly computed digest.
function fields<T extends object>(data: T, names: readonly (keyof T)[]): void {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).some(key => !names.includes(key as keyof T)))
    throw new Error('Unexpected MMO_SPACE fields');
}

function checkPublicSpace(space: Space): void {
  fields(space, ['bounds', 'display', 'scenery', 'slope', 'blocks', 'places', 'geometry',
    'encounters', 'skillPolicy', 'journal']);
  const rect = ['x', 'z', 'w', 'd'] as const;
  for (const bounds of [space.bounds, space.display, space.scenery]) fields(bounds, rect);
  fields(space.slope, ['start', 'end', 'rise']);
  for (const block of space.blocks) fields(block, [...rect, 'kind']);
  for (const place of space.places) fields(place, ['id', 'label', 'spawn', 'x', 'z']);
  if (space.encounters === undefined) return;
  if (!Array.isArray(space.encounters) || space.encounters.length > 64) throw new Error('Invalid encounter budget');
  for (const row of space.encounters) {
    fields(row, ['place', 'kind', 'level']);
    if (typeof row.place !== 'string' || typeof row.kind !== 'string' || !Number.isSafeInteger(row.level))
      throw new Error('Invalid encounter descriptor');
  }
}

export function configuredSpace(m: WorldManifest, json?: string) {
  if (!m.required.includes('space')) {
    if (json !== undefined) throw new Error('Unexpected MMO_SPACE');
    return;
  }
  if (!json || !m.required.includes('wide')) throw new Error('Space requires MMO_SPACE and wide snapshots');
  const space = parseSpace(json);
  checkPublicSpace(space);
  if (m.required.includes('encounters') !== (space.encounters !== undefined))
    throw new Error('World encounter capability mismatch');
  if (m.required.includes('blade-v1') !== (space.skillPolicy === 'blade-v1'))
    throw new Error('World skill policy mismatch');
  if (m.required.includes('first-hit-v1') !== (space.journal === 'first-hit-v1'))
    throw new Error('World journal capability mismatch');
  if (m.required.includes('geometry-v1') !== !!space.geometry)
    throw new Error('World geometry capability mismatch');
  const digest = createHash('sha256').update(JSON.stringify([m.revision, m.seed, space])).digest('hex');
  if (m.digest !== digest) throw new Error('Space digest mismatch');
  return space;
}
