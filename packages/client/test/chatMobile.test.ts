import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChatPanel } from '../src/chatPanel';

// 复用素材工具的 Chromium，只在内存中构建聊天组件，不启动游戏服务器。
const chromiumPath = process.env.MMO_CHAT_TEST_CHROMIUM;
declare const ChatUI: typeof import('../src/chatPanel');

async function setup() {
  const { build } = await import('vite');
  const output = await build({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, publicDir: false, logLevel: 'error',
    build: { write: false, lib: { entry: 'src/chatPanel.ts', formats: ['iife'], name: 'ChatUI' } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!('output' in bundle)) throw new Error('未生成聊天组件');
  const code = bundle.output[0].code;
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const panel = html.match(/<section id="chat-panel"[\s\S]*?<\/section>/)![0];
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
  async function open(width: number, height: number) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await page.setContent(`<meta name="viewport" content="width=device-width,initial-scale=1">
      <div id="hud"><div class="hud-bottom">${panel}</div></div>`);
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: code });
    const chat = await page.evaluateHandle(() => {
      const chat = new ChatUI.ChatPanel();
      chat.start('松风', () => true);
      chat.setHudVisible(true);
      for (let id = 1; id <= 78; id++) chat.receive({
        t: 'chatMessage', id, time: id, channel: 'nearby', faction: 'stonewatch', from: '河谷旅人',
        text: '我们先去河谷看看，再到南境大桥东岸集合。',
      });
      return chat;
    });
    await page.locator('.chat-log li[data-id="78"]').waitFor({ state: 'attached' });
    const scrollTo = async (id: number) => {
      await page.locator('.chat-log').evaluate((log: HTMLElement, id: number) => {
        log.scrollTop = log.querySelector<HTMLElement>(`li[data-id="${id}"]`)!.offsetTop;
      }, id);
      await page.locator('.chat-latest').waitFor();
    };
    const whisper = async () => {
      await chat.evaluate((chat: ChatPanel) => chat.receive({
        t: 'chatMessage', id: 79, time: 79, channel: 'whisper', faction: 'stonewatch', from: '青竹', to: '松风', text: '你在哪儿？',
      }));
      await page.locator('.chat-unread').waitFor();
    };
    return { page, chat, scrollTo, whisper };
  }
  return { browser, open };
}

describe.skipIf(!chromiumPath)('手机聊天栏', () => {
  let fixture: Awaited<ReturnType<typeof setup>>;
  beforeAll(async () => { fixture = await setup(); }, 20000);
  afterAll(async () => { await fixture?.browser.close(); });

  it('同时显示发送失败、未读和回到最新时，三个按钮独立可点', async () => {
    const { page, chat, scrollTo, whisper } = await fixture.open(390, 844);
    await scrollTo(1);
    await page.locator('.chat-open').tap();
    await page.locator('#chat-text').fill('等我一下');
    await page.locator('.chat-send').tap();
    await chat.evaluate((chat: ChatPanel) => chat.receive({ t: 'chatError', requestId: 1, reason: 'rateLimited', retryMs: 2500 }));
    await page.locator('.chat-close').tap();
    await whisper();
    await page.locator('.chat-failure-count').waitFor();
    for (const scale of [1, 1.15, .85]) {
      const rects = await page.evaluate((scale: number) => {
        document.querySelector<HTMLElement>('#hud')!.style.setProperty('--hud-scale', String(scale));
        return ['.chat-open', '.chat-unread', '.chat-latest'].map(selector => {
          const button = document.querySelector(selector)!;
          const { left, right, top, width, height } = button.getBoundingClientRect();
          const hit = document.elementFromPoint(left + width / 2, top + height / 2);
          return { left, right, width, height, hit: button.contains(hit) };
        });
      }, scale);
      for (const rect of rects) {
        expect(rect.hit).toBe(true);
        expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(35.9);
      }
      expect(rects[0].right).toBeLessThanOrEqual(rects[1].left);
      expect(rects[1].right).toBeLessThanOrEqual(rects[2].left);
    }
    await page.locator('.chat-unread').tap();
    await page.locator('.chat-unread').waitFor({ state: 'hidden' });
    expect(await page.locator('.chat-editor').isVisible()).toBe(false);
  }, 15000);

  it('横屏键盘改变换行时保留回看位置，未读私聊不被意外清除', async () => {
    const { page, scrollTo, whisper } = await fixture.open(844, 390);
    await scrollTo(47);
    await whisper();
    await page.locator('.chat-open').tap();
    for (const height of [220, 390]) {
      await page.setViewportSize({ width: 844, height });
      await page.waitForFunction((open: boolean) => !!document.querySelector('.chat-keyboard') === open, height === 220);
      const first = await page.locator('.chat-log').evaluate((log: HTMLElement) =>
        [...log.querySelectorAll('li')].find(row => row.offsetTop + row.offsetHeight > log.scrollTop + 1)?.dataset.id);
      expect(first).toBe('47');
      expect(await page.locator('.chat-unread').isVisible()).toBe(true);
    }
  }, 15000);
});
