import {
  BASE_ATTRIBUTES, CLASS_NAMES, EMPTY_ALLOCATION, MAX_DEXTERITY, MAX_LEVEL, TICK_MS, attributeStats,
  defaultAppearance, emptyMap, equipmentAttributes, monsterHitPercent, totalXpForLevel,
} from '@mmo/shared';
import type { AttributeAllocation, CharacterClass } from '@mmo/shared';
import { World } from '../src/world';
import { encounter, killsPerHour, loadout, plannedEnhance, routeClass, simulate, standardRate, type Route } from './growthModel';

const choices = ['留点', '全力量', '敏捷优先', '全智慧'] as const;
type Choice = typeof choices[number];

function points(role: CharacterClass, level: number, choice: Choice): AttributeAllocation {
  if (choice === '留点') return EMPTY_ALLOCATION;
  const spent = level - 1;
  const dexterity = choice === '敏捷优先' ? Math.min(spent, MAX_DEXTERITY - BASE_ATTRIBUTES[role].dexterity) : 0;
  const intelligence = choice === '全智慧' ? spent : 0;
  return { revision: spent, strength: spent - dexterity - intelligence, dexterity, intelligence };
}

/** 用相同种子比较各方案每次寻怪、战斗、恢复的总耗时。标准路线只修正战斗变化，保持原委托和周常节奏。 */
export function attributeGrowth(route: Route, choice: Choice, samples = 20) {
  const role = routeClass(route);
  if (role !== 'mage' && choice === '全智慧') throw new Error('只有法师可以分配智慧');
  const rates: number[] = [];
  const stages: number[] = [];
  for (let level = 1; level <= MAX_LEVEL; level++) {
    const original = encounter(route, level);
    const attributes = points(role, level, choice);
    let seed = 20261217 + level;
    const roll = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    let duration = 0, time = 0;
    for (let i = 0; i < samples; i++) {
      const fight = encounter(route, level, plannedEnhance(level), false, 20, { attributes, roll });
      if (!fight.won) throw new Error(`${role} ${choice} 未能击败 ${level} 级目标`);
      duration += fight.seconds;
      time += 3600 / killsPerHour(level, fight);
    }
    if ([1, 10, 20, 30].includes(level)) stages.push(+(duration / samples).toFixed(2));
    rates.push(3600 / (3600 / standardRate(level) + time / samples - 3600 / killsPerHour(level, original)));
  }
  const allocation = points(role, MAX_LEVEL, choice);
  const gear = equipmentAttributes(role, allocation, loadout(route, MAX_LEVEL).equipment);
  const stats = attributeStats(role, MAX_LEVEL, allocation, gear);
  return { 职业: CLASS_NAMES[role], 方案: choice, 力量: stats.total.strength, 敏捷: stats.total.dexterity,
    智慧: stats.total.intelligence, 生命: stats.maxHp, 法力: stats.maxMana,
    精锐命中率: monsterHitPercent(stats.accuracy, MAX_LEVEL, 'elite'), 巨龙命中率: monsterHitPercent(stats.accuracy, MAX_LEVEL, 'dragon'),
    '1级秒': stages[0], '10级秒': stages[1], '20级秒': stages[2], '30级秒': stages[3],
    满级小时: +simulate({ rates }).milestones[MAX_LEVEL].toFixed(2) };
}

/** 固定对手和装备，测战士持续普攻下的存活时间。满级法师开一次奥术护盾。 */
export function pvpSurvival(route: Route, strength: boolean) {
  const world = new World(emptyMap(256), () => .999, undefined, undefined, undefined, undefined, () => 1);
  function join(gear: Route, id: number, full: boolean) {
    const { classId, equipment } = loadout(gear, MAX_LEVEL);
    return world.join('对战' + id, { send() {} }, 0, { x: 80.5 + id, z: 80.5 }, undefined, {}, null,
      { characterId: id, classId, faction: id === 1 ? 'stonewatch' : 'tidebound', xp: totalXpForLevel(MAX_LEVEL),
        equipment, appearance: defaultAppearance('male'), attributes: points(classId, MAX_LEVEL, full ? '全力量' : '留点') });
  }
  const id = join('blade', 1, false), target = join(route, 2, strength);
  const p = world['players'].get(target)!;
  if (p.classId === 'mage') world.useSkill(target, 'arcaneShield', 0);
  const shield = p.shieldAmount;
  world.setTarget(id, target);
  let ms = 0;
  while (!p.dead && ms < 60_000) world.tick(ms += TICK_MS);
  if (!p.dead) throw new Error('对战测算超过 60 秒');
  return { 职业: CLASS_NAMES[p.classId], 方案: strength ? '全力量' : '留点', 生命: p.maxHp,
    护盾: shield, 存活秒: ms / 1000 };
}

export function printAttributeBalance() {
  const routes: Route[] = ['blade', 'knight_blade', 'bow', 'mage_staff'];
  console.log('永久属性与职业散件（无宝石）。各级每方案 20 场，固定命中种子，统计同级怪平均击杀秒数与标准路线累计小时。');
  const baseline = simulate().milestones[MAX_LEVEL];
  const rows = routes.flatMap(route => choices.filter(c => c !== '全智慧' || route === 'mage_staff')
    .map(choice => attributeGrowth(route, choice)));
  console.table(rows);
  if (rows.some(r => !Number.isFinite(r.满级小时) || Math.abs(r.满级小时 / baseline - 1) > .1))
    throw new Error('属性方案与标准成长时长偏差超过 10%');
  console.log('30 级无强化职业散件对照。战士持续普攻，不暴击，防守方不走位、不喝药，法师开一次盾。');
  console.table(routes.flatMap(route => [false, true].map(full => pvpSurvival(route, full))));
}
