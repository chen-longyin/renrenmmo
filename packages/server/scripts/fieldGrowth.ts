import {
  STARTING_ITEMS, BATTLE_SIGIL_DROP_CHANCE, ARMOR_SERIES, EQUIP_SLOTS, ITEMS, MAX_LEVEL, MERIT_OFFERS,
  POTION_DROP_CHANCE, SET_PIECE_SLOTS, SWORD_DROP_CHANCE, SWORD_DROP_MAX_LEVEL,
  EMPTY_ALLOCATION, attributeAccuracy, canEquip, equipmentAttributes, equipmentDrop, monsterHitPercent,
  rollMageWeaponDrop, seriesForLevel,
} from '@mmo/shared';
import type { CharacterClass, EnhanceMap, Equipment, ItemId } from '@mmo/shared';
import { desiredHands, expectedCost, fightWithGear, killsPerHour, plannedEnhance, routeClass, simulate } from './growthModel';
import type { Route } from './growthModel';

function randomSource(seed: number) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const prices = new Map(MERIT_OFFERS.map(o => [o.id, o.cost]));
const reserve = 3 * ITEMS.potion.buyPrice! + ITEMS.battle_sigil.buyPrice!;

/** 只换实际拿到且当前可穿的部位。防具逐件比较基础护甲，同值优先本职业散件。 */
export function wearDrop(gear: Equipment, item: ItemId, route: Route, level: number) {
  const def = ITEMS[item], slot = def.slot;
  if (!slot || !canEquip(routeClass(route), level, item)) return;
  const previous = gear[slot];
  const old = previous && ITEMS[previous];
  if (slot === 'mainHand') {
    const matches = (id: ItemId) => id.startsWith(route + '_') || (route === 'mage_pistol' && id === 'apprentice_pistol')
      || (route === 'knight_blade' && id === 'sword');
    if (!matches(item) || (old && matches(old.id) && old.weapon!.damage >= def.weapon!.damage)) return;
  } else if (old) {
    if (old.armor! > def.armor! || (old.armor === def.armor && (old.series || !def.series))) return;
  }
  gear[slot] = item;
}

type Fight = ReturnType<typeof fightWithGear>;
interface FightBranch {
  hit?: FightBranch;
  miss?: FightBranch;
  result?: Fight;
}

/** 同一配置的战斗只有普攻命中会变。逐击抽取，只有整条命中序列相同时才复用战果。 */
export function fieldFight(level: number, role: CharacterClass, gear: Equipment, enhances: EnhanceMap,
  roll: () => number, root: FightBranch) {
  const points = equipmentAttributes(role, EMPTY_ALLOCATION, gear);
  const chance = monsterHitPercent(attributeAccuracy(role, points), level, level > 20 ? 'elite' : 'regular') / 100;
  const rolls: number[] = [];
  let node = root;
  function draw() {
    const value = roll();
    const branch = value < chance ? 'hit' : 'miss';
    node[branch] ??= {};
    node = node[branch];
    return value;
  }
  while (node.hit || node.miss) rolls.push(draw());
  if (node.result) return node.result;
  // 首次遇到这条分支时，将查缓存用过的随机数原样交给 World，再按需继续抽取。
  let i = 0;
  const result = fightWithGear(level, role, gear, enhances, 1, false, {
    attributes: EMPTY_ALLOCATION, roll: () => rolls[i++] ?? draw(),
  });
  node.result = result;
  return result;
}

