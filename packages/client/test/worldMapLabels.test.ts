import { describe, expect, it, vi } from 'vitest';
import {
  bountyOfficerPosition, bridgeCenter, contractBoardPosition, contractOffer, CROSSINGS, FOREST_SITES, generateMap, IRON_ISLE,
  mentorPosition, patrolSites, villagePositions,
} from '@mmo/shared';
import type { Point } from '@mmo/shared';
import { isSilver, markerBounds, MINE_BADGE, mineGroupScale } from '../src/mineMarkers';
import { campfire, cargo, dragon, waypoint } from '../src/worldMapArt';
import { paintMapLabels } from '../src/worldMapLabels';

vi.mock('../src/worldMapArt', () => ({
  cargo: vi.fn(), dragon: vi.fn(), waypoint: vi.fn(), crossing() {}, settlement() {}, compass() {},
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

function checkResourceHits({ markers, hitResource }: ReturnType<typeof paintMapLabels>) {
  for (const m of markers) {
    expect(hitResource(m)).toBe(m);
    if (m.nodes.length > 1) {
      const k = m.iconScale ?? 1;
      expect(hitResource({ x: m.x + MINE_BADGE.x * k, z: m.z + MINE_BADGE.z * k })).toBe(m);
    }
  }
}

describe('七桥河谷全图标注', () => {
  const map = generateMap(20261127);
  const center = { x: map.size / 2, z: map.size / 2 };
  const sites = patrolSites(map);
  const villages = villagePositions(map.size);
  const names = [...CROSSINGS, ...villages, IRON_ISLE].map(site => site.name);
  const patrol = contractOffer(3, 2, 0, 15);
  function patrolMarkers(faction: 'stonewatch' | 'tidebound', world = map) {
    const points = patrolSites(world);
    return [
      mentorPosition(world.size, faction), contractBoardPosition(world.size, faction),
      bountyOfficerPosition(world.size, faction), ...(patrol.sites ?? []).map(id => points[id]),
    ];
  }
  const quests = patrolMarkers('stonewatch');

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
    const occupied = [marker(player, 12 * Math.max(.88, unit)), ...quests.map(p => marker(p, 7 * unit, 8.5 * unit))];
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

  it.each([
    [20261127, 538, villages[0]], [20261127, 321, villages[0]], [20261127, 306, villages[0]],
    [20261127, 236, { x: 307, z: 79.5 }], [20261127, 236, { x: 362, z: 271.5 }],
    [1, 236, { x: 531, z: 245 }], [0, 236, { x: 429.5, z: 246.5 }],
  ] as const)('种子 %i、边长 %i 的总览同时标全矿脉和四个独立林场，点组可展开（%#）', (seed, side, player) => {
    const world = seed === map.seed ? map : generateMap(seed);
    const { ctx, text } = recordingCanvas();
    const scale = side / world.size;
    const frame = paintMapLabels(ctx, world, side, scale, center, player, 0, quests);
    checkResourceHits(frame);
    const { markers } = frame;
    const objects = world.sites!.objects.filter(n => n.mine || n.kind === 'timber');
    expect(markers.flatMap(m => m.nodes.map(n => n.id)).sort()).toEqual(objects.map(n => n.id).sort());
    expect(markers.filter(m => m.nodes[0].kind === 'timber').map(m => m.nodes.length)).toEqual([4, 4, 4, 4]);
    if (side >= 306) {
      for (const [, name] of FOREST_SITES) expect(text.filter(t => t.name === name)).toHaveLength(1);
      expect(Math.abs(markers.find(m => m.nodes.some(isSilver))!.x - side / 2)).toBeLessThan(5);
    }
    for (const m of markers) {
      expect(new Set(m.nodes.map(n => n.id.split('_')[1])).size).toBe(1);
      if (!isSilver(m.nodes[0])) {
        expect(new Set(m.nodes.map(n => n.mine ?? n.kind)).size).toBe(1);
        expect(Math.sign(m.x - side / 2)).toBe(Math.sign(m.anchor.x - center.x));
      }
      if (m.nodes.length === 1) continue;
      const zoom = Math.min(mineGroupScale(m, side, scale), 8 * scale);
      const clamp = (v: number) => Math.max(side / (2 * zoom), Math.min(world.size - side / (2 * zoom), v));
      const focus = { x: clamp(m.anchor.x), z: clamp(m.anchor.z) };
      const expanded = paintMapLabels(ctx, world, side, zoom, focus, player, 0, quests);
      for (const n of m.nodes) {
        const at = expanded.markers.find(t => t.nodes.includes(n))!;
        expect(expanded.hitResource(at)?.nodes).toEqual([n]);
      }
    }
  });

  it.each([
    [20261127, 306, .755092, { x: 290.874, z: 316.032 }, { x: 177.5, z: 290.5 }],
    [20261127, 321, .783925, { x: 272.618, z: 373.879 }, { x: 385.5, z: 578.5 }],
    [1234, 306, 306 / 724, center, villages[0]],
  ] as const)('种子 %i、边长 %i 时点任务菱形和描边不触发资源导航或放大', (seed, side, scale, focus, player) => {
    const world = seed === map.seed ? map : generateMap(seed);
    const points = patrolMarkers('stonewatch', world);
    const frame = paintMapLabels(recordingCanvas().ctx, world, side, scale, focus, player, 0, points);
    checkResourceHits(frame);
    for (const q of points) {
      const x = side / 2 + (q.x - focus.x) * scale, z = side / 2 + (q.z - focus.z) * scale;
      for (const [dx, dz] of [[0, 0], [5, 0], [-5, 0], [0, 6], [0, -6]]) {
        expect(frame.hitResource({ x: x + dx, z: z + dz })).toBeUndefined();
      }
    }
  });

  it.each([
    [20261127, 236, 'stonewatch', .4750911, { x: 431.224, z: 268.947 }, { x: 221, z: 330 }],
    [0, 236, 'stonewatch', .4998949, { x: 289.703, z: 276.893 }, { x: 499.5, z: 392.5 }],
    [20261127, 236, 'tidebound', .509067, { x: 268.648, z: 259.698 }, { x: 149.5, z: 462.5 }],
    [20261127, 236, 'tidebound', .491106, { x: 265.741, z: 435.599 }, { x: 467.5, z: 458.5 }],
    [20261127, 236, 'tidebound', .492802, { x: 259.632, z: 427.309 }, { x: 311.5, z: 368.5 }],
    [20261127, 198, 'stonewatch', .341851, { x: 305.355, z: 380.996 }, villages[0]],
    [20261127, 198, 'stonewatch', .324361, { x: 309.945, z: 352.158 }, { x: 489.5, z: 286.5 }],
    [5225176, 198, 'stonewatch', .359300, { x: 294.760, z: 300.570 }, { x: 391.5, z: 459.5 }],
  ] as const)('极窄横屏平移到林场或矿区边缘时保留可见资源（第 %# 组）', (seed, side, faction, scale, focus, player) => {
    const world = seed === map.seed ? map : generateMap(seed);
    const { ctx, text } = recordingCanvas();
    const frame = paintMapLabels(ctx, world, side, scale, focus, player, 0, patrolMarkers(faction, world));
    checkResourceHits(frame);
    const { markers } = frame;
    for (const n of world.sites!.objects) {
      if (!n.mine && n.kind !== 'timber') continue;
      if (Math.max(Math.abs(n.x - focus.x), Math.abs(n.z - focus.z)) * scale > side / 2) continue;
      expect(markers.filter(m => m.nodes.includes(n)), n.id).toHaveLength(1);
    }
    for (const m of markers) {
      const b = markerBounds(m, m.nodes);
      expect(b.x >= b.rx && b.x + b.rx <= side && b.z >= b.rz && b.z + b.rz <= side, m.nodes[0].id).toBe(true);
      expect(text.filter(t => Math.abs(t.x - b.x) < t.rx + b.rx && Math.abs(t.z - b.z) < t.rz + b.rz)).toEqual([]);
    }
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
