import { describe, expect, it } from 'vitest';
import { generateMap, IRON_ISLE, type Point } from '@mmo/shared';
import { hitMineMarker, isSilver, layoutMineMarkers, mapResources, markerBounds, mineGroupScale, resourceActive } from '../src/mineMarkers';

const center = { x: 362, z: 362 };
const mines = (seed: number) => generateMap(seed).sites!.objects.filter(o => o.mine);
const standard = mines(20261127), sameRow = mines(5225176);

describe('世界地图矿脉排版与点选', () => {
  it.each([236, 321, 570])('边长 %i 时避让人物，边缘图标留在画布内且不改变真实落点', side => {
    const node = standard.find(n => n.mine === 'core')!;
    const scale = side / 724;
    const layout = (player: Point, focus: Point) => layoutMineMarkers([node], player, focus, scale, side)[0];
    expect(layout(center, node)).toMatchObject({ x: side / 2, z: side / 2 });
    expect(layout(node, node).x).toBeCloseTo(side / 2 + 28);
    const edge = layout(node, { x: node.x - (side / 2 - 10) / scale, z: node.z });
    expect(edge.x).toBeCloseTo(side - 10 - 28);
    expect(edge.anchor).toBe(node);
    expect(hitMineMarker([edge], edge)?.nodes[0]).toBe(node);
  });

  it.each([
    [sameRow, 'tidebound', 306, 459, 400.5], [sameRow, 'tidebound', 321, 462, 400.5],
    [standard, 'stonewatch', 306, 221.5, 391], [standard, 'stonewatch', 321, 224.5, 391],
  ] as const)('同侧普通矿可分别选中（第 %# 组）', (nodes, faction, side, x, z) => {
    const markers = layoutMineMarkers(nodes, { x, z }, center, side / 724, side);
    for (const suffix of ['e', 'h']) {
      const node = nodes.find(n => n.id === 'mine_' + faction + '_' + suffix)!;
      const marker = markers.find(m => m.nodes.includes(node))!;
      expect(marker.nodes).toEqual([node]);
      for (const dx of [-5, 0, 5]) {
        expect(hitMineMarker(markers, { x: marker.x + dx, z: marker.z })?.nodes[0]).toBe(node);
      }
    }
  });

  it('合并图标按筛选结果计数，放大后能分别点选五处精铁矿', () => {
    const silver = standard.filter(isSilver);
    const [group] = layoutMineMarkers(silver, IRON_ISLE, center, 306 / 724, 306);
    expect(group.nodes).toEqual(silver);
    expect(group.anchor).toEqual(IRON_ISLE);
    expect(hitMineMarker([group], { x: group.x + 10, z: group.z + 6 })).toBe(group);
    const expanded = layoutMineMarkers(silver, IRON_ISLE, group.anchor, mineGroupScale(group, 306, 306 / 724), 306);
    expect(expanded).toHaveLength(5);
    for (const marker of expanded) expect(hitMineMarker(expanded, marker)?.nodes).toEqual([marker.anchor]);
  });

  it('数量角标靠近另一处矿脉时，点角标外沿仍属于合并图标', () => {
    const group = { x: 80, z: 60, anchor: IRON_ISLE, nodes: standard.filter(isSilver) };
    const single = { x: 110, z: 66, anchor: standard[7], nodes: [standard[7]] };
    expect(hitMineMarker([single, group], { x: 97, z: 66 })).toBe(group);
    expect(hitMineMarker([group, single], { x: 105, z: 66 })).toBe(single);
  });

  it('紧凑图标只在缩放后的数量角标内优先命中矿群', () => {
    const group = { x: 80, z: 60, anchor: IRON_ISLE, nodes: standard.filter(isSilver), iconScale: .8 };
    const single = { x: 104, z: 65, anchor: standard[7], nodes: [standard[7]] };
    expect(hitMineMarker([single, group], { x: 94, z: 65 })).toBe(group);
    expect(hitMineMarker([group, single], { x: 97, z: 65 })).toBe(single);
  });

  it('合并后没有更大的空位时，原矿点和新矿点都能从原来的位置展开', () => {
    const [first, second] = standard.filter(n => n.mine === 'normal');
    const nodes = [first, { ...second, x: first.x + 1, z: first.z }];
    const inSlot = (b: ReturnType<typeof markerBounds>) =>
      Math.abs(b.x - 100) + b.rx <= 9 && Math.abs(b.z - 100) + b.rz <= 9;
    const markers = layoutMineMarkers(nodes, center, first, .5, 200, inSlot);
    expect(markers).toHaveLength(1);
    const [group] = markers;
    expect(inSlot(markerBounds(group, group.nodes))).toBe(true);
    expect(hitMineMarker(markers, { x: 100, z: 100 })?.nodes).toEqual(nodes);
    const expanded = layoutMineMarkers(nodes, center, group.anchor, mineGroupScale(group, 200, .5), 200);
    expect(expanded.map(m => m.nodes)).toEqual([[nodes[0]], [nodes[1]]]);
  });

  it('放大后人物和矿点挤在左上角，不把附近的矿和远处的矿合并', () => {
    const markers = layoutMineMarkers(standard, { x: 197.5, z: 245.25 }, { x: 239.37, z: 288.07 }, 2.131, 236);
    for (const id of ['mine_stonewatch_a', 'mine_stonewatch_b']) {
      const marker = markers.find(m => m.nodes.some(n => n.id === id))!;
      expect(marker.nodes).toHaveLength(1);
      expect(hitMineMarker(markers, marker)?.nodes[0].id).toBe(id);
    }
  });

  it.each([236, 306, 321, 570])('边长 %i 下各矿只出现一次，合并后可展开整组，画外矿不能点选', side => {
    const scale = side / 724;
    const player = { x: 249, z: 362 };
    const markers = layoutMineMarkers(standard, player, center, scale, side);
    expect(markers.flatMap(m => m.nodes.map(n => n.id)).sort()).toEqual(standard.map(n => n.id).sort());
    if (side <= 306) expect(markers.some(m => m.nodes.length > 1 && !m.nodes.some(isSilver))).toBe(true);
    for (const m of markers) {
      expect(hitMineMarker(markers, m)).toBe(m);
      for (const other of markers) if (other !== m) {
        expect(Math.hypot(m.x - other.x, m.z - other.z)).toBeGreaterThanOrEqual(24);
      }
      if (m.nodes.length === 1) continue;
      const zoom = mineGroupScale(m, side, scale);
      const expanded = layoutMineMarkers(standard, player, m.anchor, zoom, side);
      expect(zoom).toBeGreaterThan(scale);
      for (const n of m.nodes) expect(expanded.some(t => t.nodes.length === 1 && t.nodes[0] === n)).toBe(true);
    }
    const hidden = layoutMineMarkers(standard.filter(isSilver), player, center, 3, side);
    expect(hitMineMarker(hidden, { x: side / 2, z: 0 })).toBeUndefined();
  });
});

