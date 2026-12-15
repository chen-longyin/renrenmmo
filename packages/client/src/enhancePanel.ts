import {
  BAG_SIZE,
  ENHANCE_MAX,
  RUNE_IDS,
  RUNE_RECIPES,
  ITEMS,
  QUALITY_NAMES,
  SLOT_NAMES,
  bagTotals,
  canEquipClass,
  combatStats,
  enhanceChance,
  enhanceCost,
  enhanceName,
  equipmentWithItem,
  levelDamage,
  parseRuneId,
  runeCount,
  runeEffect,
  runeId,
  runeName,
  runeRollProblem,
} from '@mmo/shared';
import type { Affix, Bag, CharacterClass, EnhanceMap, Equipment, ItemId, RunePouch } from '@mmo/shared';
import type { ItemTooltip } from './itemTooltip';
import { itemIcon, uiIcon, uiText } from './ui';

export type ForgePhase = 'idle' | 'confirming' | 'settling' | 'uncertain';
/** 服务器确认过的候选符文；没有候选时为 null。 */
export type RuneOffer = { offerId: number; recipe: string; candidates: readonly Affix[] };

function block(className: string, tag = 'div'): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  return element;
}
function button(className: string, label: string, click: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.onclick = click;
  return element;
}
function percent(value: number): string {
  return `${Number((value * 100).toFixed(1))}%`;
}

/** 铁匠只保留强化和符文两页；强化列表直接对应真实背包格。 */
export class EnhancePanel {
  readonly element = block('forge-panel game-panel', 'section');
  onClose: () => void = () => {};
  onEnhance: (index: number, item: ItemId, target: number) => void = () => {};
  onRollRunes: (recipe: string) => void = () => {};
  onChooseRune: (offerId: number, pick: number) => void = () => {};
  onBag: () => void = () => {};
  private readonly wallet = uiText('forge-wallet-value', '0');
  private readonly levelText = uiText('forge-player-level', '');
  private readonly list = block('forge-list');
  private readonly detail = block('forge-detail');
  private readonly status = block('forge-status');
  private readonly cost = uiText('forge-cost', '');
  private readonly submit = button('forge-submit', '强化装备', () => this.enhance());
  private readonly back = button('forge-back', '‹ 装备列表', () => this.showList());
  private readonly pageTabs = new Map<'enhance' | 'runes', HTMLButtonElement>();
  private readonly runePage = block('forge-runes');
  private readonly runeStatus = uiText('forge-status', '');
  private readonly runeOfferBox = block('forge-rune-offer');
  private readonly runePouchBox = block('forge-rune-pouch');
  private readonly runeRecipes = new Map<string, {
    button: HTMLButtonElement; level: HTMLElement; gold: HTMLElement;
    materials: { item: ItemId; count: number; row: HTMLElement; amount: HTMLElement }[];
  }>();
  private pouch: RunePouch = {};
  private offer: RuneOffer | null = null;
  private runePending = false;
  private runeMessage: { text: string; tone: string } | null = null;
  private renderedOfferId = -1;
  private renderedPouchKey = '';
  private readonly closeButton = button('panel-close', '', () => this.onClose());
  private bag: Bag = { gold: 0, slots: [] };
  private gear: Equipment = {};
  private enhances: EnhanceMap = {};
  private classId?: CharacterClass;
  private level = 1;
  private phase: ForgePhase = 'idle';
  private blocked = false;
  private result: { text: string; tone: string } | null = null;
  private selectedIndex: number | undefined;
  private opener: HTMLElement | null = null;
  private readonly rows = new Map<number, {
    button: HTMLButtonElement; name: HTMLElement; requirement: HTMLElement; state: HTMLElement;
  }>();
  private renderedSelection: string | undefined;

