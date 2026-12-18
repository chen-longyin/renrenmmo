import { describe, expect, it, vi } from 'vitest';
import {
  bountyOfficerPosition, bridgeCenter, contractBoardPosition, contractOffer, CROSSINGS, generateMap,
  mentorPosition, patrolSites, villagePositions,
} from '@mmo/shared';
import type { Point } from '@mmo/shared';
import { campfire, cargo, dragon, waypoint } from '../src/worldMapArt';
import { paintMapLabels } from '../src/worldMapLabels';

vi.mock('../src/worldMapArt', () => ({
  picks: vi.fn(), cargo: vi.fn(), dragon: vi.fn(), waypoint: vi.fn(), crossing() {}, settlement() {}, compass() {},
  playerArrow() {}, outpost() {}, campfire: vi.fn(), ruins() {},
}));

// 不依赖系统字体。汉字按全角估算，浏览器验收另用实际字体测量。
function recordingCanvas() {
  const text: { name: string; x: number; z: number; rx: number; rz: number }[] = [];
  const fontSize = (font: string) => Number(/([\d.]+)px/.exec(font)?.[1]);
  const ctx = {
    font: '',
    save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, setLineDash() {},
    fillRect() {}, strokeRect() {}, strokeText() {},
    measureText(name: string) {
      const size = fontSize(this.font);
      return { width: Array.from(name).reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 1 : .6) * size, 0) };
    },
    fillText(name: string, x: number, z: number) {
      text.push({ name, x, z, rx: this.measureText(name).width / 2, rz: fontSize(this.font) / 2 });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, text };
}

describe('七桥河谷全图标注', () => {
  const map = generateMap(20261127);
  const center = { x: map.size / 2, z: map.size / 2 };
  const sites = patrolSites(map);
  const villages = villagePositions(map.size);
  const names = [...CROSSINGS, ...villages].map(site => site.name);
  const patrol = contractOffer(3, 2, 0, 15);
  const quests = [
    mentorPosition(map.size, 'stonewatch'), contractBoardPosition(map.size, 'stonewatch'),
    bountyOfficerPosition(map.size, 'stonewatch'), ...(patrol.sites ?? []).map(id => sites[id]),
  ];

  function check(side: number, player: Point) {
    const { ctx, text } = recordingCanvas();
    vi.clearAllMocks();
    paintMapLabels(ctx, map, side, side / map.size, center, player, 0, quests);
    const reason = `地图 ${side}px，角色 (${player.x}, ${player.z})`;
    expect(names.filter(name => text.filter(t => t.name.startsWith(name)).length !== 1), reason).toEqual([]);
    expect(cargo).toHaveBeenCalledTimes(1);
    expect(dragon).toHaveBeenCalledTimes(1);
    expect(waypoint).toHaveBeenCalledTimes(quests.length);
    const unit = side < 420 ? .76 : 1;
    const marker = (p: Point, rx: number, rz = rx) => ({
      x: p.x * side / map.size, z: p.z * side / map.size, rx, rz,
    });
    const occupied = [marker(player, 12 * Math.max(.88, unit)), ...quests.map(p => marker(p, 6 * unit, 8 * unit))];
    for (const t of text) {
      expect(t.x >= t.rx && t.x + t.rx <= side && t.z >= t.rz && t.z + t.rz <= side, t.name).toBe(true);
      const overlap = occupied.find(b => Math.abs(b.x - t.x) < t.rx + b.rx && Math.abs(b.z - t.z) < t.rz + b.rz);
      expect(overlap, reason + t.name).toBeUndefined();
      occupied.push(t);
    }
  }

  it.each([570, 321, 306, 259, 236])('地图边长 %i 像素时，巡逻目标和玩家不挤掉桥名、村名和活动图标', side => {
    expect(patrol.sites).toContain('middleBridge');
    for (const p of [...villages, ...map.bridges.map(bridgeCenter), sites.ruins]) check(side, p);
  });

  it('放大至中桥附近时，西岸旧哨站旁的营火按图标实际范围排布', () => {
    const { ctx, text } = recordingCanvas();
    vi.clearAllMocks();
    // 该视口包含西岸旧哨站旁和东岸遗迹旁的两堆营火。
    paintMapLabels(ctx, map, 570, 1.75, center, villages[0]!, 0, []);
    expect(text.some(t => t.name === '西岸旧哨站')).toBe(true);
    expect(campfire).toHaveBeenCalledTimes(2);
  });

  it('极窄横屏站在北二桥北侧时，物资标注为北一桥留出空间', () => {
    check(236, { x: map.expansion!.relic.x, z: map.expansion!.relic.z - 17 });
  });
});
