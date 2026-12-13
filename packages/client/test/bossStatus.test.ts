import { expect, it } from 'vitest';
import { generateMap, villagePositions } from '@mmo/shared';
import { bossStatusHeading, bossStatusRelevant } from '../src/game';

const map = generateMap(20261127);
const bridge = map.expansion!.dragon;

it('离南三桥巨龙 30 米内才显示首领栏，两村里不显示', () => {
  expect(bossStatusRelevant(bridge.x, bridge.z, bridge, false)).toBe(true);
  expect(bossStatusRelevant(bridge.x - 29.9, bridge.z, bridge, false)).toBe(true);
  expect(bossStatusRelevant(bridge.x - 30.1, bridge.z, bridge, false)).toBe(false);
  for (const village of villagePositions(map.size)) {
    expect(bossStatusRelevant(village.x, village.z, bridge, false)).toBe(false);
  }
});

it('狂暴按服务器截止时间向上取整，重置和击败后恢复场次标题', () => {
  const idle = { phase: 'alive', level: 22, defeats: 7 } as const;
  const fight = { ...idle, enrageAt: 460_000 };
  const normal = { title: '远古巨龙 · 已击败 7 场', enraged: false };
  expect(bossStatusHeading(idle, 100_000)).toEqual(normal);
  expect(bossStatusHeading(fight, 100_000).title).toBe('远古巨龙 · 距狂暴 6:00');
  expect(bossStatusHeading(fight, 277_500).title).toBe('远古巨龙 · 距狂暴 3:03');
  expect(bossStatusHeading(fight, 459_999).title).toBe('远古巨龙 · 距狂暴 0:01');
  expect(bossStatusHeading(fight, 460_000)).toEqual({ title: '远古巨龙 · 已狂暴 伤害×2', enraged: true });
  expect(bossStatusHeading(fight, 580_000).enraged).toBe(true);
  expect(bossStatusHeading(idle, 580_000)).toEqual(normal);
  expect(bossStatusHeading({ ...idle, phase: 'settling' }, 580_000)).toEqual(normal);
  expect(bossStatusHeading({ ...idle, phase: 'cooldown', nextSpawnAt: 590_000 }, 580_000)).toEqual(normal);
});

it('与巨龙交战时不管离多远都显示', () => {
  const village = villagePositions(map.size)[0]!;
  expect(bossStatusRelevant(village.x, village.z, bridge, true)).toBe(true);
});
