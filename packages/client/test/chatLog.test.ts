import { expect, it } from 'vitest';
import type { ChatMessage } from '@mmo/shared';
import { ChatLog } from '../src/chatLog';

function viewport() {
  const rows: HTMLLIElement[] = [];
  let scrollTop = 0;
  let lineHeight = 20;
  const list = {
    clientHeight: 40,
    get scrollHeight() { return rows.reduce((height, row) => height + row.offsetHeight, 0); },
    get scrollTop() { return scrollTop; },
    set scrollTop(px: number) { scrollTop = Math.max(0, Math.min(px, this.scrollHeight - this.clientHeight)); },
    append(row: HTMLLIElement) { rows.push(row); },
    replaceChildren() { rows.length = 0; this.scrollTop = 0; },
  };
  const history = new ChatLog(list as unknown as HTMLOListElement);
  const render = (ids: number[]) => history.render(ids.map(id => ({
    t: 'chatMessage', id, time: id, channel: 'nearby', from: '松风', faction: 'stonewatch', text: '集合',
  } satisfies ChatMessage)), m => {
    const row = {
      get offsetHeight() { return m.id === 3 ? 2 * lineHeight : lineHeight; },
      get offsetTop() { return rows.slice(0, rows.indexOf(node)).reduce((y, r) => y + r.offsetHeight, 0); },
      remove() { rows.splice(rows.indexOf(node), 1); },
    };
    const node = row as HTMLLIElement;
    return node;
  });
  return { history, list, rows, render, resize: (height: number) => { lineHeight = height; } };
}

it('收起的手机聊天栏按实际 13px 行高判断多行消息已读，边缘露出的半行仍未读', () => {
  const { history, list, rows, render, resize } = viewport();
  resize(13);
  list.clientHeight = 13;
  render([3]);
  list.scrollTop = 0;
  const view = { innerWidth: 390, innerHeight: 844, getComputedStyle: () => ({ visibility: 'visible', lineHeight: '13px' }) };
  const rect = (height: number) => ({ top: 0, bottom: height, left: 0, right: 130, height });
  Object.assign(list, { ownerDocument: { defaultView: view }, getBoundingClientRect: () => rect(list.clientHeight) });
  Object.assign(rows[0], { getBoundingClientRect: () => rect(rows[0].offsetHeight) });
  expect(history.isVisible(3)).toBe(true);
  list.clientHeight = 6;
  expect(history.isVisible(3)).toBe(false);
});

it('最近 20 条按消息计算实际高度，换行不挤掉第 20 条，历史仍能回看', () => {
  const { history, list, render, resize } = viewport();
  resize(8);
  expect(history.recentHeight(20)).toBe(0);
  render([1]);
  expect(history.recentHeight(20)).toBe(8);
  render(Array.from({ length: 22 }, (_, i) => i + 1));
  expect(history.recentHeight(20)).toBe(21 * 8);
  render(Array.from({ length: 23 }, (_, i) => i + 1));
  expect(history.recentHeight(20)).toBe(20 * 8);
  expect(list.scrollHeight).toBe(24 * 8);
});

it('聊天字号切换时保留回看消息的行内位置，跟随最新时仍贴底', () => {
  const { history, list, render, resize } = viewport();
  resize(8);
  render([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  list.scrollTop = 20;
  history.scrolled();
  history.preservePosition(() => resize(16));
  expect(list.scrollTop).toBe(40);
  history.preservePosition(() => resize(8));
  expect(list.scrollTop).toBe(20);
  history.goToLatest();
  history.preservePosition(() => resize(16));
  expect(list.scrollTop).toBe(list.scrollHeight - list.clientHeight);
});

it('跟随最新、回看时追加新消息，以及前方某一频道的旧行过期都保持正确位置', () => {
  const { history, list, render } = viewport();
  render([1, 2, 3, 4, 5, 6]);
  expect(list.scrollTop).toBe(100); expect(history.isVisible(6)).toBe(true);
  expect(history.recentHeight(4)).toBe(100);
  list.scrollTop = 47; history.scrolled();
  expect(history.following).toBe(false);
  render([1, 2, 3, 4, 5, 6, 7]);
  expect(list.scrollTop).toBe(47); expect(history.isVisible(4)).toBe(false); expect(history.isVisible(7)).toBe(false);
  // 第二行过期后，玩家仍在读第三行的第 7 个像素。
  render([1, 3, 4, 5, 6, 7, 8]);
  expect(list.scrollTop).toBe(27); expect(history.isVisible(3)).toBe(true);
  expect(history.isVisible(2)).toBe(false);
  history.goToLatest(); render([1, 3, 4, 5, 6, 7, 8, 9]);
  expect(list.scrollTop).toBe(list.scrollHeight - list.clientHeight);
});

it('定位未读按实际行高滚动，只有进入可视区域的消息算读到，重进游戏恢复跟随', () => {
  const { history, list, render } = viewport();
  render([1, 2, 3, 4, 5]); history.reveal(3);
  expect(history.following).toBe(false); expect(list.scrollTop).toBe(40);
  expect([2, 3, 4].map(id => history.isVisible(id))).toEqual([false, true, false]);
  list.clientHeight = 0; expect(history.isVisible(3)).toBe(false);
  history.reset(); expect(history.following).toBe(true); expect(list.scrollHeight).toBe(0);
});

it('队伍栏把聊天记录压到不足一行时，不会把边缘露出的未读消息算作已读', () => {
  const { history, list, render } = viewport();
  list.clientHeight = 4;
  render([1, 2]);
  expect(history.isVisible(2)).toBe(false);
  list.clientHeight = 18;
  history.goToLatest();
  expect(history.isVisible(2)).toBe(true);
});

it('异步换字后恢复当前阅读位置，锚点被移除或已回到最新时不回跳', () => {
  const { history, list, render, resize } = viewport();
  render([1, 2, 3, 4, 5, 6]);
  list.scrollTop = 50;
  history.scrolled();
  const restore = history.capturePosition();
  resize(16);
  restore();
  expect(list.scrollTop).toBe(40);
  render([1, 2, 4, 5, 6]);
  const next = list.scrollTop;
  restore();
  expect(list.scrollTop).toBe(next);
  const last = history.capturePosition();
  history.goToLatest();
  resize(24);
  last();
  expect(list.scrollTop).toBe(list.scrollHeight - list.clientHeight);
});
