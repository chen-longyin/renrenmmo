import {
  FACTION_NAMES, MAJOR, MILITARY_BOARDS, MILITARY_LEVEL, MILITARY_LEVEL_GAP, MILITARY_MIN, MILITARY_POINTS,
  ITEMS, MILITARY_RANKS, MILITARY_SUPPLY_MIN, MILITARY_TITLES, eligibleForTitle, militarySupplyItems,
} from '@mmo/shared';
import type { MilitaryBoard, MilitaryRequest, MilitaryStandings, MilitaryStatus } from '@mmo/shared';
import type { Hud } from './hud';
import { itemIcon, uiIcon } from './ui';
import { rankEmblem } from './militaryBadge';

const tabs = { career: '军衔进度', board: '阵营周榜', supply: '军需补给' };
const labels = { total: '总军功', transport: '护运积分', combat: '对战军功' };
const min = MILITARY_MIN, points = MILITARY_POINTS;
const rules = {
  total: '总军功 ' + min.total + '、护运积分 ' + min.transport + '、对战军功 ' + min.combat,
  transport: `护运积分 ${min.escortTitle}，交付 +${points.delivery}、护送 +${points.escort}，所有军衔均计分`,
  combat: '对战军功 ' + min.battleTitle + '，主攻击败至少 ' + min.opponents + ' 名不同对手',
};
type Page = keyof typeof tabs;
type PanelHud = Pick<Hud, 'onBeforePanelOpen' | 'hideItemTooltip' | 'closePanels' | 'setExternalPanel'>;
function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}
function button(text: string, action: () => void, cls = 'story-secondary') {
  const el = node('button', cls, text);
  el.type = 'button'; el.onclick = action;
  return el;
}

export class MilitaryPanel {
  private readonly dialog = node('dialog', 'game-panel story-dialog military-panel');
  private readonly content = node('div', 'military-content');
  private readonly nav = node('nav', 'military-tabs');
  private readonly message = node('div', 'military-message');
  private tab: Page = 'career';
  private board: MilitaryBoard = 'total';
  private status?: MilitaryStatus;
  private standings?: MilitaryStandings;
  private waiting = false;
  private lastRefresh = -Infinity;
  private refreshTimer?: number;
  private boardFailed = false;
  private near = false;

  constructor(private readonly hud: PanelHud, private readonly send: (msg: MilitaryRequest) => boolean,
    private readonly visit: () => void) {
    const header = node('header', 'panel-header');
    const title = node('h2', 'panel-title', '军衔与军需');
    title.id = 'military-title';
    this.dialog.setAttribute('aria-labelledby', title.id);
    const close = button('', () => this.close(), 'panel-close');
    close.ariaLabel = '关闭军衔与军需'; close.append(uiIcon('close'));
    header.append(title, close);
    for (const key of Object.keys(tabs) as Page[]) {
      const b = button(tabs[key], () => this.select(key));
      b.dataset.page = key;
      this.nav.append(b);
    }
    this.message.setAttribute('role', 'status');
    this.dialog.append(header, this.nav, this.content, this.message);
    this.dialog.addEventListener('cancel', e => { e.preventDefault(); this.close(); });
    this.dialog.addEventListener('keydown', e => e.stopPropagation());
    document.body.append(this.dialog);
  }

  get rank(): number | undefined { return this.status?.rank; }
  get open(): boolean { return this.dialog.open; }

  show(tab: Page): void {
    this.hud.onBeforePanelOpen?.();
    this.hud.hideItemTooltip();
    this.hud.closePanels();
    this.select(tab);
    this.dialog.showModal();
    this.hud.setExternalPanel(true);
  }

