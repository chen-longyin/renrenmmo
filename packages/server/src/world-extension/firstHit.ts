import type { CharacterState } from '../characters';

/** 以在线角色实例去重。重连后的持久去重仍由日志事务负责。 */
export function firstHitRecorder(
  snapshot: (id: number) => CharacterState | undefined,
  record: (characterId: number, state: CharacterState) => void,
) {
  const recorded = new WeakSet<object>();
  return (player: { id: number; characterId: number }): void => {
    if (recorded.has(player)) return;
    const state = snapshot(player.id);
    if (!state) return;
    record(player.characterId, state);
    recorded.add(player);
  };
}
