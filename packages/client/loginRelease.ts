/** 只把首个版本的引用列表作为纯文本写入登录页，不加载整份 Markdown。 */
export function renderLoginRelease(html: string, notes: string): string {
  const latest = notes.split(/^## /m, 2)[1] ?? '';
  const [heading, status] = latest.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const version = heading?.match(/^v\d+\.\d+\.\d+\b/)?.[0];
  const date = status?.match(/^(\d{4}) 年 (\d{1,2}) 月 (\d{1,2}) 日 ([01]\d:[0-5]\d|2[0-3]:[0-5]\d) 上线/);
  const highlights = [...latest.matchAll(/^> - (.+)$/gm)].map(match => match[1].trim());
  if (!version || !highlights.length || highlights.length > 3 || highlights.some(text => !text)) {
    throw Error('请在版本说明的最新版本下用「> - 」列出 1 至 3 条登录页摘要');
  }
  let time = '<span data-release-pending>待发布</span>';
  if (date) {
    const [, year, month, day, clock] = date;
    const ymd = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
    if (new Date(ymd).toJSON()?.slice(0, 10) !== ymd) throw Error('版本说明的上线日期无效');
    time = `北京时间 <time datetime="${ymd}T${clock}:00+08:00">${ymd} ${clock}</time>`;
  } else if (status !== '待发布') {
    throw Error('版本说明缺少北京时间或「待发布」标记');
  }
  const items = highlights.map(text => {
    const safe = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return `<li>${safe}</li>`;
  });
  return html.replace('<!-- release-version -->', version)
    .replace('<!-- release-time -->', time)
    .replace('<!-- release-highlights -->', () => items.join(''));
}
