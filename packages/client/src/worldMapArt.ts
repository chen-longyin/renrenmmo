import { mapFont } from './mapFonts';
import type { MineKind } from '@mmo/shared';
type Pen = CanvasRenderingContext2D;
const brown = '#503118', cream = '#ffedbf';
const paths = new Map<string, Path2D>();

// 只缓存下方固定图形的轮廓，平移、旋转、缩放都作用在画布上。
function ink(ctx: Pen, d: string, fill: string, stroke = '', width = 1) {
  let path = paths.get(d);
  if (!path) { path = new Path2D(d); paths.set(d, path); }
  if (fill) { ctx.fillStyle = fill; ctx.fill(path); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(path); }
}

function circle(ctx: Pen, r: number, fill: string, stroke: string, width = 1) {
  ctx.beginPath(); ctx.arc(0, 0, r, 0, 2 * Math.PI);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke();
}

export function compass(ctx: Pen) {
  circle(ctx, 22, '#f5dca2b3', '#76552f', .8);
  circle(ctx, 19, '', '#846037', .65);
  ctx.save();
  for (let i = 0; i < 32; i++) {
    ctx.rotate(Math.PI / 16);
    ink(ctx, 'M0 -19V-22', '', '#755031', i % 4 === 3 ? 1.3 : .6);
  }
  ctx.restore();
  ctx.save();
  ctx.rotate(Math.PI / 4);
  for (let i = 0; i < 4; i++) {
    ink(ctx, 'M-4 0L0 -21 4 0Z', '#b89050', brown, .8);
    ink(ctx, 'M0 -19L3 0H0Z', cream);
    ctx.rotate(Math.PI / 2);
  }
  ctx.restore();
  for (let i = 0; i < 4; i++) {
    ink(ctx, 'M-5 0L0 -28 5 0Z', i ? '#57371d' : '#a0351e', brown, .85);
    ink(ctx, 'M0 -25L4 0H0Z', i ? cream : '#ffbe78');
    ctx.rotate(Math.PI / 2);
  }
  circle(ctx, 5, '#bc8137', brown);
  circle(ctx, 2.5, cream, brown, .8);
  ctx.font = mapFont('display', 13);
  ctx.fillStyle = brown;
  ctx.fillText('北', 0, -36);
}

export function crossing(ctx: Pen, stone: boolean) {
  ink(ctx, 'M-11 -4H11V4H-11Z', stone ? '#c1ac82' : '#c48c4c', brown, 1.4);
  ink(ctx, 'M-8 -3V3M-4 -3V3M0 -3V3M4 -3V3M8 -3V3', '', '#775234', .8);
  ink(ctx, 'M-10 -2.7H10M-10 2H10', '', cream, .8);
  ink(ctx, 'M-11 -5V5M11 -5V5', '', brown, 2.1);
}

export function settlement(ctx: Pen, flag: string) {
  ink(ctx, 'M-16 9Q-6 6 14 8L18 10 -4 12Z', '#61432269');
  ink(ctx, 'M-6 8V-6H6V8ZM-14 9V-2H-6V9ZM6 9V-2H14V9Z', '#edd09a', brown, 1.35);
  ink(ctx, 'M-8 -6L0 -15 8 -6ZM-16 -2L-10 -9 -4 -2ZM4 -2L10 -9 16 -2Z', flag, brown, 1.2);
  ink(ctx, 'M0 -15V-23L10 -21 0 -18', flag, brown, 1.15);
  ink(ctx, 'M-14 7H14M-10 1V4M10 1V4M0 -4V-2', '', brown, 1.6);
  ink(ctx, 'M-3 9V4Q0 -2 3 4V9Z', brown);
  ink(ctx, 'M-12 5V-1M8 5V-1M-4 4V-5', '', cream, 1.4);
}

export function outpost(ctx: Pen) {
  ink(ctx, 'M-7 7H7L5 -3 8 -5V-10H5V-8H2V-10H-2V-8H-5V-10H-8V-5L-5 -3Z', '#d4b079', brown, 1.5);
  ink(ctx, 'M-6 -5H6M-3 -2L-4 5', '', '#fce3ad', 1.5);
  ink(ctx, 'M-2 7V2Q0 -2 2 2V7Z', brown);
}

export function ruins(ctx: Pen) {
  ink(ctx, 'M-9 7H9M-7 6V-6H-8V-9H1V-6H-1V6ZM3 6V-1L7 -3V6Z', '#ddbd83', brown, 1.6);
  ink(ctx, 'M-8 -6H-1M-3 -5V5', '', '#895f35');
}

export function campfire(ctx: Pen) {
  ink(ctx, 'M-8 8L7 4M8 8L-7 4', '', brown, 2.5);
  ink(ctx, 'M0 4Q-9 3 -5 -6L-3 -3Q0 -5 -1 -11Q10 -1 4 3Z', '#c34616', brown, 1.25);
  ink(ctx, 'M0 3Q-3 2 1 -4Q5 2 0 3', '#ffda60');
}