  private select(tab: Page): void {
    this.stopRefresh();
    this.tab = tab;
    this.message.textContent = '';
    this.content.scrollTop = 0;
    for (const b of this.nav.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.page === tab));
    this.render();
    if (tab === 'board') this.refresh();
  }

  close(): void {
    this.stopRefresh();
    if (!this.open) return;
    this.dialog.close();
    this.hud.setExternalPanel(false);
  }

  dispose(): void { this.close(); this.dialog.remove(); }

  setNear(near: boolean): void {
    if (near === this.near) return;
    this.near = near;
    if (this.open && this.tab === 'supply') this.render();
  }

  update(status: MilitaryStatus, text?: string): void {
    const changed = status.week !== this.status?.week;
    if (changed || status.current.claimed) this.waiting = false;
    if (changed) {
      this.stopRefresh();
      this.boardFailed = false;
      this.standings = undefined;
      this.lastRefresh = -Infinity;
      this.message.textContent = '';
    }
    this.status = status;
    if (!this.open) return;
    if (text) this.message.textContent = text;
    this.render();
    if (this.tab === 'board') this.refresh();
  }

  error(text: string): void {
    this.waiting = false;
    this.message.textContent = text;
    if (this.open) this.render();
  }

  private stopRefresh(): void {
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
  }

  private refresh(retrying = false): void {
    if (!this.status || this.tab !== 'board' || this.refreshTimer !== undefined) return;
    const now = performance.now(), wait = this.lastRefresh + 1100 - now;
    if (wait > 0) {
      this.refreshTimer = window.setTimeout(() => {
        this.refreshTimer = undefined;
        this.refresh(retrying);
      }, Math.ceil(wait));
      return;
    }
    this.lastRefresh = now;
    if (this.boardFailed) { this.boardFailed = false; this.render(); }
    if (!this.send({ t: 'militaryBoard' })) {
      this.boardFailed = true;
      this.error('连接已断开，请重新进入。');
      return;
    }
    // 旧周响应不能填充新榜。首次读取未收到当周数据时，只自动重试一次。
    if (!this.standings) this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = undefined;
      if (!retrying) this.refresh(true);
      else { this.boardFailed = true; this.render(); }
    }, 1500);
  }

  ranking(data: MilitaryStandings): void {
    if (data.week !== this.status?.week) return;
    this.stopRefresh();
    this.boardFailed = false;
    this.standings = data;
    if (this.open && this.tab === 'board') this.render();
  }

  private render(): void {
    const s = this.status;
    const scroll = this.content.scrollTop;
    const expanded = this.content.querySelector('details')?.open;
    this.content.replaceChildren();
    if (!s) {
      this.content.append(rankEmblem(0), node('p', 'military-locked', '角色达到 ' + MILITARY_LEVEL + ' 级后自动授予列兵军衔。'));
      return;
    }
    if (this.tab === 'career') this.career(s, expanded);
    else if (this.tab === 'board') this.leaders(s);
    else this.supply(s);
    this.content.scrollTop = scroll;
  }

  private career(s: MilitaryStatus, expanded = false): void {
    const rank = MILITARY_RANKS[s.rank], next = MILITARY_RANKS[s.rank + 1];
    const hero = node('div', 'military-hero');
    const overview = node('div', 'military-progress');
    const heading = node('div', 'military-line');
    heading.append(node('b', '', rank.name), node('span', '', s.title ? MILITARY_TITLES[s.title] : `第 ${s.rank + 1} / ${MILITARY_RANKS.length} 衔`));
    const bar = node('progress', 'military-bar');
    bar.max = next ? next.total - rank.total : 1;
    bar.value = next ? s.total - rank.total : 1;
    bar.ariaLabel = '本级晋升进度';
    const gap = next ? Math.max(0, next.combat - s.combat) : 0;
    overview.append(heading, bar, node('div', '', next ?
      '距' + next.name + '还需 ' + Math.max(0, next.total - s.total) + ' 军功' + (gap ? '，含对战 ' + gap : '') : '已达最高军衔'));
    hero.append(rankEmblem(s.rank), overview);
    this.content.append(hero, node('div', 'military-line military-lifetime', '累计军功 ' + s.total + '　其中对战 ' + s.combat));
    this.content.append(node('p', 'military-note', s.rank >= MAJOR
      ? '当前军衔仅可通过击杀敌方阵营玩家获得军功。助攻、护运及协作不再增加军功。'
      : `晋升少校前，交付 +${points.delivery}、护送 +${points.escort}、助攻 +${points.assist}、巨龙 +${points.dragon}、悬赏全清 +${points.weekly}。少校起仅主攻击杀计军功。`));
    this.content.append(node('h3', '', '本周贡献'));
    const stats = node('div', 'military-stats');
    for (const key of MILITARY_BOARDS) {
      const cell = node('div', '', labels[key]);
      cell.append(node('strong', '', String(s.current[key])));
      stats.append(cell);
    }
    this.content.append(stats, node('h3', '', '历周荣誉'));
    const history = node('div', 'military-history');
    for (const key of MILITARY_BOARDS) history.append(node('span', '', MILITARY_TITLES[key] + ' ×' + s.history[key]));
    this.content.append(history);
    const details = node('details', 'military-ranks');
    details.open = expanded;
    details.append(node('summary', '', '全部军衔与击杀规则'),
      node('p', '', `同衔主攻击杀 +10，对手每高一衔多得 2，每低一衔少得 2，最低 4、最高 20。双方须满 ${MILITARY_LEVEL} 级，对手最多低 ${MILITARY_LEVEL_GAP} 级。`),
      node('p', '', '倒地前 15 秒内实扣伤害最高且达到对手生命上限 10% 的为主攻。对手需有反击或正在携货。复活后 30 秒不计，同一对手双向间隔 30 分钟，每日最多 2 次。'));
    MILITARY_RANKS.forEach((r, i) => {
      const row = node('div', 'military-line' + (i === s.rank ? ' current' : ''));
      row.append(rankEmblem(i), node('span', '', r.name), node('span', '', r.total + ' 军功' + (r.combat ? ' · 含对战 ' + r.combat : '')));
      details.append(row);
    });
    this.content.append(details);
  }

  private leaders(s: MilitaryStatus): void {
    const top = node('div', 'military-line');
    top.append(node('b', '', (this.standings ? FACTION_NAMES[this.standings.faction] : '本阵营') + ' · ' + s.week + ' 起'),
      button('刷新', () => this.refresh()));
    const nav = node('div', 'military-tabs');
    for (const key of MILITARY_BOARDS) {
      const b = button(MILITARY_TITLES[key], () => { this.board = key; this.render(); this.content.scrollTop = 0; });
      b.setAttribute('aria-pressed', String(this.board === key));
      nav.append(b);
    }
    const board = this.board, data = this.standings?.boards[board];
    const progress = board === 'combat' ? `。本周已主攻击败 ${s.current.opponents} 名不同对手。` : '';
    this.content.append(top, nav, node('p', 'military-note', '入选条件 · ' + rules[board] + progress),
      node('div', 'military-line', '我的排名 ' + (data?.place ?? '—') + '　' + labels[board] + ' ' + s.current[board] +
        '　' + (eligibleForTitle(board, s.current) ? '已达标' : '未达标')));
    const list = node('ol', 'military-list');
    if (!data?.rows.length) list.append(node('li', '', data ? '本周暂无记录' :
      this.boardFailed ? '暂时无法读取周榜，请点击刷新。' : '正在读取周榜…'));
    data?.rows.forEach((row, i) => {
      const line = node('li', 'military-line');
      line.append(node('b', '', String(i + 1)), node('span', '', row.name),
        node('span', '', row.eligible ? '达标' : ''), node('strong', '', String(row.score)));
      list.append(line);
    });
    this.content.append(list, node('p', 'military-note', '展示前 30 名。每周一 0 点（北京）依次评选三项荣誉，重复获奖顺延，称号保留一周。'));
  }

  private supply(s: MilitaryStatus): void {
    const current = s.current, needed = Math.max(0, MILITARY_SUPPLY_MIN - current.total);
    const rank = current.claimed ? current.claimedRank : s.rank;
    this.content.append(node('h3', '', rank === undefined ? '本周补给' :
      MILITARY_RANKS[rank].name + (current.claimed ? ' · 领取时军衔' : ' · 每周补给')),
      node('p', 'military-note', '本周军功 ' + current.total + ' / ' + MILITARY_SUPPLY_MIN + '　每周一 0 点（北京）刷新'));
    const items = node('div', 'military-supplies');
    for (const [item, count] of rank === undefined ? [] : militarySupplyItems(rank)) {
      const line = node('div', 'military-line military-item');
      line.append(itemIcon(item), node('span', '', ITEMS[item].name), node('b', '', '× ' + count));
      items.append(line);
    }
    const claim = button(current.claimed ? '本周已领取' : this.waiting ? '正在确认…' : needed ?
      '还需 ' + needed + ' 军功' : this.near ? '领取军需' : '前往战团导师', () => {
      if (!this.near) { this.close(); this.visit(); return; }
      this.waiting = this.send({ t: 'claimMilitary', week: s.week });
      if (!this.waiting) this.error('连接已断开，请重新进入。');
      this.render();
    }, 'story-primary military-claim');
    claim.disabled = this.waiting || current.claimed || needed > 0;
    this.content.append(items, node('p', 'military-note', '本村战团导师每周发放一次，按领取时的军衔结算。晋升不补差，未领不结转。'), claim);
  }
}
