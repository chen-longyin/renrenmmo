import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { GAME_VERSION } from '@mmo/shared';
import { expect, it } from 'vitest';
import { renderLoginRelease } from '../loginRelease';
import { clientStyles } from './fontFixture';

const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const notes = readFileSync(new URL('../../../docs/RELEASE_NOTES.md', import.meta.url), 'utf8');
const html = renderLoginRelease(template, notes);

it('登录页直接展示与游戏版本一致的摘要，表单和角色创建区之外只有一个版本说明', () => {
  const section = html.match(/<section class="auth-release"[^>]*>[\s\S]*?<\/section>/g)!;
  expect(section).toHaveLength(1);
  expect(section[0]).toContain(`>v${GAME_VERSION}</span>`);
  expect(section[0]).not.toContain('<!-- release-');
  expect(section[0]).toContain('<li>');
  expect(html.indexOf(section[0])).toBeLessThan(html.indexOf('<form id="auth-form"'));
});

it('只取首个版本的引用列表，保留北京时间，摘要按纯文本展示', () => {
  const page = renderLoginRelease(template, [
    '# 更新', '## v2.3.0 · 河谷', '', '2026 年 1 月 2 日 03:04 上线', '',
    '> - 松林 <营火> & 河谷', '> - 赏金 $1', '', '- 详细规则', '## v2.2.0', '> - 旧版本',
  ].join('\r\n'));
  expect(page).toContain('北京时间 <time datetime="2026-01-02T03:04:00+08:00">2026-01-02 03:04</time>');
  expect(page).toContain('<li>松林 &lt;营火&gt; &amp; 河谷</li><li>赏金 $1</li>');
  expect(page).not.toMatch(/详细规则|旧版本|v2\.2\.0/);
});

it('待发布不借用旧时间，缺失或错误的摘要和日期在构建时提示', () => {
  const pending = '## v2.0.0\n待发布\n';
  expect(renderLoginRelease(template, pending + '> - 林场\n\n2026 年 1 月 1 日 00:00 上线'))
    .toContain('data-release-pending>待发布');
  expect(() => renderLoginRelease(template, pending + '## v1.0.0\n> - 旧版')).toThrow(/摘要/);
  expect(() => renderLoginRelease(template, pending + '> - 林场\n'.repeat(4))).toThrow(/摘要/);
  expect(() => renderLoginRelease(template, '## v2.0.0\n2026 年 2 月 30 日 16:10 上线\n> - 林场')).toThrow(/日期/);
  expect(() => renderLoginRelease(template, '## v2.0.0\n> - 林场')).toThrow(/北京时间/);
});

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
it.skipIf(!chromiumPath)('桌面和手机首屏可读版本说明、可点登录，创建角色时隐藏说明', async () => {
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
  try {
    const css = clientStyles();
    const overlay = html.slice(html.indexOf('<div id="overlay">'), html.indexOf('<script type="module"'));
    for (const [width, height] of [[1366, 768], [390, 844], [844, 390], [320, 568], [568, 320]]) {
      const mobile = width < 1000;
      const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce' });
      await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1">' + overlay);
      await page.addStyleTag({ content: css });
      const visible = await page.evaluate(async () => {
        document.querySelector('#overlay-message')!.textContent = '';
        await document.fonts.ready;
        return ['.auth-release', '.auth-release-date', '#primary-button'].every(selector => {
          const el = document.querySelector(selector)!;
          const r = el.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth
            && el.scrollWidth <= el.clientWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
      });
      expect(visible, width + '×' + height).toBe(true);
      await page.evaluate(() => document.querySelector('#overlay')!.classList.add('creating'));
      expect(await page.locator('.auth-release').isVisible()).toBe(false);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}, 20_000);