  constructor(private readonly tooltip: ItemTooltip) {
    this.element.hidden = true;
    this.element.dataset.page = 'list';
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-modal', 'true');
    this.element.setAttribute('aria-labelledby', 'forge-title');
    const header = block('forge-header');
    const emblem = block('forge-emblem');
    emblem.append(itemIcon('hammer_2'));
    const titles = block('forge-titles');
    const title = block('forge-title', 'h2');
    title.id = 'forge-title';
    title.textContent = '铁匠工坊';
    titles.append(uiText('forge-eyebrow', '强化 · 符文'), title);
    const account = block('forge-account');
    const coins = block('forge-wallet');
    coins.append(itemIcon('gold'), this.wallet);
    account.append(this.levelText, coins);
    this.closeButton.setAttribute('aria-label', '关闭铁匠工坊');
    this.closeButton.append(uiIcon('close'));
    header.append(emblem, titles, account, this.closeButton);

    const workspace = block('forge-workspace');
    const sidebar = block('forge-sidebar');
    this.list.setAttribute('aria-label', '可强化的装备');
    sidebar.append(uiText('forge-section-title', '本职业可强化装备'), this.list,
      uiText('forge-list-note', '含通用装备。穿戴中的装备请先卸下放回背包。最高强化至 +10，失败不破碎。'));
    const right = block('forge-right');
    this.back.setAttribute('aria-label', '返回装备列表');
    const footer = block('forge-footer');
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');
    const actions = block('forge-actions');
    const price = block('forge-price');
    price.append(uiText('forge-caption', '强化费用'), this.cost);
    actions.append(price, this.submit);
    footer.append(this.status, actions,
      uiText('forge-guarantee', '失败 50% 降 1 级 · 50% 保持原级 · 不破碎 · 不消耗材料'));
    right.append(this.back, this.detail, footer);

    const pages = block('forge-pages');
    pages.setAttribute('aria-label', '铁匠工坊页面');
    for (const [key, label] of [['enhance', '强化装备'], ['runes', '符文工坊']] as const) {
      const tab = button('forge-page-tab', label, () => this.showPage(key));
      pages.append(tab);
      this.pageTabs.set(key, tab);
    }
    this.buildRunes();

    workspace.append(sidebar, right, this.runePage);
    this.element.append(header, pages, workspace);
    this.element.addEventListener('keydown', event => this.keydown(event));
  }

  /** 符文页节点只创建一次，库存与候选变化只改文字和可用状态。 */
  private buildRunes(): void {
    const recipes = block('forge-rune-recipes');
    for (const recipe of RUNE_RECIPES) {
      const card = block('forge-rune-recipe');
      const head = block('forge-rune-recipe-head');
      const level = uiText('forge-level-need', '');
      head.append(uiText('forge-section-title', recipe.name), level);
      const cost = block('forge-requirements');
      const materials: { item: ItemId; count: number; row: HTMLElement; amount: HTMLElement }[] = [];
      for (const { item, count } of recipe.materials) {
        const row = block('forge-material');
        const art = block('forge-material-icon');
        art.append(itemIcon(item));
        this.tooltip.bind(art, () => ({ item }));
        art.setAttribute('aria-label', ITEMS[item].name);
        const amount = uiText('forge-material-amount', '');
        row.append(art, uiText('forge-material-name', ITEMS[item].name), amount);
        cost.append(row);
        materials.push({ item, count, row, amount });
      }
      const gold = uiText('forge-gold-need', '');
      cost.append(gold);
      const roll = button('forge-submit', '刻符文', () => this.rollRunes(recipe.id));
      card.append(head, uiText('forge-rune-recipe-note', recipe.description), cost, roll);
      recipes.append(card);
      this.runeRecipes.set(recipe.id, { button: roll, level, gold, materials });
    }
    this.runeStatus.setAttribute('role', 'status');
    this.runeStatus.setAttribute('aria-live', 'polite');
    this.runePage.append(
      uiText('forge-runes-intro', '刻符文：按配方付一次材料，刻出三个候选，三选一存进符文袋。重新刻会作废当前候选，材料不退。符文袋不占背包格子，镶嵌与拆卸在背包里免费完成。'),
      this.runeStatus, recipes, this.runeOfferBox, this.runePouchBox,
    );
  }

