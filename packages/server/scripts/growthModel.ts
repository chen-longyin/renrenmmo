import {
  ANCIENT_DRAGON, BATTLE_SIGIL_DROP_CHANCE, CONTRACT_DIFFICULTIES, POTION_DROP_CHANCE,
  SHIELD_TIERS, CLASS_NAMES, ARMOR_SERIES, GOLD_DROP_MAX, GOLD_DROP_MIN, ITEMS, MAGE, MAX_LEVEL,
  MONSTERS, PARTY_XP_BONUS, PARTY_XP_BONUS_MAX, REGEN_DELAY_MS, REGULAR_MONSTER_KINDS,
  SKILLS, STORY_CHAPTERS, TICK_MS, WEEKLY_CLEAR_MERIT, WEEKLY_SLOTS, WEEKLY_UNLOCK_LEVEL,
  WEEKLY_UNLOCK_STORY, XP_SCALE, campHealPerSecond, combatStats, contractXp, defaultAppearance, dragonStats,
  emptyMap, enhanceChance, enhanceCost, enhanceFailDownChance, monsterXpMilli,
  levelDamage, seriesForLevel, totalXpForLevel, weeklyReward, weeklyTier, xpForNextLevel,
} from '@mmo/shared';
import type { AttributeAllocation, CharacterClass, EnhanceMap, Equipment, ItemId, SkillId } from '@mmo/shared';
import { World } from '../src/world';

export type Route = 'blade' | 'bow' | 'pistol' | 'knight_blade' | 'mage_pistol' | 'mage_staff';
const tierAt = (level: number) => Math.min(7, Math.floor(level / 5) + 1);
const stage = (level: number) => level < 10 ? 0 : level < 20 ? 1 : 2;
export const standardRate = (level: number) => [50, 60, 40][stage(level)];

export function routeClass(route: Route): CharacterClass {
  return route === 'blade' ? 'adventurer' : route === 'bow' || route === 'pistol' || route === 'mage_pistol' ? 'archer' : route === 'knight_blade' ? 'knight' : 'mage';
}

export function desiredHands(route: Route, level: number): Equipment {
  const tier = tierAt(level);
  const mainHand = (tier === 1 && route === 'mage_pistol' ? 'apprentice_pistol' : route + '_' + tier) as ItemId;
  return route === 'knight_blade' ? { mainHand, offHand: SHIELD_TIERS[tier-1] } : { mainHand };
}

export function loadout(route: Route, level: number) {
  const classId = routeClass(route);
  const equipment = { ...ARMOR_SERIES[seriesForLevel(level, classId)!].items, ...desiredHands(route, level) };
  return { classId, equipment };
}

export function plannedEnhance(level: number): number {
  return level < 5 ? 0 : Math.min(8, Math.floor(level / 5) + 2);
}

interface AttributeTrial { attributes: AttributeAllocation; roll: () => number }

/** 使用真实战斗的 World、AI 和技能冷却。固定随机序列，不计暴击，回合开始时生命与法力充足。 */
export function encounter(route: Route, level: number, enhance = plannedEnhance(level), coldStart = false, sigilBudget = 20,
  trial?: AttributeTrial) {
  const { classId, equipment } = loadout(route, level);
  const equipmentEnhance = Object.fromEntries(Object.keys(equipment).map(slot => [slot, enhance]));
  return fightWithGear(level, classId, equipment, equipmentEnhance, sigilBudget, coldStart, trial);
}

