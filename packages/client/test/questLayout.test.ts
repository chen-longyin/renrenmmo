import { expect, it } from 'vitest';
import { questPlacement } from '../src/questLayout';
import type { QuestRect } from '../src/questLayout';

const rect = (left: number, top: number, width: number, height: number): QuestRect => ({ left, top, right: left + width, bottom: top + height });

function expectClear(layout: QuestRect | null, bounds: QuestRect, obstacles: QuestRect[]): asserts layout is QuestRect {
  expect(layout).not.toBeNull();
  expect(layout!.left).toBeGreaterThanOrEqual(bounds.left);
  expect(layout!.right).toBeLessThanOrEqual(bounds.right);
  expect(layout!.top).toBeGreaterThanOrEqual(bounds.top);
  expect(layout!.bottom).toBeLessThanOrEqual(bounds.bottom);
  expect(layout!.bottom - layout!.top).toBeGreaterThanOrEqual(48);
  for (const r of obstacles) {
    expect(layout!.right <= r.left - 8 || layout!.left >= r.right + 8 ||
      layout!.bottom <= r.top - 8 || layout!.top >= r.bottom + 8).toBe(true);
  }
}

it('右侧空间足够时保留小地图下方的位置和尺寸上限', () => {
  const bounds = rect(19, 19, 1242, 762);
  const obstacles = [rect(1101, 19, 160, 160), rect(345, 697, 590, 84)];
  const layout = questPlacement(bounds, 190, 280, { left: 1071, top: 192 }, obstacles);
  expectClear(layout, bounds, obstacles);
  expect(layout).toEqual(rect(1071, 192, 190, 280));
});

it.each([667, 736])('%i×320、115%% HUD 和手枪同时出现时仍保留完整操作行', width => {
  const bounds = rect(11, 11, width - 22, 298);
  const obstacles = [
    rect(width - 127.15, 11, 116.15, 116.15), rect(11, 11, 225.4, 84),
    rect(width / 2 - 125, 4, 250, 36), rect(width - 473.3, 225.05, 462.3, 83.95),
    rect(width - 287.01, 164.1, 269.1, 59.8), rect(11, 165.9, width - 493.51, 43.98),
  ];
  const layout = questPlacement(bounds, 145, 140, { left: width - 156, top: 140.15 }, obstacles);
  expectClear(layout, bounds, obstacles);
});

it('目标栏和首领提示占用上方时从中间空位排布，不挤到目标头像上', () => {
  const bounds = rect(11, 11, 645, 298);
  const obstacles = [rect(11, 11, 225.4, 84), rect(245, 20, 197.8, 77), rect(208.5, 94.9, 250, 36),
    rect(539.85, 11, 116.15, 116.15), rect(193.7, 225.05, 462.3, 83.95),
    rect(380, 164.1, 269.1, 59.8), rect(11, 165.9, 173.5, 43.98)];
  expectClear(questPlacement(bounds, 145, 140, { left: 511, top: 140.15 }, obstacles), bounds, obstacles);
});

it.each([[145, 140], [128, 114]])('横屏 %i×%i 的日志在键盘出现后避让聊天，不保留已隐藏的换弹栏占位', (width, height) => {
  const bounds = rect(11, 11, 822, 141);
  const obstacles = [rect(11, 11, 196, 73), rect(732, 11, 101, 101), rect(297, 4, 250, 36), rect(11, 105, 650, 50)];
  const layout = questPlacement(bounds, width, height, { left: bounds.right - width, top: 125 }, [...obstacles, rect(0, 0, 0, 0)]);
  expectClear(layout, bounds, obstacles);
  expect(layout!.bottom).toBeLessThanOrEqual(97);
});

it.each([[140, 240], [124, 192]])('竖屏 %i×%i 的日志随聊天记录变高而缩短，收起后恢复原有位置和高度', (width, height) => {
  const bounds = rect(10, 10, 370, 580);
  const map = rect(263.4, 10, 116.6, 116.6);
  const preferred = { left: bounds.right - width, top: 139.6 };
  const layout = questPlacement(bounds, width, height, preferred, [map, rect(10, 225.34, 370, 123.34)]);
  expectClear(layout, bounds, [map, rect(10, 225.34, 370, 123.34)]);
  expect(layout!.bottom).toBeCloseTo(217.34);
  expect(questPlacement(bounds, width, height, preferred, [map])).toEqual(rect(preferred.left, preferred.top, width, height));
});

it('边缘可用位置不随传入障碍的顺序改变', () => {
  const bounds = rect(0, 0, 400, 300), preferred = { left: 250, top: 100 };
  const obstacles = [rect(250, 0, 150, 180), rect(0, 240, 400, 60)];
  expect(questPlacement(bounds, 145, 140, preferred, obstacles))
    .toEqual(questPlacement(bounds, 145, 140, preferred, [...obstacles].reverse()));
});

it('不可见或无法容纳窗口的视口不生成越界位置', () => {
  expect(questPlacement(rect(0, 0, 0, 0), 140, 240, { left: 0, top: 0 }, [])).toBeNull();
  expect(questPlacement(rect(0, 0, 100, 100), 140, 240, { left: 0, top: 0 }, [])).toBeNull();
});