  get open(): boolean { return !this.element.hidden; }
  show(classId: CharacterClass): void {
    if (this.open) return;
    if (this.classId !== classId) {
      this.classId = classId;
      this.clearSelection();
    }
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.element.hidden = false;
    this.render();
    this.closeButton.focus({ preventScroll: true });
  }
  hide(): void {
    if (!this.open) return;
    this.tooltip.hide();
    this.element.hidden = true;
    if (this.opener?.isConnected) this.opener.focus({ preventScroll: true });
  }
  inventory(bag: Bag, gear: Equipment, enhances: EnhanceMap = {}): void {
    const selected = this.selectedIndex;
    const original = selected === undefined ? undefined : this.bag.slots[selected]?.item;
    this.bag = bag;
    this.gear = gear;
    this.enhances = enhances;
    this.renderedSelection = undefined;
    if (selected !== undefined && this.stackAt(selected)?.item !== original) this.clearSelection();
    if (this.open) this.render();
  }
  progression(level: number): void {
    this.level = level;
    if (this.open) this.render();
  }
  activity(phase: ForgePhase, blocked: boolean): void {
    if (this.phase === phase && this.blocked === blocked) return;
    this.phase = phase;
    this.blocked = blocked;
    if (this.open) this.render();
  }
  feedback(text: string, success: boolean): void {
    this.result = { text, tone: success ? 'success' : 'error' };
    if (this.open) this.render();
  }
  private showList(): void {
    this.tooltip.hide();
    this.element.dataset.page = 'list';
    this.rows.get(this.selectedIndex ?? -1)?.button.focus({ preventScroll: true });
  }
  private clearSelection(): void {
    this.selectedIndex = undefined;
    this.renderedSelection = undefined;
    this.result = null;
    if (this.element.dataset.page === 'detail') this.element.dataset.page = 'list';
  }
  // 强化使用背包原格。职业限制与服务器一致，穿戴等级只用于提醒。
  private stackAt(index: number) {
    const stack = this.bag.slots[index];
    return stack && this.classId && canEquipClass(this.classId, stack.item) ? stack : undefined;
  }
  private select(index: number): void {
    if (!this.stackAt(index)) return;
    this.selectedIndex = index;
    this.result = null;
    this.element.dataset.page = 'detail';
    this.render();
    if (this.back.getClientRects().length) this.back.focus({ preventScroll: true });
  }
  private enhance(): void {
    if (this.phase !== 'idle' || this.blocked || this.selectedIndex === undefined) return;
    const stack = this.stackAt(this.selectedIndex);
    if (!stack) return;
    const target = (stack.enhance ?? 0) + 1;
    if (target > ENHANCE_MAX || this.bag.gold < enhanceCost(stack.item, target)) return;
    this.result = null;
    this.onEnhance(this.selectedIndex, stack.item, target);
  }
  private showPage(page: 'enhance' | 'runes'): void {
    this.tooltip.hide();
    this.element.dataset.page = page === 'runes' ? 'runes' : 'list';
    this.render();
  }
  private rollRunes(recipe: string): void {
    if (this.runePending || this.phase !== 'idle' || this.blocked) return;
    if (runeRollProblem(this.bag, this.level, recipe)) return;
    this.runeMessage = null;
    this.onRollRunes(recipe);
  }
  private chooseRune(pick: number): void {
    if (this.runePending || this.phase !== 'idle' || this.blocked || !this.offer) return;
    this.runeMessage = null;
    this.onChooseRune(this.offer.offerId, pick);
  }
  runes(pouch: RunePouch, offer: RuneOffer | null, pending: boolean): void {
    this.pouch = pouch;
    this.offer = offer;
    this.runePending = pending;
    if (this.open) this.renderRunes();
  }
  runeFeedback(text: string, success: boolean): void {
    this.runeMessage = { text, tone: success ? 'success' : 'error' };
    if (this.open) this.renderRunes();
  }
  private renderRunes(): void {
    const busy = this.runePending || this.phase !== 'idle' || this.blocked;
    const totals = bagTotals(this.bag);
    for (const recipe of RUNE_RECIPES) {
      const row = this.runeRecipes.get(recipe.id)!;
      const problem = runeRollProblem(this.bag, this.level, recipe.id);
      row.level.textContent = `等级 ${this.level} / ${recipe.level}${this.level < recipe.level ? ' · 等级不足' : ' · 已满足'}`;
      row.level.dataset.missing = String(this.level < recipe.level);
      row.gold.textContent = `${this.bag.gold} / ${recipe.gold} 金币${this.bag.gold < recipe.gold ? ` · 缺 ${recipe.gold - this.bag.gold}` : ' · 已备齐'}`;
      row.gold.dataset.missing = String(this.bag.gold < recipe.gold);
      for (const material of row.materials) {
        const owned = totals[material.item] ?? 0;
        material.amount.textContent = `${owned} / ${material.count}`;
        material.row.dataset.missing = String(owned < material.count);
      }
      row.button.disabled = busy || !!problem;
      row.button.textContent = this.runePending ? '正在刻…'
        : problem === 'level' ? '等级不足' : problem === 'gold' ? '金币不足'
        : problem === 'materials' ? '材料不足' : '刻符文';
    }
    const offerId = this.offer?.offerId ?? 0;
    if (offerId !== this.renderedOfferId) {
      this.renderedOfferId = offerId;
      this.runeOfferBox.replaceChildren();
      if (this.offer) {
        const list = block('forge-rune-candidates');
        this.offer.candidates.forEach((affix, pick) => {
          const card = block('forge-rune-candidate');
          card.append(uiText('rune-name', runeName(affix)), uiText('rune-effect', runeEffect(affix)));
          card.append(button('armory-action primary', '保存', () => this.chooseRune(pick)));
          list.append(card);
        });
        this.runeOfferBox.append(uiText('forge-section-title', '本次刻出的候选 · 三选一'), list,
          uiText('forge-list-note', '保存一枚后其余作废；重新刻会作废当前候选，材料不退。'));
      } else {
        this.runeOfferBox.append(uiText('detail-note', '还没有候选：在上方选一个配方刻一次。'));
      }
    }
    for (const keep of this.runeOfferBox.querySelectorAll('button')) keep.disabled = busy;
    const owned = RUNE_IDS.map((id) => parseRuneId(id)!).filter((affix) => runeCount(this.pouch, affix) > 0);
    const pouchKey = owned.map((affix) => `${runeId(affix)}:${runeCount(this.pouch, affix)}`).join(',');
    if (pouchKey !== this.renderedPouchKey) {
      this.renderedPouchKey = pouchKey;
      this.runePouchBox.replaceChildren(uiText('forge-section-title', '符文袋'));
      if (!owned.length) this.runePouchBox.append(uiText('detail-note', '符文袋是空的。'));
      else {
        const list = block('forge-rune-pouch-list');
        for (const affix of owned)
          list.append(uiText('rune-chip', `${runeName(affix)} · ${runeEffect(affix)} ×${runeCount(this.pouch, affix)}`));
        this.runePouchBox.append(list,
          uiText('forge-list-note', '在背包里选中一件装备即可镶嵌或拆卸，镶嵌免费、随时可换。'));
      }
    }
    const message = this.runeMessage?.text
      ?? (this.runePending ? '正在等待铁匠刻出候选，请勿重复操作。'
        : this.offer ? '选一枚保存进符文袋，或重新刻一次。' : '选择一个配方开始刻符文。');
    if (this.runeStatus.textContent !== message) this.runeStatus.textContent = message;
    this.runeStatus.dataset.tone = this.runeMessage?.tone ?? (this.runePending ? 'pending' : 'muted');
  }

