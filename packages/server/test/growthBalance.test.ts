import { describe, expect, it } from 'vitest';
import {
  ITEM_IDS, ITEMS, MAX_LEVEL, MAX_TOTAL_XP, TICK_MS, defaultAppearance, emptyMap, mentorPosition, newVillageAssets,
  readQuestState, totalXpForLevel,
} from '@mmo/shared';
import type { CharacterClass, Equipment, ItemId, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';
import { encounter, expectedCost, killsPerHour, loadout, regularDps, routeEconomy, simulate } from '../scripts/growthModel';
import { fieldFight, fieldGrowth, wearDrop } from '../scripts/fieldGrowth';

const profile = (level: number, characterId = 1, classId: CharacterClass = 'adventurer') => ({
  characterId, faction: 'stonewatch' as const, appearance: defaultAppearance('male'), classId,
  xp: totalXpForLevel(level),
});
const conn = { send() {} };
const pos = { x: 90.5, z: 90.5 };

describe('成长节奏与战斗', () => {
  it('每段接近 35 小时，首日 5 级，三周周常能换完整主手路线', () => {
    const { milestones: t, xp, merit } = simulate();
    expect(t[2]).toBeLessThan(.5);
    expect(t[5]).toBeLessThanOrEqual(5);
    expect(t[6]).toBeGreaterThan(5);
    for (const hours of [t[10], t[20] - t[10], t[30] - t[20]]) {
      expect(hours).toBeGreaterThanOrEqual(31.5);
      expect(hours).toBeLessThanOrEqual(38.5);
    }
    expect(t[30]).toBeGreaterThanOrEqual(100);
    expect(t[30]).toBeLessThanOrEqual(110);
    expect(Object.values(xp).reduce((a, b) => a + b, 0)).toBe(MAX_TOTAL_XP * 1000);
    expect(merit).toBe(264);
    expect(Math.round(expectedCost('blade_7', 5))).toBe(267);
    expect(Math.round(expectedCost('dragon_blade', 10))).toBe(15400);
  });

  it('营火休息要单独站定，不能把回血时间算进赶路', () => {
    const fight = encounter('blade', 20);
    expect(fight.rest).toBeGreaterThan(0);
    const travel = 3600 / killsPerHour(20, { ...fight, rest: 0 });
    expect(3600 / killsPerHour(20, fight) - travel).toBeCloseTo(fight.rest);
  });

  it.each(['blade', 'knight_blade', 'bow', 'pistol', 'mage_pistol', 'mage_staff'] as const)('%s 在常规补给和强化预算下逐战休息至满血', route => {
    const economy = routeEconomy(route, 1);
    expect(economy.run.milestones[30]).toBeGreaterThan(95);
    expect(economy.run.milestones[30]).toBeLessThan(115);
    expect(economy.balance).toBeGreaterThan(0);
    expect(economy.upgradeGold).toBeGreaterThan(0);
    if (route === 'blade') {
      expect(economy.sigils).toBeLessThanOrEqual(economy.run.kills.length);
      expect(economy.supplies).toBe(0);
    }
  });

  it('逐件换装只使用已拿到且符合等级和职业的装备，缺件留旧装', () => {
    const gear: Equipment = { head: 'oathkeeper_head', chest: 'oathkeeper_chest', mainHand: 'blade_5' };
    wearDrop(gear, 'dragonspawn_head', 'blade', 24);
    expect(gear.head).toBe('oathkeeper_head');
    wearDrop(gear, 'dragonspawn_head', 'blade', 25);
    wearDrop(gear, 'pioneer_head', 'blade', 25);
    wearDrop(gear, 'mage_staff_6', 'blade', 25);
    expect(gear).toEqual({ head: 'dragonspawn_head', chest: 'oathkeeper_chest', mainHand: 'blade_5' });
    const mage: Equipment = { mainHand: 'mage_staff_1' };
    wearDrop(mage, 'shield_3', 'mage_staff', 10);
    wearDrop(mage, 'mage_staff_3', 'mage_staff', 10);
    expect(mage).toEqual({ mainHand: 'mage_staff_3' });
  });

  it('逐件换装按当前装备敏捷判定，缓存不会锁死首场战果或跳过命中随机数', () => {
    const { equipment } = loadout('blade', 29);
    const cache = {};
    function fight(first: number) {
      let draws = 0;
      const result = fieldFight(29, 'adventurer', equipment, {}, () => draws++ === 0 ? first : 0, cache);
      return { result, draws };
    }
    // 29 级精锐需要 25 敏捷，战士穿齐散件为 9 敏捷，92% 命中。
    const hit = fight(.919), miss = fight(.92);
    expect(hit.draws).toBeGreaterThan(0);
    expect(miss.result.seconds).toBeGreaterThan(hit.result.seconds);
    expect(miss.result.hpLost).toBeGreaterThan(hit.result.hpLost);
    expect(fight(0)).toEqual(hit);
    expect(fight(.99)).toEqual(miss);
    const bow = loadout('bow', 15).equipment;
    fieldFight(15, 'archer', bow, {}, () => { throw new Error('满命中不应抽取'); }, {});
  });

  it('跨分钟继续同一场战斗，一分钟内的下一只怪单独结算', () => {
    const durations = [90, 15, 15];
    const events: string[] = [];
    const run = simulate({ field: {
      rate() {
        const duration = durations.shift();
        events.push(`开始 ${duration ?? 0}`);
        return duration ? 3600 / duration : 0;
      },
      onKill() { events.push('击杀'); },
    } });
    expect(run.kills).toHaveLength(3);
    expect(events).toEqual(['开始 90', '击杀', '开始 15', '击杀', '开始 15', '击杀', '开始 0']);
  });

  it.each(['blade', 'knight_blade', 'bow', 'pistol', 'mage_pistol', 'mage_staff'] as const)('%s 在实际掉落、混搭和分期支出下完成三段成长', route => {
    const run = fieldGrowth(route, 20261213);
    expect(run.reached).toBe(true);
    expect(run.highKills).toBeGreaterThan(0);
    expect(run.partial).toBeGreaterThan(0);
    expect(run.partial).toBeLessThanOrEqual(run.highKills);
    expect(run.balance).toBeGreaterThanOrEqual(0);
    expect(run.spentMerit).toBeGreaterThan(0);
    // 逐战休息可能跨入第四周，不能沿用前三周的固定功勋预算。
    expect(run.spentMerit).toBeLessThanOrEqual(run.earnedMerit);
    const t = run.milestones;
    for (const hours of [t[10], t[20] - t[10], t[30] - t[20]]) {
      expect(hours).toBeGreaterThanOrEqual(31.5);
      expect(hours).toBeLessThanOrEqual(38.5);
    }
  });

  it('所有主手路线的下一档基础普攻胜过上一档 +5，同阶近战差距小于 5%', () => {
    for (const family of ['blade', 'axe', 'hammer', 'pistol', 'mage_pistol', 'mage_staff']) {
      const ids = ITEM_IDS.filter(i => i.startsWith(family + '_') || i === 'dragon_' + family ||
        (family === 'mage_pistol' && i === 'apprentice_pistol')).sort((a, b) => ITEMS[a].tier - ITEMS[b].tier);
      expect(ids.length).toBe(family.startsWith('mage') ? 7 : 8);
      ids.slice(1).forEach((id, i) => {
        for (let level = ITEMS[id].requiredLevel!; level <= MAX_LEVEL; level++) {
          expect(regularDps(id, 0, level), id + ' 等级 ' + level).toBeGreaterThan(regularDps(ids[i], 5, level));
        }
      });
    }
    for (let tier = 1; tier <= 8; tier++) {
      const dps = ['blade','axe','hammer'].map(f => regularDps((tier === 8 ? 'dragon_' + f : f + '_' + tier) as ItemId));
      expect(Math.max(...dps) / Math.min(...dps)).toBeLessThan(1.05);
    }
  });

  it.each([0, 5, 8, 10])('同级游侠强化 +%i 时弓、手枪、魔铳单怪击杀耗时差不超过 15%%', enhance => {
    for (let level = 1; level <= MAX_LEVEL; level++) {
      const times = (['bow', 'pistol', 'mage_pistol'] as const).map(route => {
        const result = encounter(route, level, enhance);
        expect(result.won, route + ' 等级 ' + level).toBe(true);
        return result.seconds;
      });
      expect(Math.max(...times) / Math.min(...times), '等级 ' + level).toBeLessThanOrEqual(1.15);
    }
  });

  it('30 级持续普攻经过两次真实换弹，龙息手铳超过裂隙重铳 +5，测算与服务器一致', () => {
    const measure = (mainHand: ItemId, enhance: number) => {
      const noProc = () => .999;
      const w = new World(emptyMap(256), noProc, undefined, undefined, noProc, noProc, noProc);
      const id = w.join('测算', conn, 0, pos, undefined, {}, null, {
        ...profile(30, 1, 'archer'), equipment: { mainHand }, equipmentEnhance: { mainHand: enhance },
      });
      const target = w.spawnMonster(pos.x + 1, pos.z);
      const dummy = w['monstersById'].get(target)!;
      dummy.hp = dummy.maxHp = 100_000;
      w.setTarget(id, target);
      // 从首发命中到第三轮首发命中，去掉进场装填时间，保留两个完整循环。
      const hits: { time: number; hp: number }[] = [];
      for (let time = TICK_MS; time <= 30_000 && hits.length < 17; time += TICK_MS) {
        const hp = dummy.hp;
        w.tick(time);
        if (dummy.hp < hp) hits.push({ time, hp });
      }
      expect(hits).toHaveLength(17);
      const dps = (hits[0].hp - hits[16].hp) * 1000 / (hits[16].time - hits[0].time);
      expect(dps).toBeCloseTo(regularDps(mainHand, enhance, 30), 6);
      return dps;
    };
    expect(measure('dragon_pistol', 0)).toBeGreaterThan(measure('pistol_7', 5));
  });

  it.each(['blade', 'knight_blade', 'bow', 'pistol', 'mage_pistol', 'mage_staff'] as const)('%s 能用实际技能和同级装备击败精锐', route => {
    const fight = encounter(route, 28);
    expect(fight.won).toBe(true);
    expect(fight.seconds).toBeGreaterThan(1);
    if (route !== 'mage_staff') expect(fight.sigils).toBe(0);
    else {
      expect(fight.spells).toBeGreaterThan(0);
      expect(fight.manaSpent).toBeGreaterThan(0);
    }
    if (route === 'mage_pistol' || route === 'pistol') expect(fight.reloads).toBeGreaterThan(0);
  });
});

describe('权威穿戴、经验与掉落', () => {
  it('旧装备带原符文和强化保留到卸下，升级后才可重新穿上', () => {
    const w = new World(emptyMap(256));
    const id = w.join('旧角色', conn, 0, pos, undefined, {}, null, {
      ...profile(19), equipment: { mainHand: 'blade_5' }, equipmentEnhance: { mainHand: 7 },
      equipmentAffixes: { mainHand: [{ kind: 'critRate', tier: 2 }] },
    });
    const old = w.getSaveState(id)!;
    expect(old.equipment.mainHand).toBe('blade_5');
    w.leave(id);
    const joined = w.join('旧角色', conn, 0, pos, undefined, {}, null, { ...profile(19), ...old });
    expect(w.unequip(joined, 'mainHand', 'blade_5')).toBe(true);
    expect(w.equip(joined, 'blade_5', 0)).toBe(false);
    expect(w.getPlayer(joined)!.slots[0]).toMatchObject({ item: 'blade_5', enhance: 7, affixes: old.equipmentAffixes.mainHand });
    w['awardXp'](w['players'].get(joined)!, totalXpForLevel(20) - old.xp);
    expect(w.equip(joined, 'blade_5', 0)).toBe(true);
    expect(w.getPlayer(joined)!.equipmentEnhance.mainHand).toBe(7);
  });

  it('伪造功勋请求不能绕过职业和等级，未达标不扣款', () => {
    const w = new World(emptyMap(256));
    const id = w.join('兑换', conn, 0, mentorPosition(256, 'stonewatch'), undefined, {}, null,
      { ...profile(10), assets: { ...newVillageAssets(), merit: 100 } });
    for (const offer of ['mage_staff_3', 'blade_4', 'dragon_blade'])
      w.villageAction(id, { t: 'meritExchange', offer }, 6000);
    expect(w.getPlayer(id)!.assets.merit).toBe(100);
    w.villageAction(id, { t: 'meritExchange', offer: 'blade_3' }, 6200);
    expect(w.getPlayer(id)).toMatchObject({ assets: { merit: 75 }, items: { blade_3: 1 } });
  });

  it('千分经验不足一点也存档，重登后继续累加，封顶清零，贡献门槛独立', () => {
    let saves = 0;
    const w = new World(emptyMap(256), () => .9, {
      save() { saves++; }, transfer(_id, _state, _change, confirm) { confirm('ok', 0); },
    });
    const mid = w.spawnMonster(91, 91, 'wolf', 1);
    const monster = w['monstersById'].get(mid)!;
    const old = profile(8);
    const id = w.join('微量经验', conn, 0, pos, undefined, {}, null, old);
    const grant = (playerId: number) => {
      monster.contributions.clear();
      monster.contributions.set(playerId, { damage: monster.maxHp, lastAt: 10 });
      w['rewardRegularMonster'](monster, 10);
    };
    saves = 0;
    grant(id);
    const state = w.getSaveState(id)!;
    expect(state.xp).toBe(old.xp);
    expect(state.quests.xpRemainder).toBe(300);
    expect(saves).toBeGreaterThan(0);
    w.leave(id);
    const again = w.join('微量经验', conn, 0, pos, undefined, {}, null, { ...old, ...state });
    for (let i = 0; i < 3; i++) grant(again);
    expect(w.getSaveState(again)).toMatchObject({ xp: old.xp + 1, quests: { xpRemainder: 200 } });
    const counters = w.growth.totals['adventurer:1-9'];
    expect(counters['xpMilli.monster']).toBe(1200);
    expect(JSON.stringify(counters)).not.toContain('微量经验');
    w['awardXp'](w['players'].get(again)!, MAX_TOTAL_XP, 'story');
    expect(w.getSaveState(again)).toMatchObject({ xp: MAX_TOTAL_XP, quests: { xpRemainder: 0 } });
  });

  it('老玩家自动进入的章节只保留一次原奖励，客户端与交付一致', () => {
    const w = new World(emptyMap(256)), messages: ServerMsg[] = [];
    const id = w.join('旅人', { send: m => messages.push(m) }, 0, mentorPosition(256, 'stonewatch'), undefined, {}, null,
      { ...profile(7), quests: readQuestState({storyVersion: 1, storyChapter: 2, storyCount: 12}, 7) });
    const latest = () => messages.filter(m => m.t === 'quests').at(-1)?.state.storyXp;
    expect(latest()).toBe(1400);
    expect(w.claimStory(id, 2)).toBe(true);
    expect(w.claimStory(id, 2)).toBe(false);
    expect(w.getPlayer(id)!.xp).toBe(totalXpForLevel(7) + 1400);
    expect(latest()).toBe(1100);
  });

  it('穿戴、背包和仓库都会判重，同职业队友缺件时保留，试炼不代队友判定', () => {
    let roll = .2;
    const w = new World(emptyMap(256), () => .99, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, () => roll);
    const id = w.join('队长', conn, 0, pos, undefined, { pioneer_chest: 1 }, null, {
      ...profile(5), equipment: { feet: 'pioneer_feet' },
      assets: { ...newVillageAssets(), bank: readBank() },
    });
    function readBank() { return { gold: 0, slots: [{ item: 'pioneer_head' as const, count: 1 }] }; }
    const p = w['players'].get(id)!;
    const monster = w['monstersById'].get(w.spawnMonster(91, 91))!;
    const keep = (item: ItemId, ids?: number[]) => w['keepEquipment'](item, p, monster, ids);
    for (const item of ['pioneer_chest', 'pioneer_feet', 'pioneer_head'] as const) expect(keep(item)).toBe(false);
    expect(keep('pioneer_legs')).toBe(true);
    roll = .199;
    expect(keep('pioneer_head')).toBe(true);
    roll = .99;
    const messages: ServerMsg[] = [];
    const mate = w.join('同伴', { send: m => messages.push(m) }, 0, pos, undefined, {}, null, profile(5, 2));
    w.party(id, { t: 'partyInvite', targetId: mate }, 0);
    const invite = messages.find(m => m.t === 'partyInvite')!;
    w.party(mate, { t: 'partyReply', inviteId: invite.invitation.inviteId, accept: true }, 0);
    expect(keep('pioneer_head')).toBe(true);
    expect(keep('pioneer_head', [1])).toBe(false);
    expect(keep('pioneer_head', [1, 2])).toBe(true);
    w['players'].get(mate)!.x += 50;
    expect(keep('pioneer_head')).toBe(false);
  });
});
