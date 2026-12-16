/** 图鉴与游戏共用的军装底色、镶边、肩章和荣誉光效。 */
export const MILITARY_STYLES = [
  { name: '铁灰', iconFilter: 'grayscale(1) brightness(1.28)', base: 0x8596a2, trim: 0xc4d0d8, stripes: 1, glow: { intensity: 0, layers: 0, color: 0xb5c8d4, particles: 0, rings: 0 } },
  { name: '青铜', iconFilter: 'grayscale(1) sepia(1) saturate(2) hue-rotate(-12deg) brightness(1.12)', base: 0xb2784a, trim: 0xf3c180, stripes: 2, glow: { intensity: .07, layers: 1, color: 0xe5964a, particles: 0, rings: 0 } },
  { name: '银蓝', iconFilter: 'grayscale(1) sepia(1) saturate(2.1) hue-rotate(165deg) brightness(1.28)', base: 0x4f88c2, trim: 0xd7edff, stripes: 3, glow: { intensity: .12, layers: 2, color: 0x72baff, particles: 4, rings: 1 } },
  { name: '紫银', iconFilter: 'grayscale(1) sepia(1) saturate(2.3) hue-rotate(222deg) brightness(1.24)', base: 0x8656aa, trim: 0xe4daff, stripes: 3, glow: { intensity: .17, layers: 3, color: 0xc692ff, particles: 7, rings: 1 } },
  { name: '赤金', iconFilter: 'grayscale(1) sepia(1) saturate(3) hue-rotate(-42deg) brightness(1.1)', base: 0xac3830, trim: 0xffc358, stripes: 4, glow: { intensity: .22, layers: 4, color: 0xff7944, particles: 10, rings: 2 } },
  { name: '白金', iconFilter: 'grayscale(1) sepia(.32) brightness(1.85)', base: 0xe9e4d6, trim: 0xf9ac35, stripes: 5, glow: { intensity: .27, layers: 5, color: 0xffeca6, particles: 14, rings: 2 } },
  { name: '黑金', iconFilter: 'grayscale(1) sepia(.87) saturate(2.5) hue-rotate(-8deg) contrast(1.35)', base: 0x292639, trim: 0xffc245, stripes: 6, glow: { intensity: .32, layers: 6, color: 0xffb725, particles: 20, rings: 2 } },
] as const;
export const MILITARY_STEEL_COLOR = 0x66bade;
export const MILITARY_STEEL_TINT = [.60, 1.25, 1.7] as const;
export const MILITARY_STEEL_FILTER = 'grayscale(1) sepia(.85) hue-rotate(155deg) saturate(3.5) brightness(1.3)';
