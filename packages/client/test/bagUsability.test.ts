import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBag } from '@mmo/shared';
import { BagPanel } from '../src/bag';
import { Hud } from '../src/hud';
import { equipmentPreview } from '../src/itemTooltip';

afterEach(() => vi.unstubAllGlobals());

describe('穿戴请求确认', () => {
  it('等待回执时保留详情高度，恢复操作后交回布局计算', () => {
    const panel = setup().hud['bag'];
    const detail = panel['detail'];
    Object.defineProperty(detail, 'offsetHeight', { value: 165 });
    panel['pendingEquip'] = 1;
    panel['render']();
    expect(detail.style.minHeight).toBe('165px');
    panel.finishEquip(1);
    panel['render']();
    expect(detail.style.minHeight).toBe('');
  });

  function equipPanel() {
    const bag: BagPanel = Object.create(BagPanel.prototype);
    const send = vi.fn(() => true);
    const slots = readBag({}, [{ item: 'mage_staff_1', count: 1, enhance: 10 }]);
    Object.assign(bag, {
      alive: true, nextEquipId: 1, onEquip: send, bag: slots, element: { hidden: true },
      tooltip: { setEquipment: vi.fn(), hide: vi.fn() }, notice: { textContent: '' },
      discardDialog: { pending: false, inventory: vi.fn(), close: vi.fn(), reset: vi.fn() },
      preview: { hide: vi.fn() },
    });
    const equip = () => bag['requestEquip']('mage_staff_1', 0);
    return { bag, slots, send, equip };
  }

  it('重复点击、关面板、无关背包刷新与过期回执都不会再次穿戴', () => {
    const { bag, slots, send, equip } = equipPanel();
    equip();
    equip();
    bag.hide();
    bag.setInventory({ ...slots, gold: 100 }, { mainHand: 'mage_staff_1' });
    bag.finishEquip(2, 'busy');
    equip();
    expect(send.mock.calls).toEqual([['mage_staff_1', 0, 1]]);
    bag.finishEquip(1);
    expect(bag['busy']).toBe(false);
    equip();
    bag.finishEquip(1);
    expect(bag['busy']).toBe(true);
    expect(send).toHaveBeenLastCalledWith('mage_staff_1', 0, 2);
  });

  it('发送失败、服务器拒绝和断线均解除等待，断线后不重放', () => {
    const { bag, send, equip } = equipPanel();
    send.mockReturnValueOnce(false);
    equip();
    expect(bag['busy']).toBe(false);
    expect(bag['notice'].textContent).toContain('未发送');
    equip();
    bag.finishEquip(2, 'busy');
    expect(bag['busy']).toBe(false);
    expect(bag['notice'].textContent).toContain('正在保存');
    equip();
    bag.resetBagRequests();
    expect(bag['busy']).toBe(false);
    expect(send).toHaveBeenCalledTimes(3);
  });
});

function setup() {
  // 仅替代 DOM 容器；HUD 法力更新、背包可用性与详情按钮均执行实际代码。
  class Element {
    children: Element[] = [];
    className = '';
    textContent = '';
    disabled = false;
    dataset: Record<string, string> = {};
    style: Record<string, string> = {};
    setAttribute() {}
    append(...children: Element[]) { this.children.push(...children); }
    replaceChildren(...children: Element[]) { this.children = children; }
  }
  vi.stubGlobal('document', { createElement: () => new Element(), createElementNS: () => new Element() });
  const bag: BagPanel = Object.create(BagPanel.prototype);
  const detail = new Element(), closeMenu = vi.fn();
  Object.assign(bag, {
    classId: 'mage', alive: true, canHeal: false, canUseOther: false, canRestoreMana: false,
    canHealReason: '生命已满', bag: readBag({ mana_potion: 3 }), gear: {},
    choice: { item: 'mana_potion', index: 0 }, element: { hidden: false }, detail,
    discardDialog: { pending: false, close: vi.fn() }, closeContextMenu: closeMenu,
    render: () => bag['renderDetail'](equipmentPreview({}, {}, {})),
  });
  const hud: Hud = Object.create(Hud.prototype);
  Object.assign(hud, {
    classId: 'mage', mana: 0, maxMana: 100, currentHp: 100, maxHp: 100,
    potionReadyAt: 0, level: 15, currentItems: { mana_potion: 3 }, skillCooldowns: {},
    manaBar: new Element(), manaText: new Element(), manaFill: new Element(),
    player: { element: { classList: { toggle() {} } } }, bag,
    actionBar: { update: vi.fn() },
  });
  const button = () => detail.children.find(node => node.className === 'armory-actions')!.children[0];
  const update = (mana: number, cooling = false) => {
    Reflect.set(hud, 'potionReadyAt', cooling ? performance.now() + 5000 : 0);
    hud.setMana(mana, 100);
  };
  return { update, button, closeMenu, hud };
}

describe('已打开的法力药水详情', () => {
  it('法力仅在展示时保留最多两位小数', () => {
    const { hud, update } = setup();
    for (const [mana, label] of [[94.5, '94.5'], [94.749999999, '94.75'], [100, '100']] as const) {
      update(mana);
      expect(hud['manaText'].textContent).toBe(`法力 ${label} / 100`);
      expect(hud['mana']).toBe(mana);
    }
  });

  it('仅法力改变也刷新按钮，满法力与缺法力可来回切换且清理旧菜单', () => {
    const s = setup();
    s.update(100);
    expect(s.button()).toMatchObject({ textContent: '法力已满', disabled: true });
    s.closeMenu.mockClear();
    s.update(50);
    expect(s.button()).toMatchObject({ textContent: '使用', disabled: false });
    expect(s.closeMenu).toHaveBeenCalledOnce();
    s.update(100);
    expect(s.button()).toMatchObject({ textContent: '法力已满', disabled: true });
    const button = s.button();
    s.update(100);
    expect(s.button()).toBe(button);
  });
  it('冷却与法力同时改变时按同一份最新状态渲染', () => {
    const s = setup();
    s.update(50, true);
    expect(s.button().disabled).toBe(true);
    s.update(100, false);
    expect(s.button()).toMatchObject({ textContent: '法力已满', disabled: true });
    s.update(50, true);
    expect(s.button()).toMatchObject({ textContent: '使用', disabled: true });
    s.update(50, false);
    expect(s.button()).toMatchObject({ textContent: '使用', disabled: false });
  });
});