/** 单人路线按击杀抽取，只保留首件。重复过滤只会丢弃已有的物品，不改变首次取得时刻。 */
export function fieldGrowth(route: Route, seed: number, cache = new Map<string, FightBranch>()) {
  const classId = routeClass(route);
  const random = randomSource(seed), sets = randomSource(seed ^ 0x9e3779b9);
  const mage = randomSource(seed ^ 0x85ebca6b), supply = randomSource(seed ^ 0xc2b2ae35);
  const accuracy = randomSource(seed ^ 0x27d4eb2f);
  const owned = new Set<ItemId>();
  const [mainHand, offHand] = STARTING_ITEMS[classId];
  const equipment: Equipment = offHand ? { mainHand, offHand } : { mainHand };
  const paid = new Map<ItemId, number>();
  let lastLevel = 0, lastMerit = 0, spentGold = 0, spentMerit = 0, supplies = 0;
  let checkedItems = 0, waitingForGold = false;
  let potions = 0, sigils = 0, lastSigils = 0;
  let enhances: EnhanceMap = {}, outcomes: FightBranch = {};
  let fight: Fight;
  let partial = 0, highKills = 0;

  function prepare(level: number, gold: number, merit: number) {
    // 提前掉出的装备等升级再穿，主手优先使用截至此时已经收到的功勋。
    for (const item of owned) wearDrop(equipment, item, route, level);
    waitingForGold = false;
    const wanted = desiredHands(route, level);
    for (const id of [wanted.mainHand, wanted.offHand]) {
      if (!id || owned.has(id) || !canEquip(classId, level, id)) continue;
      const price = prices.get(id), buy = ITEMS[id].buyPrice;
      if (price && merit - spentMerit >= price) spentMerit += price;
      else if (buy && (!equipment[ITEMS[id].slot!] || (ITEMS[id].weapon?.kind === 'pistol' && equipment.mainHand === 'bow_1'))) {
        if (gold - spentGold < reserve + buy) { waitingForGold = true; continue; }
        spentGold += buy;
      } else continue;
      owned.add(id);
      wearDrop(equipment, id, route, level);
    }
    enhances = {};
    const target = plannedEnhance(level);
    for (const slot of EQUIP_SLOTS) {
      const id = equipment[slot];
      if (!id) continue;
      const cost = expectedCost(id, target) - expectedCost(id, paid.get(id) ?? 0);
      if (gold - spentGold >= reserve + cost) {
        spentGold += cost;
        paid.set(id, target);
      } else if (cost > 0) waitingForGold = true;
      enhances[slot] = paid.get(id) ?? 0;
    }
    const key = [classId, level, ...EQUIP_SLOTS.map(s => equipment[s] && equipment[s] + ':' + enhances[s])].join('/');
    outcomes = cache.get(key) ?? {};
    cache.set(key, outcomes);
    checkedItems = owned.size;
    lastLevel = level;
    lastMerit = merit;
  }

  const run = simulate({ field: {
    rate(level, gold, merit, earnedSigils) {
      sigils += earnedSigils - lastSigils;
      lastSigils = earnedSigils;
      if (level !== lastLevel || owned.size !== checkedItems || merit !== lastMerit || waitingForGold) {
        prepare(level, gold, merit);
      }
      fight = fieldFight(level, classId, equipment, enhances, accuracy, outcomes);
      if (!fight.won) return 0;
      const need = Math.max(0, fight.potions - potions) * ITEMS.potion.buyPrice! +
        Math.max(0, fight.sigils - sigils) * ITEMS.battle_sigil.buyPrice!;
      return spentGold + need <= gold ? killsPerHour(level, fight) : 0;
    },
    onKill(level) {
      if (level >= 20) {
        highKills++;
        const set = ARMOR_SERIES[seriesForLevel(level, classId)!];
        if (SET_PIECE_SLOTS.some(slot => equipment[slot] !== set.items[slot])) partial++;
      }
      potions -= fight.potions;
      sigils -= fight.sigils;
      const cost = Math.max(0, -potions) * ITEMS.potion.buyPrice! + Math.max(0, -sigils) * ITEMS.battle_sigil.buyPrice!;
      supplies += cost;
      spentGold += cost;
      potions = Math.max(0, potions) + Number(supply() < POTION_DROP_CHANCE);
      sigils = Math.max(0, sigils) + Number(supply() < BATTLE_SIGIL_DROP_CHANCE);
      const item = equipmentDrop(level, random, sets, classId);
      if (item) owned.add(item);
      if (level <= SWORD_DROP_MAX_LEVEL && random() < SWORD_DROP_CHANCE) owned.add('sword');
      if (classId === 'mage') {
        const weapon = rollMageWeaponDrop(level, mage, level >= 21);
        if (weapon) owned.add(weapon);
      }
    },
  } });
  // 两档散件的怪物等级段互斥，升到 25 级后不会再掉五阶，满级即停止。
  const pieces = (level: number) => Object.values(ARMOR_SERIES[seriesForLevel(level, classId)!].items)
    .filter(item => owned.has(item)).length;
  return { milestones: run.milestones, earnedMerit: run.merit, reached: run.milestones[MAX_LEVEL] !== undefined,
    fifth: pieces(20), sixth: pieces(25), partial, highKills, spentMerit, supplies, balance: run.gold - spentGold };
}

export function fieldSummary(route: Route, samples = 100) {
  const cache = new Map<string, FightBranch>();
  const trials = Array.from({ length: samples }, (_, i) => fieldGrowth(route, 20261213 + i, cache));
  const complete = trials.filter(r => r.reached);
  const average = (value: (r: typeof trials[number]) => number) =>
    complete.length ? +(complete.reduce((n, r) => n + value(r), 0) / complete.length).toFixed(2) : null;
  return {
    路线: route, 满级: complete.length, 样本: samples,
    五阶集齐: complete.filter(r => r.fifth === 5).length, 六阶集齐: complete.filter(r => r.sixth === 5).length,
    六阶平均件数: average(r => r.sixth), 高级缺件战斗占比: average(r => 100 * r.partial / r.highKills),
    '10级': average(r => r.milestones[10]), '20级': average(r => r.milestones[20]), '30级': average(r => r.milestones[30]),
    消耗功勋: average(r => r.spentMerit), 补给支出: average(r => r.supplies), 余金: average(r => r.balance),
  };
}