const forest = generateMap(20261127).sites!.objects;
it('打开地图同时显示矿点和林场，近图补充火塘，单项筛选不改变默认内容', () => {
  const all = mapResources(forest, .45);
  expect(all.filter(n => n.mine)).toHaveLength(25);
  expect(all.filter(n => n.kind === 'timber')).toHaveLength(16);
  expect(all).toHaveLength(41);
  expect(mapResources(forest, 2).filter(n => n.kind === 'hearth')).toHaveLength(4);
  for (const [filter, count] of [
    ['mines', 25], ['normal', 16], ['rich', 4], ['refined', 5], ['timber', 16], ['hearth', 4],
  ] as const) expect(mapResources(forest, .45, filter)).toHaveLength(count);
  expect(mapResources(forest, .45)).toEqual(all);
});

it('单点和角标使用相同的可采状态，火塘的倒计时表示火焰仍在燃烧', () => {
  const state = { phase: 'cooldown', generation: 1, until: 1000, id: 'test' } as const;
  for (const kind of ['mine', 'timber', 'hearth'] as const) {
    const node = forest.find(n => n.kind === kind)!;
    expect(resourceActive(node, state, 999)).toBe(kind === 'hearth');
    expect(resourceActive(node, state, 1000)).toBe(kind !== 'hearth');
    expect(resourceActive(node, { ...state, phase: 'opening' }, 1001)).toBe(false);
  }
});

it.each([206,236,321,570])('边长 %i 时四个林场分组准确，营火和放大后的每棵树均可点选',side=>{
  const trees=forest.filter(o=>o.kind==='timber'), fires=forest.filter(o=>o.kind==='hearth');
  const scale=side/724;
  for (const player of [...fires,...trees]) {
    const camps=layoutMineMarkers(fires,player,center,scale,side);
    expect(camps).toHaveLength(4);
    for (const camp of camps) expect(hitMineMarker(camps,camp)?.nodes).toEqual([camp.anchor]);
    const groups=layoutMineMarkers(trees,player,center,scale,side);
    expect(groups).toHaveLength(4);
    for (const group of groups) {
      expect(group.nodes).toHaveLength(4);
      expect(new Set(group.nodes.map(n=>n.id.split('_')[1])).size).toBe(1);
      expect(hitMineMarker(groups,group)).toBe(group);
      const expanded=layoutMineMarkers(trees,player,group.anchor,Math.min(8*scale,mineGroupScale(group,side,scale)),side);
      for (const tree of group.nodes) {
        const marker=expanded.find(m=>m.nodes.includes(tree))!;
        expect(hitMineMarker(expanded,marker)?.nodes).toEqual([tree]);
      }
    }
  }
});
