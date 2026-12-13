import { expect, it } from 'vitest';
import { partyPlacement, partyChatLimit, partyKeyboardVisible } from '../src/partyLayout';
import type { QuestRect } from '../src/questLayout';

const rect = (left: number, top: number, width: number, height: number): QuestRect => ({ left, top, right: left + width, bottom: top + height });

it('桌面固定在本人头像下面，同排目标较高时避开目标边缘', () => {
  expect(partyPlacement(rect(8, 8, 1424, 884), rect(19, 19, 224, 64), 280, 440,
    [rect(260, 26, 196, 78)], [rect(19, 620, 320, 200)]))
    .toEqual(rect(19, 112, 280, 440));
});

it('手机竖屏避开上下排列的目标头像，并在聊天之上给套装状态留空', () => {
  const result = partyPlacement(rect(8, 8, 374, 828), rect(11, 11, 216, 70), 216, 440,
    [rect(11, 98, 180, 65)], [rect(11, 540, 220, 200)], 34);
  // 目标栏与本人头像之间的间隙不足以放入标题，也不能让面板截断在这条缝隙里。
  expect(result.top).toBe(171);
  expect(result.bottom).toBe(490);
});

it('手机横屏按动作栏和综合聊天的实际边界限制高度', () => {
  const result = partyPlacement(rect(8, 8, 828, 374), rect(11, 11, 186, 70), 250, 260,
    [rect(214, 11, 164, 70)], [rect(11, 280, 200, 50), rect(380, 295, 453, 84)]);
  expect(result).toEqual(rect(11, 89, 250, 183));
});

it('软键盘可视视口、窄屏和放大 HUD 不越出视口', () => {
  const bounds = rect(8, 120, 304, 260);
  const result = partyPlacement(bounds, rect(11, 100, 216, 12), 322, 440, [], []);
  expect(result).toEqual(rect(8, 120, 304, 260));
});

it('右侧的小地图和冒险日志不会把左侧队伍整体往下推', () => {
  const result = partyPlacement(rect(8, 8, 374, 828), rect(11, 11, 200, 64), 200, 440,
    [rect(254, 11, 125, 125), rect(234, 150, 145, 280)], []);
  expect(result).toEqual(rect(11, 83, 200, 440));
});


it('844×390、115% HUD 优先保留队伍入口和护盾，再按剩余空间显示最近 20 条消息', () => {
  const bounds = rect(8, 8, 828, 374), anchor = rect(11, 11, 213.9, 69);
  const target = rect(234.1, 11, 188.6, 80.6), scale = 1.15;
  const width = 224 * scale, controls = 36 + scale, status = 25, entry = 46;
  const reserved = partyPlacement(bounds, anchor, width, entry, [target], [], status, entry);
  const cap = partyChatLimit(379, controls, reserved.bottom, status, scale);
  expect(cap).toBeLessThan(20 * 8 + 2);
  const height = controls + cap * scale;
  const chat = rect(11, 379 - height, 130 * scale, height);
  const layout = partyPlacement(bounds, anchor, width, 230, [target], [chat], status, entry);
  expect(layout.top).toBeCloseTo(target.bottom + 8);
  expect(layout.bottom - layout.top).toBeGreaterThanOrEqual(entry);
  expect(layout.bottom + 8 + status).toBeLessThanOrEqual(chat.top - 8 + .01);
  expect(layout.bottom).toBeLessThan(bounds.bottom);
});

it('折叠入口和护盾状态先预留，再按 HUD 缩放计算聊天剩余高度', () => {
  expect(partyChatLimit(379, 37, 155, 25, 1)).toBe(146);
  expect(partyChatLimit(379, 37, 155, 25, 1.15)).toBeCloseTo(146 / 1.15);
  expect(partyChatLimit(200, 50, 180, 25, 1)).toBe(0);
});

it('底部空间不足时仍保留完整入口，不再跳过聊天挤到屏幕底部', () => {
  const layout = partyPlacement(rect(8, 8, 828, 374), rect(11, 11, 214, 96), 287, 260,
    [], [rect(11, 150, 299, 224)], 25, 52);
  expect(layout).toEqual(rect(11, 115, 287, 52));
});

it('键盘只缩小可视视口时启用避让，收起后恢复', () => {
  const before = { width: 390, height: 844 };
  expect(partyKeyboardVisible(before, before, { height: 420, offsetTop: 0, scale: 1 })).toBe(true);
  expect(partyKeyboardVisible(before, before, { height: 420, offsetTop: 424, scale: 1 })).toBe(true);
  expect(partyKeyboardVisible(before, before, { height: 844, offsetTop: 0, scale: 1 })).toBe(false);
});

it('键盘同时缩小布局与可视视口时仍使用聚焦前高度', () => {
  expect(partyKeyboardVisible({ width: 390, height: 844 }, { width: 390, height: 420 },
    { height: 420, offsetTop: 0, scale: 1 })).toBe(true);
});

it('未聚焦、转屏和双指放大页面不误判为键盘', () => {
  const before = { width: 390, height: 844 };
  expect(partyKeyboardVisible(null, before, { height: 420, offsetTop: 0 })).toBe(false);
  expect(partyKeyboardVisible(before, { width: 844, height: 390 }, { height: 390, offsetTop: 0 })).toBe(false);
  expect(partyKeyboardVisible(before, before, { height: 422, offsetTop: 0, scale: 2 })).toBe(false);
});