  private render(): void {
    const onRunes = this.element.dataset.page === 'runes';
    for (const [key, tab] of this.pageTabs) tab.setAttribute('aria-pressed', String(key === (onRunes ? 'runes' : 'enhance')));
    this.renderRunes();
    this.wallet.textContent = this.bag.gold.toLocaleString('zh-CN');
    this.levelText.textContent = `角色等级 ${this.level}`;
    this.renderList();
    if (!onRunes) this.renderDetail();
    else this.renderedSelection = undefined;
  }

  private renderList(): void {
    const visible = new Map<number, { item: ItemId; count: number; enhance: number }>();
    for (let index = 0; index < BAG_SIZE; index++) {
      const stack = this.stackAt(index);
      if (!stack) continue;
      visible.set(index, { item: stack.item, count: stack.count, enhance: stack.enhance ?? 0 });
    }
    for (const [index, row] of this.rows) {
      if (!visible.has(index)) {
        row.button.remove();
        this.rows.delete(index);
      }
    }
    let previous: HTMLElement | null = null;
    for (const [index, stack] of visible) {
      let row = this.rows.get(index);
      if (!row) {
        const node = button('forge-recipe', '', () => this.select(index));
        const icon = block('forge-recipe-icon');
        const content = block('forge-recipe-copy');
        const name = uiText('forge-recipe-name', '');
        const state = uiText('forge-recipe-state', '');
        const requirement = uiText('forge-recipe-level', '');
        content.append(name, requirement, state);
        node.append(icon, content, uiText('forge-recipe-arrow', '›'));
        this.list.append(node);
        row = { button: node, name, requirement, state };
        this.rows.set(index, row);
      }
      const icon = row.button.querySelector<HTMLElement>('.forge-recipe-icon');
      if (icon) {
        icon.dataset.quality = ITEMS[stack.item].quality;
        icon.replaceChildren(itemIcon(stack.item));
      }
      row.name.textContent = enhanceName(ITEMS[stack.item].name, stack.enhance);
      const def = ITEMS[stack.item];
      row.requirement.textContent = `${SLOT_NAMES[def.slot!]} · ${def.requiredLevel} 级穿戴`;
      row.requirement.classList.toggle('level-warning', this.level < def.requiredLevel!);
      row.state.textContent = stack.enhance >= ENHANCE_MAX ? '已满 +10' : `下次成功率 ${percent(enhanceChance(stack.enhance + 1))}`;
      row.button.dataset.recipe = String(index);
      row.button.dataset.ready = String(stack.enhance < ENHANCE_MAX);
      row.button.setAttribute('aria-pressed', String(index === this.selectedIndex));
      if (previous) {
        if (previous.nextElementSibling !== row.button) previous.after(row.button);
      } else if (this.list.firstElementChild !== row.button) this.list.prepend(row.button);
      previous = row.button;
    }
    if (!visible.size) {
      this.list.replaceChildren(uiText('forge-list-note', '背包里没有适合当前职业的装备。'));
      this.rows.clear();
    } else if (this.list.querySelector('.forge-list-note')) {
      this.list.querySelector('.forge-list-note')!.remove();
    }
  }

