import { expect, it, vi } from 'vitest';
import type { MilitaryStatus } from '@mmo/shared';
import { Game } from '../src/game';

it('目标栏在未授衔、首次授衔和等级差变化时更新预计军功，保留功勋称号', () => {
  const game: Game = Object.create(Game.prototype);
  const view = {
    characterLevel: 1, setLevel(level: number) { this.characterLevel = level; },
    setMilitary: vi.fn(), setMaxHp: vi.fn(),
  };
  const target = { kind: 'player', faction: 'tidebound', view };
  const setTargetHonor = vi.fn();
  const military = {
    rank: undefined as number | undefined, setPlayer: vi.fn(),
    update(status: MilitaryStatus) { this.rank = status.rank; },
  };
  Object.assign(game, {
    selfId: 1, selfFaction: 'stonewatch', selfClass: 'adventurer', selectedId: 2,
    remotes: new Map([[2, target]]), military,
    relics: { level: 1, panel: { levelChanged: vi.fn() } }, interactions: { progression: vi.fn() },
    hud: { characterLevel: 1, setTargetHonor, setRank: vi.fn(), setTargetHp: vi.fn(), setProgression: vi.fn(), setHp: vi.fn() },
  });
  const refresh = () => game.handleMessage({ t: 'honor', id: 2, title: '护村勇士' });
  const status: MilitaryStatus = { total: 2, combat: 0, rank: 0, week: '2026-12-14',
    current: { total: 2, combat: 0, opponents: 0, transport: 2, claimed: false },
    history: { total: 0, combat: 0, transport: 0 } };
  refresh();
  expect(setTargetHonor).toHaveBeenLastCalledWith('未授衔 · 预计 +10 军功 · 护村勇士');
  game.handleMessage({ t: 'progression', level: 7, xp: 0 });
  expect(setTargetHonor).toHaveBeenLastCalledWith('未授衔 · 护村勇士');
  game.handleMessage({ t: 'level', id: 2, level: 2, maxHp: 100 });
  expect(setTargetHonor).toHaveBeenLastCalledWith('未授衔 · 预计 +10 军功 · 护村勇士');
  game.handleMessage({ t: 'militaryStatus', status: { ...status, rank: undefined, total: 0 } });
  expect(game['hud'].setRank).toHaveBeenLastCalledWith(undefined);
  game.handleMessage({ t: 'militaryStatus', status });
  expect(game['hud'].setRank).toHaveBeenLastCalledWith(0);
  expect(setTargetHonor).toHaveBeenLastCalledWith('未授衔 · 预计 +8 军功 · 护村勇士');
  game.handleMessage({ t: 'militaryBadge', id: 2, badge: { rank: 0 } });
  expect(game['hud'].setRank).toHaveBeenCalledTimes(2);
  expect(setTargetHonor).toHaveBeenLastCalledWith('列兵 · 预计 +10 军功 · 护村勇士');
  target.faction = 'stonewatch';
  refresh();
  expect(setTargetHonor).toHaveBeenLastCalledWith('列兵 · 护村勇士');
});
