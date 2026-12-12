import { describe, expect, it } from 'vitest';
import {
  contractBoardPosition, defaultAppearance, emptyMap, questSnapshot, readQuestState,
  refreshContractBoard, TICK_MS, totalXpForLevel,
} from '@mmo/shared';
import type { QuestState, ServerMsg } from '@mmo/shared';
import type { CharacterState } from '../src/characters';
import { World } from '../src/world';

class Conn {
  readonly messages: ServerMsg[] = [];
  send(message: ServerMsg): void { this.messages.push(message); }
}

const characterId = 900002;
const map = emptyMap(256);
const board = contractBoardPosition(map.size, 'stonewatch');
const profile = (quests = readQuestState(undefined, 15)) => ({
  characterId, faction: 'stonewatch' as const, appearance: defaultAppearance('male'),
  xp: totalXpForLevel(15), quests,
});

describe('委托去重与旧档兼容', () => {
  it('进入世界修复并保存未接的重复委托，拒绝旧编号；击杀只推进对应的新任务', () => {
    const saves: CharacterState[] = [], conn = new Conn();
    const world = new World(map, () => .99, {
      save(_id, state) { saves.push(state); },
      transfer(_id, _state, _change, confirm) { confirm('test', 0); },
    });
    const id = world.join('委托验证', conn, 0, board, undefined, {}, null, profile());
    const quests = world.getPlayer(id)!.quests;
    expect(saves.at(-1)?.quests).toEqual(quests);
    const offers = questSnapshot(quests, characterId).offers;
    expect(conn.messages.filter(m => m.t === 'quests').at(-1)).toMatchObject({ state: { offers } });
    expect(offers[0].target).toBe('ghost');
    expect(offers[1].target).not.toBe('ghost');
    expect(world.contract(id, 'accept', 2)).toBe(false);
    expect(world.contract(id, 'accept', offers[0].id)).toBe(true);
    expect(world.contract(id, 'accept', offers[0].id)).toBe(false);
    expect(world.contract(id, 'accept', offers[1].id)).toBe(true);

    const saved = world.getPlayer(id)!.quests;
    const battle = new World(map, () => .99);
    const monster = battle.spawnMonster(80.5, 80.5, 'ghost', 13);
    const player = battle.join('讨伐验证', new Conn(), 0, { x: 81.5, z: 80.5 }, undefined, {}, 'blade_5', profile(saved));
    battle.setTarget(player, monster);
    for (let now = TICK_MS; now <= 10_000 && !battle.getMonster(monster)!.dead; now += TICK_MS) battle.tick(now);
    expect(battle.getMonster(monster)!.dead).toBe(true);
    expect(battle.getPlayer(player)!.quests.active.map(p => p.count)).toEqual([1, 0]);
    expect(questSnapshot(battle.getPlayer(player)!.quests, characterId).offers.slice(0, 2)).toEqual(offers.slice(0, 2));
  });

  it.each([{ characterId, slots: [0, 1] }, { characterId: 900048, slots: [2, 3] }])(
    '领取入口也拒绝重复内容（角色 $characterId）', ({ characterId: owner, slots }) => {
      const world = new World(map), original = readQuestState(undefined, 15);
      const id = world.join('领取校验', new Conn(), 0, board, undefined, {}, null, { ...profile(original), characterId: owner });
      // 模拟未经进入世界修复的历史内存状态，独立验证领取入口的校验。
      const players = (world as unknown as { players: Map<number, { quests: QuestState }> }).players;
      players.get(id)!.quests = original;
      expect(world.contract(id, 'accept', slots[0] + 1)).toBe(true);
      expect(world.contract(id, 'accept', slots[1] + 1)).toBe(false);
      expect(world.getPlayer(id)!.quests.active).toHaveLength(1);
    },
  );

  it.each(['abandon', 'turnIn'] as const)('旧重复任务 %s 后只更换空栏，保留另一份的进度与奖励', action => {
    const quests = readQuestState({ active: [
      { slot: 0, offerId: 1, count: 18 }, { slot: 1, offerId: 2, count: 7 },
    ] }, 15);
    const original = questSnapshot(quests, characterId).offers;
    const world = new World(map), conn = new Conn();
    const id = world.join('旧委托', conn, 0, board, undefined, {}, null, profile(quests));
    expect(world.getPlayer(id)!.quests.active).toEqual(quests.active);
    expect(questSnapshot(world.getPlayer(id)!.quests, characterId).offers.slice(0, 2)).toEqual(original.slice(0, 2));
    expect(world.contract(id, action, 1)).toBe(true);
    const after = world.getPlayer(id)!;
    const offers = questSnapshot(after.quests, characterId).offers;
    expect(after.quests.active).toEqual([{ slot: 1, offerId: 2, count: 7, legacyReward: true }]);
    expect(original[1].xp).toBe(594);
    expect(offers[1]).toEqual(original[1]);
    expect(offers[0].target).not.toBe(offers[1].target);
    expect(world.contract(id, 'accept', 1)).toBe(false);
    expect(after.xp).toBe(totalXpForLevel(15) + (action === 'turnIn' ? original[0].xp : 0));
    expect(after.items.gold ?? 0).toBe(action === 'turnIn' ? original[0].gold : 0);
    world.reconnect(id, new Conn(), 100);
    expect(world.getPlayer(id)!.quests).toEqual(after.quests);
    world.leave(id);
    const rejoined = world.join('旧委托', new Conn(), 200, board, undefined, after.items, after.weapon,
      { ...profile(readQuestState(JSON.parse(JSON.stringify(after.quests)), 15)), xp: after.xp });
    expect(world.getPlayer(rejoined)!.quests).toEqual(after.quests);
  });

  it('旧档两份已完成委托仍各自领取一次原有奖励', () => {
    const quests = readQuestState({ active: [
      { slot: 0, offerId: 1, count: 18 }, { slot: 1, offerId: 2, count: 18 },
    ] }, 15);
    const world = new World(map);
    const id = world.join('旧奖励', new Conn(), 0, board, undefined, {}, null, profile(quests));
    expect(world.contract(id, 'turnIn', 1)).toBe(true);
    expect(world.contract(id, 'turnIn', 2)).toBe(true);
    expect(world.contract(id, 'turnIn', 1)).toBe(false);
    expect(world.contract(id, 'turnIn', 2)).toBe(false);
    expect(world.getPlayer(id)).toMatchObject({
      xp: totalXpForLevel(15) + 1188, items: { gold: 120, battle_sigil: 6 }, quests: { active: [] },
    });
    const offers = questSnapshot(world.getPlayer(id)!.quests, characterId).offers;
    expect(offers[0].target).not.toBe(offers[1].target);
  });

  it.each([false, true])('完成补给时保留备用讨伐目标，刷新后也不重复（升级：%s）', levelUp => {
    const quests = readQuestState(undefined, 15);
    refreshContractBoard(quests, characterId);
    expect(quests.contractVariants[1]).toBe(1);
    const before = questSnapshot(quests, characterId).offers, hunt = before[1], supply = before[4];
    quests.active.push({ slot: 1, offerId: hunt.id, count: 7 });
    const world = new World(map);
    const id = world.join('固定目标', new Conn(), 0, board, undefined, { [supply.item!]: supply.required }, null,
      { ...profile(quests), xp: levelUp ? totalXpForLevel(16) - 1 : totalXpForLevel(15) });
    expect(world.contract(id, 'accept', supply.id)).toBe(true);
    expect(world.contract(id, 'turnIn', supply.id)).toBe(true);
    const after = world.getPlayer(id)!, offers = questSnapshot(after.quests, characterId).offers;
    expect(offers[1]).toEqual(hunt);
    expect(offers[0].target).not.toBe(hunt.target);
    expect([...offers[2].sites!].sort()).not.toEqual([...offers[3].sites!].sort());
    expect(after.quests.active).toEqual([{ slot: 1, offerId: hunt.id, count: 7 }]);
    expect(after.quests.contractRevisions[4]).toBe(1);
    expect(after.quests.contractLevels[4]).toBe(levelUp ? 16 : 15);
    if (!levelUp) expect(offers.slice(0, 4)).toEqual(before.slice(0, 4));
  });
});
