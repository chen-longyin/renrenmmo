import { EQUIPMENT_SETS, ITEMS, type ItemId, MILITARY_RANKS, MILITARY_TITLES, type MilitaryBadge } from '@mmo/shared';

const ns = 'http://www.w3.org/2000/svg';
const templates = new Map<number, SVGSVGElement>();

/** null 表示尚未收到本人状态，undefined 表示已确认未授衔。列兵编号为 0。 */
export type OwnRank = number | undefined | null;

/** 徽章只随军衔变化。十六种图案共用模板，头顶、角色页和晋升表使用相同的标识。 */
function emblem(rank?: number): SVGSVGElement {
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 72');
  svg.classList.add('rank-emblem');
  svg.setAttribute('aria-hidden', 'true');
  function path(d: string, fill: string, transform = '') {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', fill);
    if (transform) p.setAttribute('transform', transform);
    svg.append(p);
  }
  function shield(edge: string, field: string) {
    path('M3 5 32 1 61 5V44L54 56 32 71 10 56 3 44Z', edge);
    path('M6 8 32 4 58 8V43L51 54 32 67 13 54 6 43Z', field);
    path('M32 4 58 8V43L51 54 32 67Z', '#0c111957');
  }
  if (rank === undefined) {
    shield('#b7bebf', '#51595b');
    return svg;
  }
  const def = MILITARY_RANKS[rank];
  const metal = def.tier < 3 ? '#edb37e' : def.tier === 3 ? '#cee2de' : '#ffe19a';
  const star = (x: number, y: number, scale = 1) => {
    const pose = 'translate(' + x + ' ' + y + ') scale(' + scale + ')';
    path('M0 -10 2.8 -3 10 -3 4 2 6 9 0 5 -6 9 -4 2 -10 -3 -2.8 -3Z', metal, pose);
    path('M0 -10 0 0 -2.8 -3ZM0 0 10 -3 4 2ZM0 0 6 9 0 5ZM0 0 -6 9 -4 2Z', '#39230555', pose);
  };
  shield(metal, def.tier === 7 ? '#181724' : def.tier >= 5 ? '#6c2621' : '#184339');
  if (def.tier === 1) {
    for (let i = 0; i <= rank; i++) path('M13 0H51V8H13Z', metal, 'translate(0 ' + (31 + i * 12 - rank * 6) + ')');
  } else if (def.tier === 2) {
    for (let i = 0; i < rank - 1; i++) path('M13 0 32 9 51 0V7L32 16 13 7Z', metal, 'translate(0 ' + (26 + i * 11 - (rank - 2) * 5) + ')');
  } else if (def.tier <= 4) {
    const n = (rank - 5) % 3 + 1;
    path('M13 40H51V44H13Z', metal);
    if (def.tier === 4) path('M17 48H47V52H17Z', metal);
    if (n !== 2) star(32, n === 1 ? 25 : 17, n === 1 ? 1.05 : .76);
    if (n > 1) { star(21, 29, .8); star(43, 29, .8); }
  } else {
    for (const mirror of ['', 'translate(64 0) scale(-1 1)']) {
      path('M31 58Q12 51 12 25Q13 49 34 57Z M15 39Q6 37 10 26Q16 31 15 39 M20 48Q9 46 10 38Q18 40 20 48 M27 55Q16 56 14 48Q21 48 27 55', metal, mirror);
      if (rank >= 14) path('M14 30Q7 19 15 13Q17 20 14 30M20 48Q16 40 21 36Q24 44 20 48M27 55Q20 48 25 44Q29 49 27 55', metal, mirror);
    }
    if (rank === 15) {
      path('M19 10 26 14 32 7 38 14 45 10 42 19 22 19Z', metal);
      star(32, 33, 1.39);
      path('M26 47 32 50 38 47 32 54Z', metal);
    } else if (rank === 14) star(32, 27, 1.57);
    else {
      if (rank !== 12) star(32, rank === 11 ? 29 : 19, rank === 11 ? 1.25 : .86);
      if (rank > 11) { star(24, 34, .78); star(40, 34, .78); }
    }
  }
  return svg;
}

export function rankRequirement(item: ItemId, rank?: number): string {
  const set = ITEMS[item].set;
  if (!set) return '';
  const need = MILITARY_RANKS[EQUIPMENT_SETS[set].requiredRank].name;
  const current = rank === undefined ? undefined : MILITARY_RANKS[rank];
  return '需要' + need + ' · 当前' + (current?.name ?? '未授衔');
}

export function rankEmblem(rank: number): SVGSVGElement {
  if (!templates.has(rank)) templates.set(rank, emblem(rank));
  return templates.get(rank)!.cloneNode(true) as SVGSVGElement;
}

export function setOwnRank(label: HTMLElement, rank: OwnRank): void {
  label.classList.toggle('unranked', rank === undefined);
  if (rank === null) label.replaceChildren();
  else if (rank === undefined) label.replaceChildren(emblem(), '未授衔');
  else label.replaceChildren(rankEmblem(rank), MILITARY_RANKS[rank].name);
}

export function rankLabel(badge: MilitaryBadge): HTMLSpanElement {
  const label = document.createElement('span');
  label.className = 'rank-label';
  const rank = MILITARY_RANKS[badge.rank];
  if (badge.title) {
    const title = document.createElement('span');
    title.className = 'rank-title';
    title.textContent = MILITARY_TITLES[badge.title];
    label.append(title);
  }
  label.append(rankEmblem(badge.rank), rank.name);
  return label;
}
