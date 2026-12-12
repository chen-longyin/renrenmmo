import { describe, expect, it } from 'vitest';
import {
  contractObjective, MAX_CONTRACT_REVISION, MAX_LEVEL, questSnapshot, readQuestState, refreshContractBoard,
} from '../src/index';
import type { QuestState } from '../src/index';

function expectDistinct(state: QuestState, characterId: number): void {
  const offers = questSnapshot(state, characterId).offers;
  expect(contractObjective(offers[0])).not.toBe(contractObjective(offers[1]));
  expect([...offers[2].sites!].sort()).not.toEqual([...offers[3].sites!].sort());
  expect(new Set(offers.map(o => o.id)).size).toBe(5);
}

describe('委托内容去重', () => {
  it('旧档未接的两份游荡幽魂委托只替换冲突栏位，旧编号失效', () => {
    const state = readQuestState(undefined, 15), characterId = 900002;
    const before = questSnapshot(state, characterId).offers;
    for (const offer of before.slice(0, 2)) {
      expect(offer).toMatchObject({ target: 'ghost', required: 18, xp: 66, gold: 60, sigils: 3 });
    }
    expect(refreshContractBoard(state, characterId)).toBe(true);
    const after = questSnapshot(state, characterId).offers;
    expectDistinct(state, characterId);
    expect(after[0]).toEqual(before[0]);
    expect(after[1].id).not.toBe(before[1].id);
    expect(after.slice(2)).toEqual(before.slice(2));
    const fixed = JSON.stringify(state);
    expect(refreshContractBoard(state, characterId)).toBe(false);
    expect(JSON.stringify(state)).toBe(fixed);
  });

  it('同一种讨伐目标不因难度不同变成另一任务；巡查地点不按顺序区分', () => {
    const offers = questSnapshot(readQuestState(undefined, 15), 900048).offers;
    expect(offers[2].sites).not.toEqual(offers[3].sites);
    expect(contractObjective(offers[2])).toBe(contractObjective(offers[3]));
    expect(contractObjective(offers[0])).toBe(contractObjective({ ...offers[0], difficulty: 'hard', required: 24 }));
    const state = readQuestState(undefined, 15);
    refreshContractBoard(state, 900048);
    expectDistinct(state, 900048);
  });

  it('全等级、不同角色和混合栏位版本（含上限）都能生成互不重复的委托', () => {
    for (let level = 1; level <= MAX_LEVEL; level++) {
      for (let characterId = 1; characterId <= 30; characterId++) {
        for (const revision of [0, 97, MAX_CONTRACT_REVISION]) {
          const state = readQuestState({
            contractRevisions: [revision, Math.max(0, revision - 3), revision, revision, revision],
            contractLevels: [level, MAX_LEVEL + 1 - level, level, level, level],
          }, level);
          refreshContractBoard(state, characterId);
          expectDistinct(state, characterId);
          expect(state.contractRevisions.every(r => r <= MAX_CONTRACT_REVISION)).toBe(true);
          const saved = JSON.stringify(state);
          expect(refreshContractBoard(state, characterId)).toBe(false);
          expect(JSON.stringify(state)).toBe(saved);
        }
      }
    }
  });

  it('优先保留已接任务，包括旧档已接的两份重复任务及进度', () => {
    for (const slots of [[1], [0, 1]]) {
      const state = readQuestState({ active: slots.map(slot => ({ slot, offerId: slot + 1, count: 7 })) }, 15);
      const before = questSnapshot(state, 900002);
      refreshContractBoard(state, 900002);
      const after = questSnapshot(state, 900002);
      expect(after.active).toEqual(before.active);
      for (const slot of slots) expect(after.offers[slot]).toEqual(before.offers[slot]);
      if (slots.length === 1) expectDistinct(state, 900002);
    }
  });

  it('备用目标随存档固定，其他栏位刷新或等级改变不影响已接任务', () => {
    let state = readQuestState(undefined, 15);
    refreshContractBoard(state, 900002);
    expect(state.contractVariants[1]).toBe(1);
    const accepted = questSnapshot(state, 900002).offers[1];
    state.active.push({ offerId: accepted.id, slot: accepted.slot, count: 7 });
    for (let level = 1; level <= MAX_LEVEL; level++) {
      state.contractRevisions[0]++;
      state.contractLevels[0] = level;
      refreshContractBoard(state, 900002, [0]);
      state = readQuestState(JSON.parse(JSON.stringify(state)), level);
      refreshContractBoard(state, 900002);
      expectDistinct(state, 900002);
      expect(questSnapshot(state, 900002).offers[1]).toEqual(accepted);
      expect(state.active).toEqual([{ offerId: accepted.id, slot: 1, count: 7 }]);
    }
  });

  it('读取与快照隔离备用选择，缺失旧字段时保持原始目标', () => {
    const state = readQuestState({ contractVariants: [1, -1, 3, '1', NaN] }, 15);
    expect(state.contractVariants).toEqual([1, 0, 1, 0, 0]);
    const snapshot = questSnapshot(state, 900002);
    snapshot.contractVariants[0] = 0;
    expect(state.contractVariants[0]).toBe(1);
    expect(readQuestState({}, 15).contractVariants).toEqual([0, 0, 0, 0, 0]);
  });
});
