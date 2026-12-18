import { bagTotals, canEquipClass, enhanceName, gemCost, GEM_COLORS, GEM_NAMES, GEM_STATS,
  ITEMS, ORE_PER_INGOT, PICKAXE_COST, prepareSmith, weaponGem } from '@mmo/shared';
import type { Bag, CharacterClass, GemId, ItemId, Pickaxe, SmithAction } from '@mmo/shared';
import { itemIcon, uiText } from './ui';

function line(parent: HTMLElement, label: string, text: string, item?: ItemId) {
  const row = document.createElement('div');
  row.className = 'smith-line';
  if (item) row.append(itemIcon(item));
  const copy = document.createElement('div');
  copy.append(uiText('smith-name', label), uiText('smith-note', text));
  row.append(copy);
  parent.append(row);
  return row;
}

/** 工作台只使用真实行囊格。重绘时保留滚动、宝石颜色及选中的武器。 */
export class SmithPanel {
  readonly element = document.createElement('div');
  pickaxe: Pickaxe = 'bronze';
  send?: (request: SmithAction) => void;
  private index = -1;
  private color: typeof GEM_COLORS[number] = 'red';
  private page = '';
  private readonly status = uiText('forge-status', '');
  constructor() {
    this.element.className = 'forge-runes smith-panel';
    this.status.setAttribute('role', 'status');
  }
  feedback(text: string, ok: boolean) {
    this.status.textContent = text;
    this.status.dataset.tone = ok ? 'success' : 'error';
  }
  render(page: string, bag: Bag, role: CharacterClass, busy: boolean) {
    if (page !== 'gems' && page !== 'smelt') return;
    const scroll = this.page === page ? this.element.scrollTop : 0;
    if (page !== this.page) this.feedback('', true);
    this.page = page;
    const totals = bagTotals(bag);
    const count = (item: ItemId) => totals[item] ?? 0;
    const refresh = () => this.render(page, bag, role, busy);
    const action = (row: HTMLElement, label: string, req: SmithAction) => {
      const b = document.createElement('button');
      b.className = 'forge-submit'; b.type = 'button'; b.textContent = label;
      const test = prepareSmith(bag, this.pickaxe, req);
      b.disabled = busy || typeof test === 'string';
      if (typeof test === 'string') b.title = test;
      b.onclick = () => {
        if (busy || b.disabled) return;
        this.feedback('正在等待铁匠确认…', true);
        this.send?.(req);
      };
      row.append(b);
    };
    this.element.replaceChildren(this.status);
    if (page === 'smelt') {
      const ore = count('iron_ore'), ingots = count('forge_ingot');
      const max = Math.floor(ore / ORE_PER_INGOT);
      const row = line(this.element, '冶炼锻铁锭', '每 ' + ORE_PER_INGOT + ' 个铁矿石炼成 1 锭 · 持有铁矿石 ' + ore, 'forge_ingot');
      action(row, '炼 1 锭', { action: 'smelt', count: 1 });
      action(row, '全部炼制 ×' + max, { action: 'smelt', count: max });
      const steel = this.pickaxe === 'steel';
      const pick = line(this.element, steel ? '钢制矿镐' : '青铜矿镐',
        steel ? '可采集普通矿、富矿和精铁矿' : '锻铁锭 ' + ingots + ' / ' + PICKAXE_COST + ' · 升级后解锁富矿和精铁矿');
      const img = document.createElement('img');
      img.src = import.meta.env.BASE_URL + 'ui/pickaxe_' + this.pickaxe + '.webp';
      img.alt = ''; pick.prepend(img);
      if (!steel) action(pick, '升级钢镐', { action: 'upgrade' });
      line(this.element, '普通铁矿脉 · 个人', '每处 3 个铁矿石，15 分钟刷新。额外获得宝石原石的概率为 5%。', 'iron_ore');
      line(this.element, '富铁矿脉 · 共享', '每处 9 个铁矿石，20 分钟刷新。额外获得宝石原石的概率为 20%。', 'raw_gem');
      line(this.element, '铁心洲精铁矿 · 阵营争夺', '需钢制矿镐。外围每处 1 份，40 分钟刷新。中央每次 2 份，20 分钟刷新。', 'refined_iron');
      this.element.append(uiText('forge-runes-intro', '打开大地图选择矿脉导航。靠近矿脉后点击采集，电脑端也可按 F 采集，移动和受伤会打断采集。'));
    } else {
      const colors = document.createElement('div');
      colors.className = 'smith-colors';
      for (const color of GEM_COLORS) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'forge-page-tab';
        b.setAttribute('aria-pressed', String(color === this.color));
        b.append(itemIcon(`gem_${color}_1`), GEM_NAMES[color]);
        b.onclick = () => { this.color = color; refresh(); };
        colors.append(b);
      }
      this.element.append(colors, uiText('forge-runes-intro', '原石 ×' + count('raw_gem') +
        ' · 成功率 100% · 蓝宝石仅限法师武器 · 有效敏捷上限 27'));
      for (const tier of [1,2,3] as const) {
        const gem: GemId = `gem_${this.color}_${tier}`;
        const row = line(this.element, ITEMS[gem].name + ' · ' + GEM_STATS[this.color] + ' +' + tier,
          '消耗 ' + gemCost(gem) + ' 原石 · 持有 ' + count(gem), gem);
        action(row, '切割', { action: 'cut', gem });
      }
      const list = bag.slots.flatMap((s,i) => s && ITEMS[s.item].weapon && canEquipClass(role,s.item) ? [i] : []);
      if (!list.includes(this.index)) this.index = list[0] ?? -1;
      this.element.append(uiText('forge-section-title', '武器镶嵌 · 独立一孔 · 免费拆卸'));
      if (!list.length) this.element.append(uiText('forge-runes-intro', '请先将本职业武器卸下放入行囊。'));
      else {
        const select = document.createElement('select');
        select.setAttribute('aria-label', '选择镶嵌武器');
        for (const index of list) {
          const s = bag.slots[index]!;
          select.add(new Option('第 ' + (index + 1) + ' 格 · ' + enhanceName(ITEMS[s.item].name, s.enhance ?? 0) +
            ' · ' + (s.gem ? ITEMS[s.gem].name : '空孔'), String(index), false, index === this.index));
        }
        select.onchange = () => { this.index = Number(select.value); refresh(); };
        this.element.append(select);
        const stack = bag.slots[this.index]!;
        const base = { index: this.index, item: stack.item, enhance: stack.enhance ?? 0 };
        if (stack.gem) {
          const row = line(this.element, ITEMS[stack.gem].name, '拆卸需行囊空间', stack.gem);
          action(row, '拆卸', { action: 'remove', ...base, gem: stack.gem });
        } else {
          const gems = bag.slots.flatMap(s => {
            const gem = weaponGem(stack.item, s?.item);
            return gem ? [gem] : [];
          });
          if (!gems.length) this.element.append(uiText('forge-runes-intro', '暂无适用宝石，可在上方切割。'));
          for (const gem of new Set(gems)) {
            const row = line(this.element, ITEMS[gem].name, ITEMS[gem].description!, gem);
            action(row, '镶嵌', { action: 'socket', ...base, gem });
          }
        }
      }
    }
    this.element.scrollTop = scroll;
  }
}