export function fightWithGear(level: number, classId: CharacterClass, equipment: Equipment,
  equipmentEnhance: EnhanceMap, sigilBudget: number, coldStart = false, trial?: AttributeTrial) {
  const stats = combatStats(equipment, {}, equipmentEnhance, classId, level);
  const noProc = () => .999;
  const world = new World(emptyMap(128), noProc, undefined, undefined, noProc, noProc, noProc,
    undefined, noProc, noProc, noProc, noProc, noProc, trial?.roll);
  const mage = classId === 'mage';
  const kind = level <= 20 ? REGULAR_MONSTER_KINDS.find(id => MONSTERS[id].maxLevel >= level)!
    : level <= 25 ? (level % 2 ? 'ghost' : 'skullGhost') : (level % 2 ? 'skullGhost' : 'demon');
  const id = world.join(CLASS_NAMES[classId], { send() {} }, 0, { x: mage || classId === 'archer' ? 92.5 : 99.5, z: 100.5 },
    undefined, { battle_sigil: sigilBudget, potion: 3 }, null, {
      classId, characterId: 1, faction: 'stonewatch', appearance: defaultAppearance('male'),
      xp: totalXpForLevel(level), equipment, equipmentEnhance, attributes: trial?.attributes,
    });
  // 测算角色以完整装备满血满蓝入场，直接取服务端初值，避免漏计穿戴属性。
  const { hp: maxHp, mana: initialMana } = world.getPlayer(id)!;
  // 持续练级时会在赶路期间完成首轮自动装填。另测刚进场的空弹匣。
  const approach = coldStart ? 0 : 2000 + TICK_MS;
  if (approach) {
    world.tick(TICK_MS);
    world.tick(approach);
  }
  // 单场只打一个固定目标，不需要为每次换装重新规划整张地图的重生候选点。
  const target = world.spawnMonster(100.5, 100.5, kind, level, { id: 'arena', points: [] }, level > 20);
  world.setTarget(id, target);
  const rotation: SkillId[] = mage ? ['fireBolt', 'frostBolt', 'arcaneShield', 'arcaneBurst']
    : classId === 'archer' ? ['mark','powerShot','flurry','multiShot','arrowRain']
    : classId === 'knight' ? ['shieldBash','holyShock','holyGuard','pledge','bastion']
    : ['battleFury', 'chargedStrike', 'armorBreak', 'guard','whirlwind'];
  const ready = new Map<SkillId, number>();
  let ms = 0;
  while (ms < 60_000 && !world.getMonster(target)!.dead) {
    ms += TICK_MS;
    if (ms % 250 === TICK_MS) {
      const p = world.getPlayer(id)!;
      if (p.dead) break;
      if (p.hp < maxHp / 2) world.useItem(id, 'potion', approach + ms);
      for (const skill of rotation) {
        if (SKILLS[skill].cost > (p.items.battle_sigil ?? 0) || SKILLS[skill].level > level || (ready.get(skill) ?? 0) > ms) continue;
        if (world.useSkill(id, skill, approach + ms)) {
          ready.set(skill, ms + SKILLS[skill].cooldownMs);
          break;
        }
      }
    }
    world.tick(approach + ms);
  }
  const p = world.getPlayer(id)!;
  const potions = 3 - (p.items.potion ?? 0);
  const sigils = sigilBudget - (p.items.battle_sigil ?? 0);
  const hpLost = maxHp - p.hp;
  const manaSpent = initialMana - p.mana;
  const rest = Math.ceil(hpLost / campHealPerSecond(maxHp, stats.campHealBonus));
  const manaRecovery = REGEN_DELAY_MS / 1000 + manaSpent / (MAGE.idleRegen + stats.mage.manaRegen);
  return { won: world.getMonster(target)!.dead, seconds: ms / 1000, rest, manaRecovery, hpLost, manaSpent, sigils, potions,
    armor: stats.armor, damage: stats.damage, spells: world.stats.spellsCompleted, reloads: world.stats.reloadsCompleted };
}

/** 假设往返途经营火，站定休息单独计时；回蓝仍可与赶路、休息重叠。 */
export function killsPerHour(level: number, fight: ReturnType<typeof fightWithGear>): number {
  return 3600 / (fight.seconds + Math.max([68, 55, 82][stage(level)] + fight.rest, fight.manaRecovery));
}

