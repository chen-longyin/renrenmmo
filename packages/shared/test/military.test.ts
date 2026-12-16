import { describe, expect, it } from 'vitest';
import {
  BAG_SIZE, copyBag, MAJOR, MILITARY_RANKS, bagTotals, decodeClientMsg, eligibleForTitle, killPoints,
  militaryRank, militarySupplies, nonKillPoints, readBag,
} from '../src/index';

describe('军衔制度', () => {
  it('十六个晋升边界同时检查累计军功和对战军功', () => {
    expect(MILITARY_RANKS.map(r => r.total)).toEqual([1,40,100,180,280,400,540,700,880,1080,1300,1540,1800,2080,2400,3000]);
    expect(MILITARY_RANKS.filter(r => r.combat).map(r => r.combat)).toEqual([300,450,600,840,2120]);
    expect(militaryRank(0, 0)).toBeUndefined();
    MILITARY_RANKS.forEach(({total, combat}, i) => {
      expect(militaryRank(total, combat)).toBe(i);
      if (i) expect(militaryRank(total - 1, combat)).toBe(i - 1);
      if (combat) expect(militaryRank(total, combat - 1)).toBe(i - 1);
    });
    expect(militaryRank(9999, 9999)).toBe(15);
  });

  it('未授衔比列兵低一档，289 种击杀奖励组合按衔差每档增减 2 分，最低 4 最高 20', () => {
    for (let own = -1; own < 16; own++) for (let enemy = -1; enemy < 16; enemy++) {
      const points = killPoints(own < 0 ? undefined : own, enemy < 0 ? undefined : enemy);
      expect(points).toBe(10 + Math.min(5, Math.max(-3, enemy - own)) * 2);
    }
    expect(MILITARY_RANKS.map((_, i) => killPoints(MAJOR, i))).toEqual([4,4,4,4,4,4,6,8,10,12,14,16,18,20,20,20]);
  });

  it('累计到少校的最后一点允许部分结算', () => {
    for (const [i, source] of (['delivery', 'escort', 'weekly', 'dragon', 'assist'] as const).entries()) {
      expect(nonKillPoints(0, source)).toBe([4,2,8,4,5][i]);
      expect(nonKillPoints(879, source)).toBe(1);
      expect(nonKillPoints(880, source)).toBe(0);
      expect(nonKillPoints(2400, source)).toBe(0);
    }
  });

  it('补给按授衔档位发放，任一物品放不下时保留原行囊', () => {
    const empty = readBag({});
    for (const [i, rank] of MILITARY_RANKS.entries()) {
      expect(bagTotals(militarySupplies(empty, i)!)).toMatchObject({ rations: 2, potion: 2, battle_sigil: rank.tier });
    }
    const bag = readBag({ sword: BAG_SIZE - 2 });
    const before = copyBag(bag);
    expect(militarySupplies(bag, 3)).toBeNull();
    expect(bag).toEqual(before);
  });

  it('三榜分别校验资格，助攻不增加击败人数', () => {
    const week = { total: 120, combat: 20, transport: 24, opponents: 0, claimed: false };
    expect(eligibleForTitle('total', week)).toBe(true);
    for (const key of ['total','combat','transport'] as const) {
      expect(eligibleForTitle('total', { ...week, [key]: week[key] - 1 })).toBe(false);
    }
    expect(eligibleForTitle('transport', { ...week, transport: 60 })).toBe(true);
    expect(eligibleForTitle('combat', { ...week, combat: 40, opponents: 2 })).toBe(false);
    expect(eligibleForTitle('combat', { ...week, combat: 40, opponents: 3 })).toBe(true);
  });

  it('只接受查榜与本周领取意图，拒绝无效日期、非周一、伪造分数和角色', () => {
    const board = { t: 'militaryBoard' }, claim = { t: 'claimMilitary', week: '2026-12-14' };
    for (const msg of [board, claim]) expect(decodeClientMsg(JSON.stringify(msg))).toEqual(msg);
    for (const msg of [{ ...board, faction: 'tidebound' }, { ...claim, points: 500 },
      { ...claim, characterId: 1 }, { t: 'militaryStatus' }, { t: 'militaryBadge' },
      ...['2026-12-15', '2026-02-30', '2026-13-01', null, undefined, 42].map(week => ({ ...claim, week }))]) {
      expect(decodeClientMsg(JSON.stringify(msg))).toBeNull();
    }
  });
});