export function cargo(ctx: Pen) {
  ink(ctx, 'M-7 5V-13L6 -10 1 -8 6 -5 -7 -7', '#be6b20', brown, 1.6);
  ink(ctx, 'M-10 -3H7L10 0V9H-10Z', '#d69a45', brown, 1.5);
  ink(ctx, 'M-10 0H10M-6 -3V9M5 -3V9', '', brown, 1.4);
  ink(ctx, 'M-2 0H1V4H-2Z', '#ffe686', brown, .9);
}

export function dragon(ctx: Pen) {
  ink(ctx, 'M-5 10Q2 6 0 2L-5 5 -12 2 -7 -3 -6 -7 -12 -11 -2 -9 -4 -13 5 -8 11 -10 8 -5 13 -3 9 0 13 6 7 5 9 10Q3 7 -5 10Z',
    '#922e1d', '#552419', 1.1);
  ink(ctx, 'M-6 -5L0 -5 -4 -2ZM-10 2L-2 0 -6 3Z', '#ffda88');
  ink(ctx, 'M1 -6Q9 -3 6 6M4 -2L8 -1M4 1L8 3', '', '#d28249', 1.2);
}

export function waypoint(ctx: Pen, home: boolean) {
  ink(ctx, 'M0 -7L5.5 0 0 7 -5.5 0Z', home ? '#157771' : '#e59d10', cream, 3);
  ink(ctx, 'M0 -7L5.5 0 0 7 -5.5 0Z', '', home ? '#083f41' : '#78400a', 1.2);
  ink(ctx, 'M0 -4L1 0 0 2 -2 0Z', '#ffefbc');
}

export function playerArrow(ctx: Pen) {
  const arrow = 'M0 -12L8 9 0 5 -8 9Z';
  ink(ctx, arrow, '#d2341b', '#fff3cc', 3.5);
  ink(ctx, arrow, '', '#741c0b', 1.2);
  ink(ctx, 'M0 -8L6 7 0 4Z', '#a61a0b');
}

const ores = {
  normal: ['#58e4df', '#086563'],
  rich: ['#ffcf48', '#a3500d'],
  refined: ['#c990ff', '#602489'],
  core: ['#c990ff', '#602489'],
  spent: ['#bdbab3', '#56504a'],
} as const;

/** 单矿用带切面的矿晶，矿群的双镐和数字沿用该矿种的颜色。 */
export function oreMark(ctx: Pen, kind: MineKind, active: boolean, group = false) {
  const [light, dark] = ores[active ? kind : 'spent'];
  if (!group) {
    const core = kind === 'core';
    const crystal = (x: number) => {
      ctx.save();
      ctx.translate(x, 0);
      if (kind === 'normal') ctx.scale(.85, .85);
      const shape = 'M0 -9L7 -2 5 6 0 9 -6 5 -7 -2Z';
      ink(ctx, shape, dark, core ? '#ffd762' : cream, 3);
      ink(ctx, 'M0 -9L3 -2 0 7 -7 -2Z', light);
      ink(ctx, 'M-5 -2L0 -8 -2 -2Z', '#fffbe0');
      ink(ctx, shape, '', '#342417', 1.6);
      ctx.restore();
    };
    if (core) crystal(-4);
    crystal(core ? 4 : 0);
    return;
  }
  circle(ctx, 11, dark, light, 1.8);
  for (const sign of [1, -1]) {
    ctx.save();
    ctx.rotate(sign * .78);
    ink(ctx, 'M-1 -6H1V8H-1Z', '#ffcd80', '#38231c', .7);
    ink(ctx, 'M-7 -4Q-1 -12 7 -4Q1 -6 -7 -4Z', '#edf5ff', brown, .8);
    ctx.restore();
  }
}

export function woodlandMark(ctx:Pen,kind:'timber'|'hearth',active:boolean) {
  circle(ctx,11,active ? kind==='hearth' ? '#ffe1a2' : '#244931' : '#655e54','#f1cd8e',1.45);
  if (kind==='hearth') {
    if (active) campfire(ctx);
    else {
      ink(ctx,'M-7 5L6 1M6 6L-6 1','','#efe0c1',2);
      ink(ctx,'M-4 -2L0 -7 4 -2','','#cec6b9',1.5);
    }
  } else {
    ink(ctx,'M-1 2H1V8H-1Z','#f3c38c');
    if (active) ink(ctx,'M0 -9L6 -1H3L8 5H-8L-3 -1H-6Z','#9ed989','#132c18',.8);
    else ink(ctx,'M-5 0H5L6 4H-6Z','#f2cf9a',brown,.9);
  }
}