  private renderDetail(): void {
    const index = this.selectedIndex;
    const stack = index === undefined ? undefined : this.stackAt(index);
    if (index === undefined || !stack) {
      this.renderedSelection = undefined;
      this.detail.replaceChildren(uiText('detail-note', '请选择一件背包里的装备开始强化。'));
      this.cost.textContent = '—';
      this.status.textContent = '';
      this.submit.textContent = '强化装备';
      this.submit.disabled = true;
      return;
    }
    const item = stack.item;
    const def = ITEMS[item];
    const from = stack.enhance ?? 0;
    const target = Math.min(ENHANCE_MAX, from + 1);
    const atMax = from >= ENHANCE_MAX;
    const gold = atMax ? 0 : enhanceCost(item, target);
    const chance = atMax ? 0 : enhanceChance(target);
    const key = `${index}:${item}:${from}:${this.level}:${this.bag.gold}:${this.phase}:${this.blocked}:${this.result?.text ?? ''}`;
    if (this.renderedSelection !== key) {
      this.renderedSelection = key;
      this.tooltip.hide();
      const hero = block('forge-hero');
      const card = (level: number, label: string): HTMLElement => {
        const node = block('forge-item-card');
        node.dataset.quality = def.quality;
        const art = block('forge-item-art');
        art.append(itemIcon(item));
        this.tooltip.bind(art, () => ({ item, enhance: level }));
        art.setAttribute('aria-label', enhanceName(def.name, level));
        node.append(uiText('forge-caption', label), art,
          uiText('forge-item-name', enhanceName(def.name, level)), uiText('forge-quality', QUALITY_NAMES[def.quality]));
        return node;
      };
      hero.append(card(from, '当前'), uiText('forge-upgrade-arrow', '›'), card(target, atMax ? '已满级' : '强化后'));
      const previewGear = equipmentWithItem(this.gear, item);
      const before = combatStats(previewGear, {}, { ...this.enhances, [def.slot!]: from }, this.classId, this.level);
      const afterEnhance = { ...this.enhances, [def.slot!]: target };
      const after = combatStats(previewGear, {}, afterEnhance, this.classId, this.level);
      const stats = block('forge-comparison');
      for (const [label, a, b, unit, lower] of [
        ['攻击', levelDamage(before.damage, this.level), levelDamage(after.damage, this.level), '', false],
        ['攻击间隔', before.interval / 1000, after.interval / 1000, '秒', true],
        ['护甲', before.armor, after.armor, '', false],
        ['法术伤害', before.mage.spellPower * 100, after.mage.spellPower * 100, '%', false],
        ['法力回复', before.mage.manaRegen, after.mage.manaRegen, '/秒', false],
      ] as const) {
        if (!a && !b) continue;
        const delta = Number((b - a).toFixed(2));
        const row = block('forge-stat');
        row.append(uiText('', label), uiText('forge-stat-values', `${Number(a.toFixed(2))}${unit} → ${Number(b.toFixed(2))}${unit}`),
          uiText('forge-stat-delta', delta === 0 ? '不变' : `${delta > 0 ? '+' : ''}${delta}${unit}`));
        row.dataset.improved = String(lower ? delta < 0 : delta > 0);
        stats.append(row);
      }
      const requirements = block('forge-requirements');
      const levelNeed = uiText('forge-level-need', `目标强化 +${target} / +${ENHANCE_MAX}`);
      const chanceNeed = uiText('forge-gold-need', atMax ? '已经强化到 +10。' : `成功率 ${percent(chance)}${target > 1 ? ` · 失败 50% 降 1 级、50% 保持` : ' · +0 失败保持'}`);
      const goldNeed = uiText('forge-gold-need', atMax ? '' : `${this.bag.gold} / ${gold} 金币${this.bag.gold < gold ? ` · 缺 ${gold - this.bag.gold}` : ' · 已备齐'}`);
      goldNeed.dataset.missing = String(!atMax && this.bag.gold < gold);
      const bagButton = button('forge-secondary', '前往背包卸下其他装备', () => this.onBag());
      requirements.append(uiText('forge-section-title', '强化信息'), levelNeed, chanceNeed, goldNeed, bagButton);
      this.detail.replaceChildren(hero, stats, requirements);
    }
    this.cost.textContent = atMax ? '已满级' : `${gold} 金币`;
    const busy = this.phase !== 'idle' || this.blocked;
    this.submit.disabled = busy || atMax || this.bag.gold < gold;
    this.submit.textContent = this.phase === 'confirming' ? '正在确认…'
      : this.phase === 'settling' ? '正在强化…' : this.phase === 'uncertain' ? '等待确认…'
      : this.blocked ? '请稍候…' : atMax ? '已强化到 +10' : '强化装备';
    const message = this.phase === 'confirming' ? '正在等待铁匠确认，请勿重复操作。'
      : this.phase === 'settling' ? '正在结算金币与强化结果，请稍候。'
      : this.phase === 'uncertain' ? '确认时间较长，请等待服务器结果；不会自动重复提交。'
      : this.result?.text ?? (this.blocked ? '请先结束当前交互。'
        : atMax ? '已经强化到 +10，不需要继续消耗金币。'
        : this.bag.gold < gold ? `金币不足，还差 ${gold - this.bag.gold}。`
        : `本次成功率 ${percent(chance)}。失败会按概率降 1 级或保持，不会破碎。`);
    if (this.status.textContent !== message) this.status.textContent = message;
    this.status.dataset.tone = busy ? 'pending' : this.result?.tone ?? (atMax ? 'muted' : 'ready');
    this.element.setAttribute('aria-busy', String(busy));
  }

  private keydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); this.onClose();
    } else if (event.key === 'Tab') {
      const nodes = [...this.element.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')]
        .filter(e => e.getClientRects().length);
      const index = nodes.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? index <= 0 : index === nodes.length - 1) {
        event.preventDefault(); nodes[event.shiftKey ? nodes.length - 1 : 0]?.focus();
      }
    }
    event.stopPropagation();
  }
}
