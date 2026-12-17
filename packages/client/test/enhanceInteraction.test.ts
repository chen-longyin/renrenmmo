import { describe, expect, it, vi } from 'vitest';
import { ENHANCE_ERRORS, putInBag, readBag } from '@mmo/shared';
import type { Bag, ItemId } from '@mmo/shared';
import { InteractionView } from '../src/interactionView';
import { EnhancePanel } from '../src/enhancePanel';
import { chestOpened } from '../src/interactionFeedback';

function setup() {
  const bag = readBag({ gold: 100, blade_1: 1 });
  const object = { id: 'forge_test', kind: 'forge', faction: 'stonewatch', at: { x: 0, z: 0 } };
  const panel = { open: true, activity: vi.fn(), inventory: vi.fn(), feedback: vi.fn(), runes: vi.fn() };
  const send = vi.fn(), cue = vi.fn(), forgeFx = vi.fn();
  const view: InteractionView = Object.create(InteractionView.prototype);
  Object.assign(view, { selected: object, bag, hud: { characterClass: 'adventurer' }, forgeEligible: true, state: null, attempt: null,
    requestId: 0, forgePhase: 'idle', pending: false, forgePanel: panel, send, cue, effects: { forge: forgeFx },
    pouch: {}, offer: null, runePending: false, notify: vi.fn() });
  const enhance = (index = 0, item: ItemId = 'blade_1', target = 1) =>
    Reflect.apply(Reflect.get(view, 'enhance'), view, [index, item, target]);
  return { view, bag, panel, send, cue, forgeFx, enhance };
}

describe('强化请求的客户端确认顺序', () => {
  it('骑士只能强化本职业和通用装备，筛选后使用原格，换成异职业装备清除旧选择', () => {
    const panel: EnhancePanel = Object.create(EnhancePanel.prototype);
    const send = vi.fn();
    Object.assign(panel, { element: { hidden: true, dataset: { page: 'detail' } }, classId: 'knight',
      phase: 'idle', mode: 'gold', blocked: false, onEnhance: send, bag: readBag({}) });
    const slots = [{ item: 'bow_1', count: 1 }, null, { item: 'knight_blade_7', count: 1 },
      { item: 'scavenger_chest', count: 1 }] as const;
    panel.inventory({ gold: 100, slots: [...slots] }, {}, {});
    expect(panel['stackAt'](0)).toBeUndefined();
    expect(panel['stackAt'](2)?.item).toBe('knight_blade_7');
    expect(panel['stackAt'](3)?.item).toBe('scavenger_chest');
    panel['selectedIndex'] = 2;
    panel['enhance']();
    expect(send).toHaveBeenCalledWith(2, 'knight_blade_7', 1, 'gold');
    panel.inventory({ gold: 100, slots: [null, null, slots[0]] }, {});
    expect(panel['selectedIndex']).toBeUndefined();
    expect(panel.element.dataset.page).toBe('list');
    panel['enhance']();
    expect(send).toHaveBeenCalledOnce();
  });

  it('跨职业强化不发送请求，也不锁住下一次合法强化', () => {
    const { view, panel, send, enhance } = setup();
    view.inventory({ gold: 100, slots: [{ item: 'bow_1', count: 1 }, { item: 'blade_1', count: 1 }] });
    enhance(0, 'bow_1');
    expect(send).not.toHaveBeenCalled();
    expect(panel.feedback).toHaveBeenCalledWith(ENHANCE_ERRORS.item, false);
    enhance(1);
    expect(send).toHaveBeenCalledOnce();
  });

  it('七阶升至 +10 缺一锭时即使有金币也不提交，凑足后允许零金币强化', () => {
    const { view, send, panel } = setup();
    const bag = readBag({ gold: 10000 });
    putInBag(bag, 'blade_7', 1, undefined, 9, 'gem_red_2');
    putInBag(bag, 'forge_ingot', 419);
    view.inventory(bag);
    view['enhance'](0, 'blade_7', 10, 'ingot');
    expect(send).not.toHaveBeenCalled();
    expect(panel.feedback).toHaveBeenLastCalledWith(ENHANCE_ERRORS.ingots, false);
    putInBag(bag, 'forge_ingot', 1);
    view.inventory({ ...bag, gold: 0 });
    view['enhance'](0, 'blade_7', 10, 'ingot');
    expect(send).toHaveBeenCalledWith({ t: 'enhance', id: 'forge_test', index: 0, item: 'blade_7',
      target: 10, mode: 'ingot', requestId: 1, gem: 'gem_red_2' });
  });

  it('连点只发一次，普通背包更新不解除等待，确认后才播成功反馈', () => {
    const { view, bag, panel, send, cue, forgeFx, enhance } = setup();
    enhance(); enhance();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ t: 'enhance', id: 'forge_test', index: 0, item: 'blade_1', target: 1, mode: 'gold', requestId: 1 });
    expect(cue).not.toHaveBeenCalled();
    view.inventory({ ...bag, gold: 97, slots: [{ item: 'blade_1', count: 1, enhance: 1 }] } as Bag);
    enhance();
    expect(send).toHaveBeenCalledTimes(1);
    view.enhanceResult({ requestId: 1, from: 0, to: 1, success: true, downgraded: false });
    expect(panel.feedback).toHaveBeenLastCalledWith(expect.stringContaining('强化成功'), true);
    expect(cue).toHaveBeenCalledTimes(1);
    expect(forgeFx).toHaveBeenCalledTimes(1);
  });

  it('拒绝回执解锁请求，旧格子目标不会再次送出', () => {
    const { view, panel, send, enhance } = setup();
    enhance();
    view.enhanceError('busy', 1);
    expect(panel.feedback).toHaveBeenCalledWith(expect.stringContaining('上一笔'), false);
    enhance();
    expect(send).toHaveBeenCalledTimes(2);
    view.inventory({ gold: 100, slots: [{ item: 'blade_1', count: 1, enhance: 1 }] });
    view.enhanceError('target', 2);
    enhance();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('旧强化回执与其他交互的错误不能解除当前等待，重复成功不重播', () => {
    const { view, send, enhance, cue } = setup();
    enhance();
    view.enhanceError('busy', 1);
    enhance();
    const success = { requestId: 1, from: 0, to: 1, success: true, downgraded: false };
    view.enhanceResult(success);
    view.enhanceError('target', 1);
    view.error('busy');
    enhance();
    expect(send).toHaveBeenCalledTimes(2);
    expect(cue).not.toHaveBeenCalled();
    view.enhanceResult({ ...success, requestId: 2 });
    view.enhanceResult({ ...success, requestId: 2 });
    expect(cue).toHaveBeenCalledOnce();
  });
});

it('宝箱成功特效仍只随新轮次冷却状态播放', () => {
  const state = { id: 'chest_a', phase: 'cooldown' as const, generation: 2, until: 1000 };
  expect(chestOpened(undefined, state)).toBe(false);
  expect(chestOpened(state, state)).toBe(false);
  expect(chestOpened({ ...state, phase: 'settling', generation: 1 }, state)).toBe(true);
});