export function routeEconomy(route: Route, sigilBudget = 20) {
  const upgrades = new Map<ItemId, number>();
  const fights = Array.from({ length: MAX_LEVEL - 1 }, (_, index) => {
    const level = index + 1;
    const enhance = plannedEnhance(level);
    for (const item of Object.values(loadout(route, level).equipment)) upgrades.set(item, enhance);
    const fight = encounter(route, level, enhance, false, sigilBudget);
    if (!fight.won) throw new Error(`${route} 未能击败 ${level} 级目标`);
    return fight;
  });
  const rates = fights.map((fight, index) => killsPerHour(index + 1, fight));
  const run = simulate({ rates });
  // 同一件装备不重复计算早期强化费用。这里只统计到达满级前的换装和补给。
  let upgradeGold = 0, sigils = 0, potions = 0;
  for (const [item, enhance] of upgrades) upgradeGold += expectedCost(item, enhance);
  for (const level of run.kills) {
    sigils += fights[level - 1].sigils;
    potions += fights[level - 1].potions;
  }
  const buySigils = Math.max(0, Math.ceil(sigils - run.sigils - run.kills.length * BATTLE_SIGIL_DROP_CHANCE));
  const buyPotions = Math.max(0, Math.ceil(potions - run.kills.length * POTION_DROP_CHANCE));
  const supplies = buySigils * ITEMS.battle_sigil.buyPrice! + buyPotions * ITEMS.potion.buyPrice!;
  return { run, upgradeGold, sigils, potions, supplies, balance: run.gold - upgradeGold - supplies };
}

export interface Schedule {
  rates?: readonly number[];
  field?: {
    rate(level: number, gold: number, merit: number, sigils: number): number;
    onKill(level: number): void;
  };
  speed?: number;
  party?: number;
  story?: boolean;
  weekly?: boolean;
  contracts?: boolean;
  dragon?: boolean;
}

