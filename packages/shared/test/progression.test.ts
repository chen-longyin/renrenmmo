import { describe, expect, it } from 'vitest';
import {
  contractOffer, levelDamage, levelForXp, MAX_LEVEL, MAX_TOTAL_XP, MONSTERS, playerMaxHp,
  questSnapshot, readQuestState, REGULAR_MONSTER_KINDS, totalXpForLevel, xpForNextLevel,
} from '../src/index';

describe('等级成长', () => {
  it('20 级旧档经验不变，30 级累计经验为 95700', () => {
    expect(xpForNextLevel(1)).toBe(500);
    expect(xpForNextLevel(19)).toBe(4_100);
    expect(xpForNextLevel(MAX_LEVEL)).toBe(0);
    expect(totalXpForLevel(MAX_LEVEL)).toBe(MAX_TOTAL_XP);
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(499)).toBe(1);
    expect(levelForXp(500)).toBe(2);
    expect(totalXpForLevel(20)).toBe(43_700);
    expect(totalXpForLevel(25)).toBe(67_200);
    expect(levelForXp(MAX_TOTAL_XP - 1)).toBe(29);
    expect(levelForXp(MAX_TOTAL_XP)).toBe(MAX_LEVEL);
  });

  it('生命和伤害按每级 1.8% 成长并在 30 级封顶', () => {
    expect(playerMaxHp(1)).toBe(100);
    expect(playerMaxHp(20)).toBe(134);
    expect(playerMaxHp(999)).toBe(152);
    expect(levelDamage(10, 1)).toBe(10);
    expect(levelDamage(10, 20)).toBe(13);
    expect(levelDamage(10, 30)).toBe(15);
  });
});

describe('委托生成与存档清洗', () => {
  it('五个栏位固定为两份讨伐、两份巡查和一份补给，同一存档不会随时间变化', () => {
    const state = readQuestState(undefined, 8);
    const first = questSnapshot(state, 42);
    const second = questSnapshot(state, 42);
    expect(second).toEqual(first);
    expect(first.offers.map((offer) => offer.kind)).toEqual(['hunt', 'hunt', 'patrol', 'patrol', 'supply']);
    expect(new Set(first.offers.map((offer) => offer.id)).size).toBe(5);
    for (const offer of first.offers) expect(offer.xp).toBeGreaterThan(0);
  });

  it('只保留匹配当前栏位版本的三份有效进度', () => {
    const value = {
      rewardVersion: 1, storyChapter: 999,
      storyCount: 999,
      contractRevisions: [2, 0, 0, 0, 0],
      contractLevels: [8, 8, 8, 8, 8],
      active: [
        { offerId: 11, slot: 0, count: 999 },
        { offerId: 2, slot: 1, count: 4 },
        { offerId: 3, slot: 2, count: 2, visited: ['forest', 'unknown', 'forest'] },
        { offerId: 4, slot: 3, count: 1 },
      ],
    };
    const state = readQuestState(value, 8);
    expect(state.storyChapter).toBe(8);
    expect(state.storyCount).toBe(0);
    expect(state.active).toEqual([
      { offerId: 11, slot: 0, count: 999 },
      { offerId: 2, slot: 1, count: 4 },
      { offerId: 3, slot: 2, count: 2, visited: ['forest'] },
    ]);
  });

  it('讨伐目标总是取已定义的普通生态，等级区间覆盖 1 到 20', () => {
    for (let level = 1; level <= MAX_LEVEL; level++) {
      const offer = contractOffer(7, 0, level, level);
      expect(offer.target && REGULAR_MONSTER_KINDS.includes(offer.target)).toBe(true);
    }
    expect(Math.min(...REGULAR_MONSTER_KINDS.map((kind) => MONSTERS[kind].minLevel))).toBe(1);
    expect(Math.max(...REGULAR_MONSTER_KINDS.map((kind) => MONSTERS[kind].maxLevel))).toBe(20);
  });
});
