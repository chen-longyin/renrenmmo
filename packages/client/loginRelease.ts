import { loginReleases } from '../../tools/login-releases.mjs';

/** 构建时只写入版本号、北京时间和纯文本摘要，不向浏览器发送整份 Markdown。 */
export function renderLoginRelease(html: string, notes: string): string {
  const entries = loginReleases(notes).map(({ version, published, highlights }) => {
    const time = published
      ? `北京时间 <time datetime="${published.replace(' ', 'T')}:00+08:00">${published}</time>`
      : '<span data-release-pending>待发布</span>';
    const items = highlights.map(text => {
      const safe = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return `<li>${safe}</li>`;
    });
    return `<article class="auth-release-entry">
      <h3 class="auth-release-heading">
        <span class="auth-release-version">${version}</span>
        <span class="auth-release-date">${time}</span>
      </h3>
      <ul>${items.join('')}</ul>
    </article>`;
  });
  return html.replace('<!-- release-entries -->', () => entries.join(''));
}
