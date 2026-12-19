import type { ClientMsg, GameMap, RegularMonsterKind } from '@mmo/shared';
import { MONSTERS, MONSTER_AGGRO_RADIUS, MONSTER_SPAWN_SPACING, isWalkable } from '@mmo/shared';

// 未登记的客户端消息默认拒绝。河谷仍使用原版分发和各模块自己的权限检查。
const fieldInputs: ReadonlySet<ClientMsg['t']> = new Set([
  'join', 'chooseCharacter', 'confirmProfession', 'moveTo', 'syncReady', 'ping', 'reload',
  'attack', 'target', 'skill', 'cancelCast', 'changeAppearance', 'use', 'equip', 'unequip',
  'sortBag', 'swapBag', 'chatSend', 'partySync',
]);

export function contentFor(map: GameMap) {
  const valley = !map.space;
  const space = map.space;
  const points: { x: number; z: number; kind: RegularMonsterKind; level: number }[] = [];
  if (space?.encounters !== undefined) {
    const rows = space.encounters;
    if (!Array.isArray(rows) || rows.length > 64) throw new Error('Invalid encounter budget');
    for (const row of rows) {
      if (!row || typeof row.kind !== 'string' || !Object.hasOwn(MONSTERS, row.kind)
          || Object.keys(row).length !== 3) throw new Error('Invalid encounter kind');
      const definition = MONSTERS[row.kind];
      const place = space.places.find(p => p.id === row.place);
      if (!place || !isWalkable(map, place.x, place.z) || !Number.isInteger(row.level)
          || row.level < definition.minLevel || row.level > definition.maxLevel)
        throw new Error('Invalid encounter site or level');
      const distance = (p: { x: number; z: number }) => Math.hypot(place.x - p.x, place.z - p.z);
      if (space.places.some(p => p.spawn && distance(p) < MONSTER_AGGRO_RADIUS + 2)
          || points.some(p => distance(p) < MONSTER_SPAWN_SPACING)) throw new Error('Unsafe encounter spacing');
      points.push({ x: place.x, z: place.z, kind: row.kind, level: row.level });
    }
  }
  return { valley, points, accepts: (tag: ClientMsg['t']) => valley || fieldInputs.has(tag) };
}
