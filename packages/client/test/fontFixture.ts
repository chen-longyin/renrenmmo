import { readFileSync } from 'node:fs';

/** 组件测试使用真实字体，不需要启动静态服务器。 */
export function clientStyles(): string {
  const src = new URL('../src/', import.meta.url);
  const faces = readFileSync(new URL('assets/fonts/fonts.css', src), 'utf8')
    .replace(/url\("\.\/([\w-]+\.woff2)"\)/g, (_, name) =>
      'url(data:font/woff2;base64,' + readFileSync(new URL('assets/fonts/' + name, src)).toString('base64') + ')');
  return faces + '\n' + readFileSync(new URL('style.css', src), 'utf8');
}
