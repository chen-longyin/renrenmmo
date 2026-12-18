import { expect, it } from 'vitest';
import { BAG_SIZE, FIELD_LOOT, FOREST_SITES, ITEMS, SHOP_GOODS, TREASURE_LOOT, bagTotals, decodeClientMsg,
  generateMap, isWalkable, prepareForestry, readBag, riverBank } from '../src';

it('林木沿用原树格，营火在空地上，四处林场分别有四树一火', () => {
  const map=generateMap(20261127);
  const all=map.sites!.objects;
  expect(new Set(all.map(o=>o.id)).size).toBe(all.length);
  for (const [key,name] of FOREST_SITES) {
    const at=map.expansion!.discoveries.find(d=>d.name===name)!;
    const trees=all.filter(o=>o.id.startsWith('timber_'+key+'_'));
    const fire=all.find(o=>o.id==='hearth_'+key)!;
    expect(trees).toHaveLength(4);
    expect(fire.kind).toBe('hearth');
    expect(isWalkable(map,fire.x,fire.z)).toBe(true);
    expect(map.sites!.props.every(o=>Math.hypot(o.x-fire.at.x,o.z-fire.at.z)>2)).toBe(true);
    expect(fire.z>=at.z || Math.abs(fire.x-at.x)>=5 || fire.z<=at.z-6).toBe(true);
    for (const o of [...trees,fire]) {
      expect(riverBank(map,o.x,o.z)).toBe(riverBank(map,at.x,at.z));
      expect(isWalkable(map,o.at.x,o.at.z)).toBe(true);
      if (o.kind==='timber') {
        expect(isWalkable(map,o.x,o.z)).toBe(false);
        expect(map.obstacles.some(b=>b.kind==='tree' && b.x+.5===o.x && b.z+.5===o.z)).toBe(true);
      }
    }
  }
  expect(all.filter(o=>o.kind==='campfire')).toHaveLength(6);
});

it('只接收明确的劈柴、点火意图，拒绝附带奖励、倒计时、无效编号与跨场景请求', () => {
  const req={t:'campAction',action:'split',id:'hearth_dew',requestId:1};
  for (const action of ['light','split'])
    expect(decodeClientMsg(JSON.stringify({...req,action}))).toEqual({...req,action});
  for (const bad of [{action:'chop'},{until:1},{count:99},{id:'camp_outer_west'},{id:'hearth_!'},
    {id:'hearth_'+'a'.repeat(34)},{requestId:0},{requestId:'7'},{requestId:1.1},{requestId:1e16}])
    expect(decodeClientMsg(JSON.stringify({...req,...bad}))).toBeNull();
});

it('木料只从林场产出，满包时可以复用耗尽的原木格，放不下两份时不扣料', () => {
  for (const item of ['wood_log','firewood'] as const) {
    expect(ITEMS[item].stackSize).toBe(99);
    expect(ITEMS[item].sellPrice).toBeUndefined();
    expect([...FIELD_LOOT,...TREASURE_LOOT,...SHOP_GOODS]).not.toContain(item);
  }
  const one=readBag({blade_1:BAG_SIZE-1,wood_log:1});
  const split=prepareForestry(one,'split');
  if (typeof split==='string') throw Error(split);
  expect(bagTotals(split)).toMatchObject({firewood:2});
  expect(bagTotals(split).wood_log).toBeUndefined();
  expect(bagTotals(one).wood_log).toBe(1);
  const two=readBag({blade_1:BAG_SIZE-2,wood_log:2,firewood:98});
  expect(prepareForestry(two,'split')).toBe('bagFull');
  expect(bagTotals(two)).toMatchObject({wood_log:2,firewood:98});
  expect(prepareForestry(one,'light')).toBe('materials');
  expect(prepareForestry(readBag({blade_1:BAG_SIZE}),'chop')).toBe('bagFull');
});
