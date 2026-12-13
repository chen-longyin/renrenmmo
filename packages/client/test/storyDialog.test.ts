import { describe, expect, it } from 'vitest';
import { FACTIONS, questSnapshot, readQuestState, STORY_CONTENT } from '@mmo/shared';
import { storyReview } from '../src/storyDialog';

describe('剧情回顾的解锁范围', () => {
  it.each(FACTIONS)('%s 只能回顾已完成剧情与已发现线索，不提前揭示守军和巨龙', faction => {
    const state = questSnapshot(readQuestState(undefined, 1), 1);
    expect(storyReview(state, faction, 1)).toEqual([]);
    expect(storyReview(state, faction, 0)).not.toContain(STORY_CONTENT[0].clue!.discovery);
    state.storyAccepted = true; state.storyClues = ['patrol'];
    expect(storyReview(state, faction, 0)).toContain(STORY_CONTENT[0].clue!.discovery);
    expect(storyReview(state, faction, 0)).not.toContain(STORY_CONTENT[0].debrief[faction][0]);
    state.storyChapter = 1; state.storyClues = [];
    expect(storyReview(state, faction, 0)).toContain(STORY_CONTENT[0].debrief[faction][0]);
    expect(storyReview(state, faction, 1)).not.toContain(STORY_CONTENT[1].clue!.discovery);
    for (const chapter of [-1, 1.5, 2, 5, 6, 7, 8]) expect(storyReview(state, faction, chapter)).toEqual([]);
    const combined = [0, 1].flatMap(chapter => storyReview(state, faction, chapter)).join();
    expect(combined).not.toMatch(/守军.*牺牲|巨龙.*守护者/);
  });

  it.each(FACTIONS)('%s 回顾第五章时只显示本岸路线，完成后才显示旧哨站记录', faction => {
    const state = questSnapshot(readQuestState({ storyChapter: 4 }, 14), 1);
    const other = faction === 'stonewatch' ? 'tidebound' : 'stonewatch';
    const chapter = STORY_CONTENT[4];
    const lines = storyReview(state, faction, 4);
    expect(lines).toContain(chapter.briefing[faction][0]);
    expect(lines).not.toContain(chapter.briefing[other][0]);
    expect(lines.join('')).not.toMatch(/遗迹|旧哨站/);
    state.storyChapter++;
    expect(storyReview(state, faction, 4)).toContain(chapter.debrief[faction][0]);
  });

  it('旧通关角色能回顾全部章节，回顾不改变状态', () => {
    const state = questSnapshot(readQuestState({ storyChapter: 8 }, 20), 2), original = structuredClone(state);
    for (let chapter = 0; chapter < 8; chapter++) expect(storyReview(state, 'stonewatch', chapter).length).toBeGreaterThan(1);
    expect(storyReview(state, 'stonewatch', 7).join()).toContain('封印的守护者');
    expect(state).toEqual(original);
  });
});
