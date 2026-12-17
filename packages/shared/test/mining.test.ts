import { describe, expect, it } from 'vitest';
import {
  bagTotals, decodeClientMsg, decodeServerPacket, EMPTY_ALLOCATION, equipFromBag, gemAttributes, gemCost, ingotCost,
  ITEMS, miningReward, prepareEnhance, prepareSmith, putInBag, readBag, rollWildRune, unequipToBag, weaponGem,
} from '../src';
import type { Bag, Equipment, SmithAction, WeaponSocket } from '../src';

function work(bag: Bag, action: SmithAction) {
  const result = prepareSmith(bag, 'bronze', action);
  if (typeof result === 'string') throw Error(result);
  return result;
}
const target = { index: 0, item: 'blade_7', gem: 'gem_red_3', enhance: 9 } as const;
const forge = { id: 'forge_stonewatch', requestId: 1 };
const decode = (msg: object) => decodeClientMsg(JSON.stringify(msg));

describe('矿石与铁匠', () => {
  it('只对主手开放锭强化，逐级向上取整，高阶武器的整段投入正确', () => {
    const sum = (end: number) => Array.from({length: end}, (_, i) => ingotCost('blade_7', i + 1)).reduce((a,b) => a+b, 0);
    expect([3,5,8,9,10].map(sum)).toEqual([6,18,100,220,640]);
    expect(Array.from({length:10}, (_,i) => ingotCost('dragon_blade', i+1)).reduce((a,b) => a+b, 0)).toBe(736);
    expect(ingotCost('shield_4', 3)).toBe(0);
    expect(ingotCost('blade_1', 10)).toBe(60);
    expect(ingotCost('blade_7', 11)).toBe(0);
  });

  it('保成强化不抽随机数，不动金币、原宝石和符文，锭不足不降级也不改走金币', () => {
    const bag = readBag({ gold: 10000 });
    putInBag(bag, target.item, 1, [{ kind: 'threat', tier: 1 }], 9, target.gem);
    putInBag(bag, 'forge_ingot', 419);
    const upgrade = () => prepareEnhance(bag, 0, target.item, 10, () => { throw Error('不应抽奖'); }, 'ingot');
    expect(upgrade()).toBe('ingots');
    putInBag(bag, 'forge_ingot', 1);
    const result = upgrade();
    if (typeof result === 'string') throw Error(result);
    expect(result).toMatchObject({ success:true, to:10, gold:0, ingots:420 });
    expect(result.bag.slots[0]).toEqual({ ...bag.slots[0], enhance:10 });
    expect(bagTotals(result.bag)).toEqual({ gold:10000, blade_7:1 });
    expect(bagTotals(bag).forge_ingot).toBe(420);
    expect(bag.slots[0]?.enhance).toBe(9);
  });

  it('金币强化失败降级仍保留原宝石和符文', () => {
    const bag = readBag({ gold: 10000 });
    putInBag(bag, target.item, 1, [{ kind: 'threat', tier: 1 }], 9, target.gem);
    const rolls = [.99, 0];
    const result = prepareEnhance(bag, 0, target.item, 10, () => rolls.shift()!);
    if (typeof result === 'string') throw Error(result);
    expect(result.downgraded).toBe(true);
    expect(result.bag.slots[0]).toEqual({ ...bag.slots[0], enhance: 8 });
  });

  it('一次冶炼、升级矿镐和切割均按实际可用格子原子结算', () => {
    const bag = readBag({ iron_ore:18, raw_gem:9 }, undefined, 2);
    expect(prepareSmith(bag, 'bronze', { action:'smelt', count:1 })).toContain('空间');
    const { bag: next } = work(bag, { action:'smelt', count:6 });
    const steel = work(next, { action:'upgrade' });
    expect(steel.pickaxe).toBe('steel');
    expect(prepareSmith(steel.bag, 'steel', { action:'upgrade' })).toContain('已拥有');
    expect([gemCost('gem_red_1'),gemCost('gem_blue_2'),gemCost('gem_green_3')]).toEqual([1,3,9]);
    expect(bagTotals(work(steel.bag,{ action:'cut', gem:target.gem }).bag)[target.gem]).toBe(1);
    const one = readBag({ iron_ore:96 }, undefined, 1);
    expect(miningReward(one,'normal',true)).toBeNull();
    expect(bagTotals(one).iron_ore).toBe(96);
    expect(ITEMS.iron_ore.stackSize).toBe(99);
  });

  it('同款换装、卸下和读档保留宝石，拆卸空间不足时原物不动', () => {
    const bag = readBag({});
    putInBag(bag, target.item, 1, undefined, 9);
    putInBag(bag, target.gem, 1);
    const { bag: next } = work(bag, { ...target, action:'socket' });
    expect(prepareSmith(next,'bronze',{...target,action:'socket'})).toContain('拆下');
    const socket: WeaponSocket = { gem:'gem_green_1' };
    const gear: Equipment = { mainHand:target.item };
    const levels = { mainHand:9 };
    expect(equipFromBag(next,gear,{},target.item,0,levels,socket)).toBe(true);
    expect(next.slots[0]?.gem).toBe('gem_green_1');
    expect(socket.gem).toBe(target.gem);
    expect(unequipToBag(next,gear,{},'mainHand',target.item,levels,socket)).toBe(true);
    expect(socket.gem).toBeUndefined();
    const stored = readBag(bagTotals(next), next.slots, 2);
    const remove = { ...target, action:'remove', index:1 } as const;
    expect(prepareSmith(stored,'bronze',remove)).toContain('空间');
    expect(stored.slots[1]?.gem).toBe(target.gem);
    const result = work(next,remove);
    expect(bagTotals(result.bag)[target.gem]).toBe(1);
    expect(result.bag.slots[1]?.gem).toBeUndefined();
  });

  it('三色增益独立于永久点，敏捷总值封顶 27，蓝宝石只适用于法师武器', () => {
    const points = { ...EMPTY_ALLOCATION, dexterity:11 };
    expect(gemAttributes('archer',points,'gem_green_3').dexterity).toBe(1);
    expect(gemAttributes('mage',points,'gem_blue_3').intelligence).toBe(3);
    expect(gemAttributes('knight',points,'gem_red_3').strength).toBe(3);
    expect(weaponGem('blade_1','gem_blue_2')).toBeUndefined();
    expect(weaponGem('mage_staff_1','gem_blue_2')).toBe('gem_blue_2');
    expect(points.dexterity).toBe(11);
  });

  it('拒绝额外奖励、伪造费用、无编号请求、错孔、非法数量和非武器保成', () => {
    const ask = { ...forge, t:'smith', ...target, action:'socket' };
    const enhance = { ...forge, t:'enhance', ...target, target:10, mode:'ingot' };
    const { enhance: _, ...order } = enhance;
    expect(decode(ask)).toEqual(ask);
    expect(decode(order)).toEqual(order);
    for (const invalid of [{...ask, count:5}, {...ask, gem:'gem_blue_2'}, {...ask, index:40},
      {...ask, requestId:0}, {...order, mode:undefined}, {...order, requestId:undefined},
      {...order, gold:0}, {...order, item:'shield_4', gem:undefined}, {...order, mode:'free'},
      ...[0,1.5,1321].map(count=>({...forge,t:'smith',action:'smelt',count}))]) expect(decode(invalid)).toBeNull();
  });

  it('普通与精锐符文独立判定并覆盖临界值，地面符文不能塞入普通格', () => {
    const seq = (...values:number[]) => () => values.shift()!;
    expect(rollWildRune(false,seq(.01))).toBeUndefined();
    expect(rollWildRune(false,seq(.009,.99))).toBe('rune_threat_1');
    expect(rollWildRune(true,seq(.025))).toBeUndefined();
    expect(rollWildRune(true,seq(.024,0,.299))).toBe('rune_critRate_2');
    expect(rollWildRune(true,seq(.024,0,.3))).toBe('rune_critRate_1');
    expect(putInBag(readBag({}), 'rune_threat_1',1)).toBe(0);
  });

  it('金币和锭强化必须明确费用方式，往返消息只接受正安全整数编号', () => {
    const legacy = { t: 'enhance', id: forge.id, index: 0, item: 'blade_1', target: 2 };
    expect(decode(legacy)).toBeNull();
    expect(decode({ ...legacy, requestId: 1 })).toBeNull();
    const result = { t: 'enhanceResult', index: 0, item: 'blade_1', from: 1, to: 1,
      success: false, downgraded: false, gold: 4 };
    const error = { t: 'enhanceError', reason: 'item' };
    for (const mode of ['gold', 'ingot']) {
      const valid = { ...legacy, mode, requestId: 3, gem: 'gem_red_3' };
      expect(decode(valid)).toEqual(valid);
      for (const requestId of [undefined, null, 0, -1, 1.5, '3', Number.MAX_SAFE_INTEGER + 1]) {
        expect(decode({ ...legacy, mode, requestId })).toBeNull();
        expect(decodeServerPacket(JSON.stringify([{ ...error, requestId }, { ...result, requestId }]))).toEqual([]);
      }
    }
    const replies = [{ ...error, requestId: 2 }, { ...result, requestId: 3 }];
    expect(decodeServerPacket(JSON.stringify(replies))).toEqual(replies);
  });
});
