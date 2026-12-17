// Canvas 不继承 DOM 的字体变量。地图首次绘制时读取一次，测量、避让和落笔共用同一个字体。
type MapText = 'display' | 'hud';
const families = new Map<MapText, string>();

export function mapFont(role: MapText, pixels: number): string {
  let family = families.get(role);
  if (!family) {
    const css = typeof getComputedStyle === 'function' && getComputedStyle(document.documentElement);
    family = (css && css.getPropertyValue('--font-' + role).trim()) || (role === 'display' ? 'serif' : 'sans-serif');
    families.set(role, family);
  }
  return '700 ' + pixels + 'px ' + family;
}

// 不等待下载就可以操作地图。首屏和地名包各取一个样字，慢网或某个分包失败后也重新排版一次。
export function loadMapFont(role: MapText, repaint: () => void): void {
  if (!document.fonts?.load) return;
  const font = mapFont(role, 14);
  void Promise.allSettled(['0', '桥'].map(text => document.fonts.load(font, text))).then(repaint);
}
