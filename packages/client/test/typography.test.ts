import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it, vi } from 'vitest';
import { clientStyles } from './fontFixture';

it('固定文案、分包、字体文件和授权摘要一致，首屏只预载两份字体', () => {
  execFileSync(process.execPath, ['tools/fonts.mjs', '--check'], { cwd: new URL('../../../', import.meta.url) });
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const preloads = html.match(/<link[^>]*as="font"[^>]*>/g)!;
  expect(preloads).toHaveLength(2);
  for (const font of ['serif', 'sans']) {
    expect(preloads.some(line => line.includes('crossorigin') && line.includes(font + '-first.woff2'))).toBe(true);
  }
});

it('Canvas 和 CSS 共用字体，慢网下等待两包都结束再刷新，部分失败也能重排', async () => {
  const load = vi.fn((_font: string, text: string) => text === '0' ? Promise.resolve([]) : Promise.reject(Error('字体不可用')));
  const getPropertyValue = vi.fn((name: string) => name === '--font-hud' ? '"Renren Sans", sans-serif' : '"Renren Serif", serif');
  vi.stubGlobal('document', { fonts: { load }, documentElement: {} });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue }));
  try {
    const { mapFont, loadMapFont } = await import('../src/mapFonts');
    expect(mapFont('hud', 20)).toBe('700 20px "Renren Sans", sans-serif');
    expect(mapFont('display', 13)).toBe('700 13px "Renren Serif", serif');
    const paint = vi.fn();
    loadMapFont('display', paint);
    expect(paint).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(paint).toHaveBeenCalledTimes(1));
    expect(load.mock.calls.map(c => c[1])).toEqual(['0', '桥']);
    expect(getPropertyValue).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
it.skipIf(!chromiumPath)('冒险日志各栏目与北二桥物资争夺共用黑体和字号', async () => {
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
  try {
    const css = clientStyles();
    for (const [width, height, mobile, size] of [[1366, 768, false, '12px'], [390, 844, true, '11px'], [844, 390, true, '11px']] as const) {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
      await page.setContent(`<meta name="viewport" content="width=device-width,initial-scale=1">
        <div id="hud"><section class="quest-tracker">
          <button class="quest-toggle"><strong>冒险日志</strong><span>收起</span></button>
          <div class="quest-story"><span class="quest-title">浑浊之水</span><span class="quest-progress">0/10</span></div>
          <details open class="quest-clue"><summary>已发现线索</summary><p>河谷</p></details>
          <div class="quest-weekly-head"><strong>本周悬赏</strong><span>已交付</span></div>
          <div class="quest-row weekly"><span class="quest-weekly-title">猎首</span>
            <span class="quest-weekly-detail">巨龙</span><span class="quest-weekly-reward">奖励</span></div>
          <button class="quest-weekly-refresh">刷新</button><p class="quest-weekly-bonus">功勋</p>
          <details class="relic-journal"><summary>北二桥物资争夺</summary></details>
        </section></div>`);
      await page.addStyleTag({ content: css });
      const result = await page.evaluate(async () => {
        await document.fonts.ready;
        const ref = getComputedStyle(document.querySelector('.relic-journal summary')!);
        const mismatches = [...document.querySelectorAll('.quest-tracker *')].filter(el => {
          const style = getComputedStyle(el);
          return style.fontFamily !== ref.fontFamily || style.fontSize !== ref.fontSize;
        }).map(el => el.className || el.tagName);
        return { family: ref.fontFamily, size: ref.fontSize, mismatches };
      });
      expect(result, width + '×' + height).toEqual({ family: expect.stringContaining('Renren Sans'), size, mismatches: [] });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}, 20000);

it.skipIf(!chromiumPath)('浏览器实际采用宋体标题和正文、黑体控件和等宽数字，并能显示职业标记', async () => {
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<div class="auth-brand"><h1>人人大陆</h1></div><div class="story-dialog-prose"><p>河谷</p></div>' +
      '<div class="item-tooltip-name">大元帅</div><button>确认</button><span class="damage-text crit">8888</span>' +
      '<div id="symbols">⚔♜✦➶▴▾</div>');
    await page.addStyleTag({ content: clientStyles() });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    await page.evaluate(async () => { await document.fonts.ready; });
    for (const [selector, family, weight] of [
      ['h1', 'Serif', '900'], ['p', 'Serif', '400'], ['.item-tooltip-name', 'Serif', '600'],
      ['button', 'Sans', '500'], ['.damage-text', 'Sans', '700'], ['#symbols', 'Symbols', '400'],
    ]) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      expect(fonts.length, selector).toBeGreaterThan(0);
      for (const font of fonts) {
        expect(font.isCustomFont, selector).toBe(true);
        expect(font.familyName, selector).toContain('Renren ' + family);
      }
      expect(await page.locator(selector).evaluate((el: HTMLElement) => getComputedStyle(el).fontWeight)).toBe(weight);
    }
    const widths = await page.evaluate(() => {
      const number = document.querySelector('.damage-text')!;
      return ['0000', '1111', '8888'].map(text => {
        number.textContent = text;
        return number.getBoundingClientRect().width;
      });
    });
    expect(new Set(widths).size).toBe(1);
  } finally {
    await browser.close();
  }
}, 20000);