/** 每分钟结算一次。标准路线的委托和周任务穿插在打怪与跑图过程中。 */
export function simulate(options: Schedule = {}) {
  const { speed = 1, party = 1, story = true, contracts = true, weekly = true, dragon = true } = options;
  const bonus = Math.min(PARTY_XP_BONUS_MAX, (party - 1) * PARTY_XP_BONUS);
  const milestones: number[] = [], kills: number[] = [];
  const xp = { monster: 0, story: 0, contract: 0, weekly: 0, dragon: 0 };
  let progress = 0, level = 1, chapter = 0, count = 0, killMeter = 0, offerMeter = 0, offers = 0;
  let lastWeek = -1, dragons = 0, gold = 0, merit = 0, sigils = 0;
  const pending = new Map<number, ReturnType<typeof weeklyReward>>();
  const add = (key: keyof typeof xp, milli: number) => {
    const earned = Math.min(milli, totalXpForLevel(MAX_LEVEL) * XP_SCALE - (totalXpForLevel(level) * XP_SCALE + progress));
    xp[key] += earned;
    progress += earned;
  };
  function kill() {
    kills.push(level);
    options.field?.onKill(level);
    add('monster', monsterXpMilli(level, level >= 21, level, 1 / party, bonus));
    gold += (GOLD_DROP_MIN + GOLD_DROP_MAX) / (2 * party);
    const goal = STORY_CHAPTERS[chapter];
    if (story && goal && goal.target !== 'ancientDragon' && level >= MONSTERS[goal.target].minLevel &&
      ++count >= goal.count) {
      add('story', goal.xp * XP_SCALE);
      chapter++; count = 0;
    }
  }
  let fightRemaining = 0;
  minutes: for (let min = 1; min <= 60 * 540 && level < MAX_LEVEL; min++) {
    if (options.field) {
      // 每场只抽一次战斗过程。跨分钟保留剩余秒数，同一分钟打第二只也要重新抽。
      let seconds = 60 * speed;
      while (seconds > 1e-9) {
        if (!fightRemaining) {
          const rate = options.field.rate(level, gold, merit, sigils);
          if (rate <= 0) break minutes;
          fightRemaining = 3600 / rate;
        }
        const elapsed = Math.min(seconds, fightRemaining);
        seconds -= elapsed;
        fightRemaining -= elapsed;
        if (fightRemaining < 1e-9) {
          fightRemaining = 0;
          kill();
        }
      }
    } else {
      const rate = options.rates?.[level - 1] ?? standardRate(level);
      killMeter += rate * speed / 60;
      while (killMeter >= 1 - 1e-9) {
        killMeter--;
        kill();
      }
    }
    offerMeter += speed / 30;
    if (contracts && offerMeter >= 1 - 1e-9) {
      const difficulty = (['normal', 'easy', 'hard'] as const)[offers % 3];
      const kind = (['hunt', 'patrol', 'hunt', 'supply'] as const)[offers % 4];
      add('contract', contractXp(kind, difficulty, level) * XP_SCALE);
      gold += CONTRACT_DIFFICULTIES[difficulty].gold;
      sigils += CONTRACT_DIFFICULTIES[difficulty].sigils;
      offers++; offerMeter--;
    }
    const week = Math.floor((min - 1) / (7 * 5 * 60));
    if (weekly && chapter >= WEEKLY_UNLOCK_STORY && level >= WEEKLY_UNLOCK_LEVEL && week !== lastWeek) {
      lastWeek = week;
      for (let i = 0; i < WEEKLY_SLOTS; i++)
        pending.set(min + 6 * (i + 1), weeklyReward('hunt', weeklyTier(i, level), level));
    }
    const bounty = pending.get(min);
    if (bounty) {
      add('weekly', bounty.xp * XP_SCALE);
      gold += bounty.gold;
      sigils += bounty.sigils;
      pending.delete(min);
      merit += bounty.merit + (pending.size ? 0 : WEEKLY_CLEAR_MERIT);
    }
    if (dragon && level >= [22, 25, 28][dragons]) {
      const reward = dragonStats(25);
      dragons++;
      add('dragon', reward.xp * XP_SCALE);
      sigils += ANCIENT_DRAGON.reward.sigils;
      gold += (reward.goldMin + reward.goldMax) / 2;
      if (story && STORY_CHAPTERS[chapter]?.target === 'ancientDragon')
        add('story', STORY_CHAPTERS[chapter++].xp * XP_SCALE);
    }
    while (level < MAX_LEVEL && progress >= xpForNextLevel(level) * XP_SCALE) {
      progress -= xpForNextLevel(level) * XP_SCALE;
      milestones[++level] = min / 60;
    }
  }
  return { milestones, kills, offers, xp, gold, merit, sigils };
}

/** 到达下一级的期望开销，失败降级时还得额外重新走上一级。 */
export function expectedCost(item: ItemId, target: number): number {
  let total = 0, last = 0;
  for (let i = 1; i <= target; i++) {
    last = (enhanceCost(item, i) + enhanceFailDownChance(i) * last) / enhanceChance(i);
    total += last;
  }
  return total;
}

// 连续普攻只在服务器 tick 结算。最后一击的冷却结束后才开始换弹，两段要分别向上取整。
export function regularDps(id: ItemId, enhance = 0, level = 1): number {
  const weapon = ITEMS[id].weapon!;
  const ticks = (ms: number) => Math.ceil(ms / TICK_MS) * TICK_MS;
  const cycle = ticks(weapon.interval) + (weapon.magazineSize ? ticks(weapon.reloadMs!) / weapon.magazineSize : 0);
  const stats = combatStats({ mainHand: id }, {}, { mainHand: enhance }, ITEMS[id].classOnly, level);
  return levelDamage(stats.damage, level) * 1000 / cycle;
}
