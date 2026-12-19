/** 登录页和首屏字库共用。按文档顺序取最近三个不同版本，同版重发只读最新记录。 */
export function loginReleases(notes) {
  const releases = [];
  for (const section of notes.split(/^## /m).slice(1)) {
    const [heading, status] = section.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const version = heading?.match(/^v\d+\.\d+\.\d+\b/)?.[0];
    if (releases.some(entry => entry.version === version)) continue;
    const highlights = [...section.matchAll(/^> - (.*)$/gm)].map(match => match[1].trim());
    // 旧版说明可能没有登录页摘要。仅最新版本允许等待部署脚本填入时间。
    if (releases.length && (!version || !highlights.length || status === '待发布')) continue;
    if (!version || !highlights.length || highlights.length > 3 || highlights.some(text => !text)) {
      throw Error('请在版本说明的版本号下用「> - 」列出 1 至 3 条登录页摘要');
    }
    const date = status?.match(/^(\d{4}) 年 (\d{1,2}) 月 (\d{1,2}) 日 ([01]\d:[0-5]\d|2[0-3]:[0-5]\d) 上线/);
    let published = null;
    if (date) {
      const [, year, month, day, clock] = date;
      const ymd = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
      if (new Date(ymd).toJSON()?.slice(0, 10) !== ymd) throw Error(version + ' 的上线日期无效');
      published = ymd + ' ' + clock;
    } else if (status !== '待发布') {
      throw Error(version + ' 缺少北京时间或「待发布」标记');
    }
    releases.push({ version, published, highlights });
    if (releases.length === 3) break;
  }
  if (!releases.length) throw Error('版本说明缺少版本号和登录页摘要');
  return releases;
}
