import { FACTION_NAMES, VILLAGE_NAMES } from './world-extension/worldTheme';
import { type OwnRank, rankEmblem, rankRequirement, setOwnRank } from './militaryBadge';
import { suppliesStrike, type SkillPolicy, canEquip, canEquipClass, meetsRank, setProgress, activeSetBonuses, CLASS_NAMES } from '@mmo/shared';
import type { AttributeState, CharacterClass } from '@mmo/shared';
import { ACTION_DRAG_TYPE } from './actionBindings';
import {
  BAG_SIZE,
  bagRoom,
  combatStats,
  levelDamage,
  enhanceName,
  matchesEquipped,
  prepareEquipFromBag,
  EQUIPMENT_SETS,
  EQUIP_SLOTS,
  ITEMS,
  QUALITY_NAMES,
  RUNE_ERRORS,
  RUNE_IDS,
  parseRuneId,
  runeCount,
  runeEffect,
  runeName,
  runeSockets,
  setInfoFor,
  setCounts,
  setForItem,
  SET_IDS,
  SLOT_NAMES,
  socketProblem,
} from '@mmo/shared';
import type { Affix, AffixMap, Appearance, Bag, CharacterProfile, EnhanceMap, Equipment, EquipSlot, ItemId, DiscardRequest, DiscardReceipt, DiscardErrorReason, EquipErrorReason, RuneErrorReason, RunePouch, RuneTarget } from '@mmo/shared';
import { CharacterPreview } from './characterPreview';
import { DiscardDialog } from './discardDialog';
import { AttributePanel } from './attributePanel';
import type { CharacterAssets } from './entities';
import type { ItemAssets } from './drops';
import { equipmentContextActions, itemContextActions } from './bagActions';
import type { BagAction } from './bagActions';
import { equipmentPreview, equipmentSlotTooltipRequest } from './itemTooltip';
import type { ItemTooltip } from './itemTooltip';
import { factionCrest, itemIcon, itemNote, uiIcon, uiText } from './ui';

const FILTERS = { all: '全部', weapon: '武器', armor: '护甲', loose: '非套装', set: '套装', supply: '补给', loot: '战利品' } as const;
type Filter = keyof typeof FILTERS;
type Choice = { item: ItemId; index: number };
type Portrait = { name: string; appearance: Appearance; assets: CharacterAssets; items: ItemAssets };

function block(className: string): HTMLDivElement {
  const node = document.createElement('div');
  node.className = className;
  return node;
}
function button(className: string, label: string, click: () => void): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = label;
  node.onclick = click;
  return node;
}

export class BagPanel {
  skillPolicy?: SkillPolicy;
  readonly element = block('bag game-panel armory');
  readonly attributes = new AttributePanel();
  private readonly attributeButton = button('armory-action attribute-open', '基础属性', () =>
    this.tab(this.element.dataset.tab === 'attributes' ? 'character' : 'attributes'));
  onMilitary?: () => void;
  onShortcut?: (item: ItemId) => void;
  onUse?: (item: ItemId, index: number) => void;
  onEquip?: (item: ItemId, index: number, requestId: number) => boolean;
  onUnequip?: (slot: EquipSlot, item: ItemId) => void;
  onSell?: (item: ItemId, index: number) => void;
  onSwap?: (from: number, to: number) => void;
  onDiscard?: (request: DiscardRequest) => boolean;
  onSort?: () => void;
  onClose?: () => void;
  /** 镶嵌与拆卸都免费、随时可换；结果随已确认的背包一起到来。 */
  onSocket?: (target: RuneTarget, rune: Affix) => void;
  onUnsocket?: (target: RuneTarget, rune: Affix) => void;
  private readonly preview = new CharacterPreview();
  private readonly name = uiText('armory-name', '');
  private readonly rankLabel = uiText('own-rank', '');
  private readonly home = uiText('armory-home', '');
  private readonly strength = uiText('armory-value', '—');
  private readonly dexterity = uiText('armory-value', '—');
  private readonly intelligence = uiText('armory-value', '—');
  private readonly wallet = uiText('armory-gold', '0');
  private readonly capacity = uiText('armory-capacity', '');
  private readonly grid = block('pack-grid');
  private readonly stats = block('gear-stats');
  private readonly setSummary = block('gear-sets');
  private readonly detail = block('armory-detail');
  private readonly notice = block('bag-notice');
  private readonly discardDialog = new DiscardDialog(request => this.onDiscard?.(request) ?? false, message => {
    this.notice.textContent = message;
    if (this.open) this.render();
  });
  private readonly filters = block('pack-filters');
  private readonly mobileTabs = block('armory-tabs');
  private readonly sortButton: HTMLButtonElement;
  private readonly moveButton: HTMLButtonElement;
  private readonly sockets = new Map<EquipSlot, HTMLButtonElement>();
  private readonly forgeReturn = button('armory-action forge-return', '‹ 返回铁匠', () => this.returnToForge?.());
  private returnToForge: (() => void) | null = null;
  private portrait?: Portrait;
  private level = 1;
  private rank?: number;
  private classId: CharacterClass = 'adventurer';
  private canRestoreMana = false;
  private bag: Bag = { gold: 0, slots: [] };
  private gear: Equipment = {};
  private affixes: AffixMap = {};
  private gem?: import('@mmo/shared').GemId;
  private enhances: EnhanceMap = {};
  private runes: RunePouch = {};
  private runePending = false;
  private filter: Filter = 'all';
  private slot?: EquipSlot;
  private choice?: Choice;
  private alive = true;
  private canHeal = false;
  private canUseOther = false;
  private canHealReason = '当前无法使用';
  private trading = false;
  private moveMode = false;
  private moveFrom?: number;
  private pendingSwap = false;
  private nextEquipId = 1;
  private pendingEquip?: number;
  private draggingFrom?: number;
  private contextMenu?: { element: HTMLElement; source: HTMLElement };

  constructor(private readonly tooltip: ItemTooltip) {
    this.element.id = 'bag-panel';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-labelledby', 'bag-title');
    const header = block('panel-header');
    const title = document.createElement('h2');
    title.className = 'panel-title';
    title.id = 'bag-title';
    title.append(uiIcon('crest'), uiText('panel-title-text', '角色装备'));
    const coins = block('armory-wallet');
    coins.setAttribute('aria-label', '随身金币');
    coins.append(itemIcon('gold'), this.wallet);
    this.tooltip.bind(coins, () => ({ item: 'gold', count: this.bag.gold }));
    const close = button('panel-close', '', () => this.onClose?.());
    close.ariaLabel = '关上背包';
    close.append(uiIcon('close'));
    const military = button('armory-action military-open', '军衔', () => this.onMilitary?.());
    header.append(title, this.attributeButton, military, coins, close);
    for (const [id, text] of [
      ['character', '人物'],
      ['attributes', '属性'],
      ['pack', '背包'],
    ]) {
      const tab = button('armory-tab', text, () => this.tab(id));
      tab.dataset.tab = id;
      this.mobileTabs.append(tab);
    }

    const body = block('armory-body');
    const character = block('armory-character');
    const identity = block('armory-identity');
    const affiliation = block('armory-affiliation');
    affiliation.append(this.home, this.honor);
    const summary = block('armory-summary');
    summary.append(uiText('armory-label', '力量'), this.strength, uiText('armory-label', '敏捷'), this.dexterity,
      uiText('armory-label', '智慧'), this.intelligence);
    identity.append(this.name, this.rankLabel, affiliation, summary);
    const stage = block('paperdoll');
    const compass = block('doll-compass');
    compass.ariaHidden = 'true';
    stage.append(compass, this.preview.surface);
    for (const slot of EQUIP_SLOTS) {
      const socket = button('gear-socket', '', () => this.selectSlot(slot));
      socket.dataset.slot = slot;
      socket.addEventListener('contextmenu', ev => this.openEquipmentMenu(ev, slot, socket));
      this.tooltip.bind(socket, () => {
        const candidate = this.previewCandidate;
        return equipmentSlotTooltipRequest(slot, this.gear, candidate?.item, this.affixes, candidate?.affixes, this.enhances, candidate?.enhance ?? 0, this.gem, candidate?.gem);
      });
      this.sockets.set(slot, socket);
      stage.append(socket);
    }
    character.append(identity, stage, this.stats, this.setSummary);

    const pack = block('armory-pack');
    const packHeader = block('pack-header');
    const title2 = document.createElement('h3');
    title2.textContent = '行囊';
    this.sortButton = button('armory-action sort-bag', '整理', () => {
      this.choice = undefined;
      this.render();
      this.onSort?.();
    });
    this.moveButton = button('armory-action move-bag', '调整位置', () => this.toggleMoveMode());
    const tools = block('pack-tools');
    tools.append(this.moveButton, this.sortButton);
    packHeader.append(title2, this.capacity, tools);
    for (const [id, label] of Object.entries(FILTERS)) {
      const filter = button('pack-filter', label, () => {
        this.filter = id as Filter;
        this.slot = undefined;
        this.choice = undefined;
        this.render();
      });
      filter.dataset.filter = id;
      this.filters.append(filter);
    }
    this.grid.ariaLabel = '背包格子';
    pack.append(packHeader, this.filters, this.grid);
    body.append(character, pack, this.attributes.element);
    this.detail.setAttribute('aria-live', 'polite');
    this.forgeReturn.hidden = true;
    this.notice.setAttribute('role', 'status');
    this.element.append(header, this.forgeReturn, this.mobileTabs, body, this.detail, this.notice);
    this.element.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape' || !this.moveMode || this.busy) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.moveMode = false;
      this.moveFrom = undefined;
      this.render();
    });
    this.tab('character');
  }

  get open(): boolean {
    return !this.element.hidden;
  }

  private get busy(): boolean {
    return this.pendingEquip !== undefined || this.pendingSwap || this.discardDialog.pending;
  }

  private requestEquip(item: ItemId, index: number): void {
    if (this.busy || !this.alive || this.bag.slots[index]?.item !== item) return;
    if (!canEquip(this.classId, this.level, item, this.rank)) {
      this.notice.textContent = !canEquipClass(this.classId, item) ? '当前职业不可穿戴' :
        !meetsRank(item, this.rank) ? rankRequirement(item, this.rank) : '等级不足';
      return;
    }
    const requestId = this.nextEquipId++;
    this.pendingEquip = requestId;
    this.notice.textContent = '';
    this.closeContextMenu();
    if (!this.onEquip?.(item, index, requestId)) {
      this.pendingEquip = undefined;
      this.notice.textContent = '连接已断开，未发送穿戴请求。';
    }
    if (this.open) this.render();
  }

  /** 成功时紧随其后的 setInventory 会重绘。拾取、旧回执和关闭面板均不能结束等待。 */
  finishEquip(requestId: number, reason?: EquipErrorReason): void {
    if (requestId !== this.pendingEquip) return;
    this.pendingEquip = undefined;
    if (!reason) return;
    this.notice.textContent = reason === 'busy' ? '背包正在保存，请稍后再试。'
      : reason === 'dead' ? '倒地时无法穿戴装备。' : '无法穿戴，请检查装备和背包。';
    if (this.open) this.render();
  }

  discardError(requestId: string, reason: DiscardErrorReason): void { this.discardDialog.error(requestId, reason); }

  /** 镶嵌或拆卸被服务器拒绝；按钮恢复可用，并说明原因。 */
  runeError(reason: RuneErrorReason): void {
    this.runePending = false;
    this.notice.textContent = RUNE_ERRORS[reason];
    if (this.open) this.render();
  }

  resetBagRequests(): void {
    this.attributes.disconnect();
    this.tooltip.setAllocation(undefined);
    this.strength.textContent = this.dexterity.textContent = this.intelligence.textContent = '—';
    this.pendingEquip = undefined;
    this.pendingSwap = false;
    this.runePending = false;
    this.discardDialog.reset();
    this.notice.textContent = '';
  }

  private readonly honor = uiText('armory-honor', '');
  setHonor(text: string): void { this.honor.textContent = text; this.honor.hidden = !text; }
  setAttributes(state: AttributeState): void {
    this.attributes.update(state);
    this.classId = state.classId;
    this.tooltip.setAllocation(state.allocation);
    // 人物页只显示服务器已确认的总值，不带加点草稿或试穿中的装备、宝石。
    this.strength.textContent = String(state.total.strength);
    this.dexterity.textContent = String(state.total.dexterity);
    this.intelligence.textContent = String(state.total.intelligence);
    if (this.open && this.previewCandidate) {
      this.renderDetail(equipmentPreview(this.gear, this.affixes, this.enhances, this.previewCandidate, this.gem));
    }
  }

  setCharacter(name: string, { faction, appearance, classId = 'adventurer' }: CharacterProfile, assets: CharacterAssets, items: ItemAssets): void {
    this.classId = classId;
    this.portrait = { name, appearance, assets, items };
    this.name.textContent = name;
    this.home.replaceChildren(factionCrest(faction), `${CLASS_NAMES[classId]} · ${FACTION_NAMES[faction]} · ${VILLAGE_NAMES[faction]}`);
    if (this.open) this.showPreview();
  }
  show(): void {
    this.element.hidden = false;
    this.tab('character');
    this.showPreview();
    this.render();
  }
  revealCharacter(): void {
    // 面板层显示后才能复位滚动。小屏上次可能停在套装区，行囊格仍保留原位置。
    this.element.scrollTop = 0;
    for (const pane of this.element.querySelectorAll<HTMLElement>('.armory-body, .armory-character')) pane.scrollTop = 0;
    this.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  showAttributes(): void { this.tab('attributes'); }
  showForgeEquipment(item: ItemId): void {
    this.show();
    this.slot = ITEMS[item].slot;
    this.choice = undefined;
    this.tab('character');
    this.render();
    this.forgeReturn.focus({ preventScroll: true });
  }
  setForgeReturn(callback: (() => void) | null): void {
    this.returnToForge = callback;
    this.forgeReturn.hidden = !callback;
  }
  hide(): void {
    this.attributes.clearDraft();
    this.tooltip.hide();
    this.discardDialog.close();
    this.closeContextMenu();
    this.element.hidden = true;
    this.choice = this.slot = undefined;
    this.filter = 'all';
    this.moveMode = false;
    this.moveFrom = undefined;
    this.preview.hide();
  }
  private showPreview(): void {
    if (this.portrait) {
      const { name, appearance, assets, items } = this.portrait;
      this.preview.show(name, appearance, assets, items, this.classId);
    }
  }
  setRank(rank: OwnRank): void {
    setOwnRank(this.rankLabel, rank);
    const current = rank ?? undefined;
    if (this.rank === current) return;
    this.rank = current;
    if (this.open) { this.closeContextMenu(); this.render(); }
  }

  setLevel(level: number): void {
    this.level = level;
    if (!this.open) return;
    this.closeContextMenu();
    this.render();
  }

  setInventory(bag: Bag, gear: Equipment, discarded?: DiscardReceipt, affixes: AffixMap = {}, runes: RunePouch = {}, enhances: EnhanceMap = {}, gem?: import('@mmo/shared').GemId): void {
    this.closeContextMenu();
    // 同款互换时原格仍是相同编号，不能继续试穿刚换下的那件。
    const selected = this.previewCandidate;
    if (selected && !matchesEquipped(this.gear, this.affixes, this.enhances, selected, { gem: this.gem }) &&
      matchesEquipped(gear, affixes, enhances, selected, { gem })) this.choice = undefined;
    this.bag = bag;
    this.gear = gear;
    this.affixes = affixes; this.gem = gem;
    this.runes = runes;
    this.enhances = enhances;
    this.tooltip.setEquipment(gear, affixes, enhances, gem);
    // 已确认的背包到了，镶嵌或拆卸的等待结束。
    this.runePending = false;
    this.discardDialog.inventory(bag, discarded);
    this.pendingSwap = false;
    this.moveFrom = undefined;
    if (this.choice && this.bag.slots[this.choice.index]?.item !== this.choice.item) this.choice = undefined;
    if (this.open) this.render();
  }
  setUsability(alive: boolean, canHeal: boolean, reason = '当前无法使用', canUseOther = canHeal, canRestoreMana = false): void {
    if (alive === this.alive && canHeal === this.canHeal && reason === this.canHealReason &&
      canUseOther === this.canUseOther && canRestoreMana === this.canRestoreMana) return;
    this.alive = alive;
    this.attributes.setAlive(alive);
    this.canHeal = canHeal;
    this.canUseOther = canUseOther;
    this.canRestoreMana = canRestoreMana;
    this.canHealReason = reason;
    // 右键菜单捕获了打开时的可用状态，状态变化后也必须清掉旧操作。
    this.closeContextMenu();
    if (!alive) {
      this.discardDialog.close();
      this.moveMode = false;
      this.moveFrom = undefined;
    }
    if (this.open) this.render();
  }
  setTrading(trading: boolean): void {
    if (trading === this.trading) return;
    this.trading = trading;
    this.closeContextMenu();
  }

  private tab(id: string): void {
    if (this.element.dataset.tab === 'attributes' && id !== 'attributes') this.attributes.clearDraft();
    if (id === 'attributes') {
      this.closeContextMenu();
      this.tooltip.hide();
      this.discardDialog.close();
    }
    this.element.dataset.tab = id;
    this.attributes.element.hidden = id !== 'attributes';
    this.attributeButton.textContent = id === 'attributes' ? '返回行囊' : '基础属性';
    this.attributeButton.ariaPressed = String(id === 'attributes');
    for (const el of this.mobileTabs.querySelectorAll('button')) el.ariaPressed = String(el.dataset.tab === id);
  }
  private selectSlot(slot: EquipSlot): void {
    this.moveMode = false;
    this.moveFrom = undefined;
    this.slot = this.slot === slot ? undefined : slot;
    this.filter = 'all';
    this.choice = undefined;
    this.tab('pack');
    this.render();
  }
  private selectItem(item: ItemId, index: number): void {
    if (this.moveMode) {
      this.selectMoveTarget(index, true);
      return;
    }
    this.choice = { item, index };
    if (ITEMS[item].slot) this.tab('character');
    this.render();
  }

  // 强化或换符文后格子编号不变，每次从最新确认的背包中取数。
  private get previewCandidate() {
    if (!this.choice || !canEquipClass(this.classId, this.choice.item)) return undefined;
    return this.bag.slots[this.choice.index] ?? undefined;
  }

  private render(): void {
    const view = equipmentPreview(this.gear, this.affixes, this.enhances, this.previewCandidate, this.gem);
    const preview = view.equipment;
    this.preview.setEquipment(preview);
    this.wallet.textContent = this.bag.gold.toLocaleString('zh-CN');
    this.capacity.textContent = `${this.bag.slots.filter(Boolean).length} / ${BAG_SIZE} 格`;
    this.element.classList.toggle('reorder-mode', this.moveMode);
    this.element.classList.toggle('swap-pending', this.busy);
    this.moveButton.textContent = this.moveMode ? '完成调整' : '调整位置';
    this.moveButton.ariaPressed = String(this.moveMode);
    this.moveButton.disabled = !this.alive || this.busy;
    this.sortButton.disabled = !this.alive || this.moveMode || this.busy;
    for (const [slot, socket] of this.sockets) {
      const id = preview[slot];
      socket.disabled = this.pendingEquip !== undefined;
      socket.dataset.quality = id ? ITEMS[id].quality : 'empty';
      socket.ariaPressed = String(slot === this.slot || slot === view.slot);
      socket.classList.toggle('trying', slot === view.slot);
      socket.ariaLabel = `${SLOT_NAMES[slot]}，${slot === view.slot ? '试穿 · ' : ''}${id ? ITEMS[id].name : '未装备'}`;
      socket.title = id ? '' : socket.ariaLabel;
      socket.replaceChildren(id ? itemIcon(id) : uiIcon(slot), uiText('socket-label', SLOT_NAMES[slot]));
      const level = view.enhances[slot] ?? 0;
      if (id && level) socket.append(uiText('enhance-badge', `+${level}`));
    }
    for (const el of this.filters.querySelectorAll('button')) {
      el.ariaPressed = String(!this.slot && el.dataset.filter === this.filter);
      el.disabled = this.moveMode || this.busy;
    }
    this.renderGrid();
    this.renderStats(view);
    this.renderDetail(view);
  }

  private matches(id: ItemId): boolean {
    const def = ITEMS[id];
    if (this.slot) return def.slot === this.slot;
    return (
      this.filter === 'all' ||
      (this.filter === 'weapon' && !!def.weapon) ||
      (this.filter === 'armor' && !!def.slot && !def.weapon) ||
      (this.filter === 'loose' && !!def.material && !def.set) ||
      (this.filter === 'set' && !!def.set) ||
      (this.filter === 'supply' && def.usable) ||
      (this.filter === 'loot' && !def.slot && !def.usable && id !== 'gold')
    );
  }

  private toggleMoveMode(): void {
    if (!this.alive || this.busy) return;
    this.closeContextMenu();
    this.moveMode = !this.moveMode;
    this.moveFrom = undefined;
    this.choice = undefined;
    this.slot = undefined;
    this.filter = 'all';
    if (this.moveMode) this.tab('pack');
    this.render();
  }

  private beginMove(index: number): void {
    if (!this.alive || this.busy || !this.bag.slots[index]) return;
    this.moveMode = true;
    this.moveFrom = index;
    this.choice = undefined;
    this.slot = undefined;
    this.filter = 'all';
    this.tab('pack');
    this.render();
  }

  private selectMoveTarget(index: number, occupied: boolean): void {
    if (!this.moveMode || this.busy) return;
    if (this.moveFrom === undefined) {
      if (occupied) {
        this.moveFrom = index;
        this.render();
      }
      return;
    }
    if (this.moveFrom === index) {
      this.moveFrom = undefined;
      this.render();
      return;
    }
    this.requestSwap(this.moveFrom, index);
  }

  private requestSwap(from: number, to: number): void {
    if (this.busy || from === to || !this.bag.slots[from] || !this.onSwap) return;
    this.closeContextMenu();
    this.pendingSwap = true;
    this.moveFrom = undefined;
    this.draggingFrom = undefined;
    this.render();
    this.onSwap(from, to);
  }

  private clearDragMarks(): void {
    for (const cell of this.grid.querySelectorAll('.drag-source,.drag-target'))
      cell.classList.remove('drag-source', 'drag-target');
  }

  private addDropTarget(cell: HTMLElement, index: number): void {
    cell.addEventListener('dragover', ev => {
      if (this.draggingFrom === undefined || this.draggingFrom === index || this.busy) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      cell.classList.add('drag-target');
    });
    cell.addEventListener('dragleave', () => cell.classList.remove('drag-target'));
    cell.addEventListener('drop', ev => {
      ev.preventDefault();
      const from = this.draggingFrom;
      this.clearDragMarks();
      if (from !== undefined) this.requestSwap(from, index);
    });
  }

  private addDragSource(cell: HTMLButtonElement, index: number, enabled: boolean): void {
    cell.draggable = enabled;
    if (!enabled) return;
    cell.addEventListener('dragstart', ev => {
      if (this.busy || !this.bag.slots[index]) {
        ev.preventDefault();
        return;
      }
      this.closeContextMenu();
      this.draggingFrom = index;
      cell.classList.add('drag-source');
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = 'copyMove';
        const item = this.bag.slots[index]!.item;
        if (ITEMS[item].usable) ev.dataTransfer.setData(ACTION_DRAG_TYPE, JSON.stringify({ kind: 'item', id: item }));
        ev.dataTransfer.setData('text/plain', String(index));
      }
    });
    cell.addEventListener('dragend', () => {
      this.draggingFrom = undefined;
      this.clearDragMarks();
    });
  }

  private renderGrid(): void {
    this.tooltip.hide();
    const filtered = !!this.slot || this.filter !== 'all';
    const cells: HTMLElement[] = [];
    for (let index = 0; index < BAG_SIZE; index++) {
      const stack = this.bag.slots[index];
      if (filtered && (!stack || !this.matches(stack.item))) continue;
      if (!stack) {
        const empty = button('pack-cell empty', '', () => this.selectMoveTarget(index, false));
        empty.dataset.index = String(index);
        empty.ariaLabel = `第 ${index + 1} 格，空`;
        empty.tabIndex = this.moveMode ? 0 : -1;
        this.addDropTarget(empty, index);
        cells.push(empty);
        continue;
      }
      const { item, count, enhance = 0 } = stack;
      const def = ITEMS[item];
      const cell = button('pack-cell', '', () => this.selectItem(item, index));
      cell.disabled = this.pendingEquip !== undefined;
      cell.dataset.index = String(index);
      cell.dataset.quality = def.quality;
      const setId = setForItem(item);
      if (setId) {
        cell.dataset.set = setId;
        if (setId !== 'scavenger') cell.dataset.setTier = String(EQUIPMENT_SETS[setId].tier);
      }
      cell.ariaPressed = String(index === this.choice?.index);
      const setLabel = setId ? `，${EQUIPMENT_SETS[setId].name} ${setProgress(this.gear, setId).progress}` : '';
      cell.ariaLabel = `${enhanceName(def.name, enhance)}，${QUALITY_NAMES[def.quality]}${setLabel}，${count} 件`;
      cell.classList.toggle('move-source', index === this.moveFrom);
      cell.addEventListener('contextmenu', ev => this.openItemMenu(ev, item, index, cell));
      this.tooltip.bind(cell, () => ({ item, count, gem: stack.gem, ...(stack.affixes?.length ? { affixes: stack.affixes } : {}), ...(enhance ? { enhance } : {}) }));
      this.addDragSource(cell, index, !filtered && this.alive && !this.busy);
      if (!filtered) this.addDropTarget(cell, index);
      cell.append(itemIcon(item));
      if (def.requiredLevel && this.level < def.requiredLevel) {
        cell.append(uiText('level-lock', `${def.requiredLevel}级`));
        cell.ariaLabel += `，需要 ${def.requiredLevel} 级`;
      }
      if (enhance) cell.append(uiText('enhance-badge', `+${enhance}`));
      if (setId) {
        const badge = rankEmblem(EQUIPMENT_SETS[setId].requiredRank);
        badge.classList.add('pack-rank');
        cell.append(badge, uiText('set-badge', setId === 'scavenger' ? '拾荒' : '套装'));
        cell.dataset.rankLocked = String(!meetsRank(item, this.rank));
        cell.ariaLabel += '，' + rankRequirement(item, this.rank);
      }
      if (def.stackSize > 1) cell.append(uiText('stack-count', String(count)));
      cells.push(cell);
    }
    if (!cells.length)
      cells.push(uiText('pack-empty', this.slot ? '行囊中没有可穿戴在此处的装备' : '行囊中没有这类物品'));
    const focus = (document.activeElement as HTMLElement)?.dataset.index;
    this.grid.replaceChildren(...cells);
    if (focus !== undefined)
      this.grid.querySelector<HTMLElement>(`[data-index="${focus}"]`)?.focus({ preventScroll: true });
  }

  private openItemMenu(ev: MouseEvent, item: ItemId, index: number, source: HTMLElement): void {
    if (this.busy) { ev.preventDefault(); return; }
    const actions = itemContextActions({
      classId: this.classId, level: this.level, rank: this.rank,
      bag: this.bag,
      gear: this.gear,
      item, index, enhances: this.enhances, gem: this.gem,
      alive: this.alive,
      canUse: ITEMS[item].manaRestore ? this.canRestoreMana && this.canUseOther : ITEMS[item].heal || ITEMS[item].useEffect === 'rations' ? this.canHeal : this.canUseOther,
      canUseReason: ITEMS[item].manaRestore ? this.canRestoreMana ? '补给仍在冷却' : '仅法师在法力未满时使用' : ITEMS[item].heal || ITEMS[item].useEffect === 'rations' ? this.canHealReason : '补给仍在冷却',
      trading: this.trading,
      moveMode: this.moveMode,
      affixes: this.affixes,
    });
    this.openContextMenu(ev, source, actions, id => {
      switch (id) {
        case 'detail': this.selectItem(item, index); break;
        case 'equip': this.requestEquip(item, index); break;
        case 'use': this.onUse?.(item, index); break;
        case 'shortcut': this.onShortcut?.(item); break;
        case 'sell': this.onSell?.(item, index); break;
        case 'move': this.beginMove(index); break;
        case 'discard': this.openDiscard(index); break;
      }
    });
  }

  private openEquipmentMenu(ev: MouseEvent, slot: EquipSlot, source: HTMLElement): void {
    if (this.busy) { ev.preventDefault(); return; }
    const item = this.gear[slot];
    if (!item) {
      ev.preventDefault();
      return;
    }
    const actions = equipmentContextActions({ bag: this.bag, gear: this.gear, slot, alive: this.alive });
    this.openContextMenu(ev, source, actions, id => {
      if (id === 'unequip') this.onUnequip?.(slot, item);
      else if (id === 'detail') {
        this.choice = undefined;
        this.slot = slot;
        this.filter = 'all';
        this.tab('character');
        this.render();
      }
    });
  }

  private openContextMenu(
    ev: MouseEvent,
    source: HTMLElement,
    actions: readonly BagAction[],
    run: (id: BagAction['id']) => void,
  ): void {
    ev.preventDefault();
    ev.stopPropagation();
    this.tooltip.hide();
    this.closeContextMenu();
    if (!actions.length) return;
    const menu = block('bag-context-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '物品操作');
    for (const entry of actions) {
      const item = button('bag-context-action', '', () => {
        if (!entry.enabled) return;
        this.closeContextMenu();
        run(entry.id);
      });
      item.disabled = !entry.enabled;
      item.setAttribute('role', 'menuitem');
      item.append(uiText('bag-context-label', entry.label));
      if (entry.reason) item.append(uiText('bag-context-reason', entry.reason));
      menu.append(item);
    }
    menu.addEventListener('keydown', event => {
      const enabled = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      if (!enabled.length) return;
      const current = Math.max(0, enabled.indexOf(document.activeElement as HTMLButtonElement));
      let next: number | undefined;
      if (event.key === 'ArrowDown') next = (current + 1) % enabled.length;
      else if (event.key === 'ArrowUp') next = (current + enabled.length - 1) % enabled.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = enabled.length - 1;
      else if (event.key === 'Escape') {
        event.preventDefault();
        this.closeContextMenu(true);
        return;
      }
      if (next !== undefined) {
        event.preventDefault();
        enabled[next]?.focus({ preventScroll: true });
      }
    });
    menu.style.visibility = 'hidden';
    document.body.append(menu);
    const sourceBounds = source.getBoundingClientRect();
    const requestedX = ev.clientX || ev.clientY ? ev.clientX : sourceBounds.right;
    const requestedY = ev.clientX || ev.clientY ? ev.clientY : sourceBounds.top;
    const bounds = menu.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - bounds.width - 8);
    const maxTop = Math.max(8, window.innerHeight - bounds.height - 8);
    menu.style.left = `${Math.max(8, Math.min(requestedX, maxLeft))}px`;
    menu.style.top = `${Math.max(8, Math.min(requestedY, maxTop))}px`;
    menu.style.visibility = '';
    this.contextMenu = { element: menu, source };
    document.addEventListener('pointerdown', this.dismissContextPointer, true);
    document.addEventListener('keydown', this.dismissContextKey, true);
    window.addEventListener('resize', this.dismissContextMenu);
    window.addEventListener('scroll', this.dismissContextMenu, true);
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  private readonly dismissContextPointer = (ev: PointerEvent): void => {
    const menu = this.contextMenu?.element;
    if (menu && !menu.contains(ev.target as Node)) this.closeContextMenu();
  };
  private readonly dismissContextKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && this.contextMenu) {
      ev.preventDefault();
      ev.stopPropagation();
      this.closeContextMenu(true);
    }
  };
  private readonly dismissContextMenu = (): void => this.closeContextMenu();

  private closeContextMenu(refocus = false): void {
    const current = this.contextMenu;
    if (!current) return;
    this.contextMenu = undefined;
    current.element.remove();
    document.removeEventListener('pointerdown', this.dismissContextPointer, true);
    document.removeEventListener('keydown', this.dismissContextKey, true);
    window.removeEventListener('resize', this.dismissContextMenu);
    window.removeEventListener('scroll', this.dismissContextMenu, true);
    if (refocus && current.source.isConnected) current.source.focus({ preventScroll: true });
  }

  private renderStats(view: ReturnType<typeof equipmentPreview>): void {
    const preview = view.equipment;
    const before = combatStats(this.gear, this.affixes, this.enhances, this.classId, this.level),
      after = combatStats(preview, view.affixes, view.enhances, this.classId, this.level);
    const cells = [
      ['攻击', levelDamage(after.damage, this.level), levelDamage(before.damage, this.level), '', 1],
      ['间隔', after.interval / 1000, before.interval / 1000, '秒', -1],
      ['减伤', (100 * after.armor) / (100 + after.armor), (100 * before.armor) / (100 + before.armor), '%', 1],
      ['休息加成', after.campHealBonus, before.campHealBonus, '/秒', 1],
    ] as const;
    this.stats.replaceChildren(
      ...cells.map(([label, value, old, unit, direction]) => {
        const cell = block('gear-stat');
        const digits = unit === '秒' || unit === '/秒' ? 2 : 1;
        cell.append(uiText('stat-caption', label), uiText('stat-number', `${+value.toFixed(digits)}${unit}`));
        const delta = +(value - old).toFixed(digits);
        if (delta)
          cell.append(
            uiText(delta * direction > 0 ? 'stat-up' : 'stat-down', `${delta > 0 ? '+' : ''}${delta}${unit}`),
          );
        return cell;
      }),
    );
    const counts = setCounts(preview), bonuses = activeSetBonuses(preview);
    const active = SET_IDS.filter((id) => counts[id] > 0);
    this.setSummary.replaceChildren(...(active.length
      ? active.map((id) => {
          const row = block('gear-set-row');
          row.dataset.set = id;
          const { progress } = setProgress(preview, id);
          const effects = bonuses.filter(b => b.set === id).map(b => b.pieces);
          row.dataset.active = String(effects.length > 0);
          row.append(uiText('gear-set-name', `${EQUIPMENT_SETS[id].name} ${progress}`));
          if (effects.length) row.append(uiText('gear-set-tier', (view.slot ? '试穿预览 ' : '已生效 ') + effects.join('/') + ' 件'));
          return row;
        })
      : [uiText('gear-set-empty', '未激活套装')]));
  }

  private renderDetail(view: ReturnType<typeof equipmentPreview>): void {
    // 等待回执时保留详情区高度，避免确认按钮下的背包格或快捷栏接到第二次点击。
    this.detail.style.minHeight = this.pendingEquip !== undefined ? `${this.detail.offsetHeight}px` : '';
    if (this.moveMode || this.busy) {
      const title = block('item-detail-name');
      const source = this.moveFrom === undefined ? null : this.bag.slots[this.moveFrom];
      const waiting = this.pendingEquip !== undefined ? '正在确认穿戴…'
        : this.discardDialog.pending ? '正在确认丢弃…' : this.pendingSwap ? '正在确认位置…' : undefined;
      title.append(
        uiText('detail-title', waiting ?? (source ? `移动 · ${ITEMS[source.item].name}` : '调整物品位置')),
        uiText('detail-note', this.busy
          ? '服务器确认后会更新背包，请勿重复操作。'
          : source ? '再选择一个格子进行交换；选择原格可取消。' : '先选择一个有物品的格子，再选择目标格。'),
      );
      this.detail.replaceChildren(title);
      return;
    }
    const choice = this.choice,
      slot = this.slot;
    const id = choice?.item ?? (slot && this.gear[slot]);
    const title = block(id || slot ? 'item-detail-name' : 'item-detail-name armory-placeholder');
    const actions = block('armory-actions');
    if (!id) {
      title.append(
        uiText('detail-title', slot ? SLOT_NAMES[slot] + ' · 未装备' : '选择一件物品'),
        uiText(
          'detail-note',
          slot ? '可在行囊中查看此部位的装备' : '点选物品可查看属性，右键可打开快捷操作；拖动或点「调整位置」可换位。',
        ),
      );
      this.detail.replaceChildren(title);
      return;
    }
    const def = ITEMS[id];
    const locked = def.requiredLevel && this.level < def.requiredLevel;
    const enhance = (choice ? this.bag.slots[choice.index]?.enhance : slot && this.enhances[slot]) ?? 0;
    const trying = !!view.slot;
    title.dataset.quality = def.quality;
    title.append(
        uiText('detail-title', (trying ? '试穿 · ' : '') + enhanceName(def.name, enhance)),
      uiText(
        'detail-note',
        [QUALITY_NAMES[def.quality], def.slot ? SLOT_NAMES[def.slot] : def.usable ? '补给' : '战利品',
          itemNote(id, enhance, this.level, this.classId),
          ...(this.skillPolicy && suppliesStrike(id) ? ['装备后可用蓄力重击'] : [])].join(' · '),
      ),
    );
    if (def.weapon) {
      const gem = choice ? this.bag.slots[choice.index]?.gem : this.gem;
      title.append(uiText('detail-note', gem ? '宝石 · ' + ITEMS[gem].name + ' · ' + ITEMS[gem].description : '宝石孔 · 空 · 可在铁匠处镶嵌'));
    }
    if (trying) {
      const changes = this.tooltip.attributeChanges(view);
      if (changes.length) {
        const line = uiText('detail-note', '装备后变化');
        for (const { label, before, after, tone } of changes)
          line.append(uiText(tone === 'good' ? 'stat-up' : 'stat-down', ` · ${label} ${before} → ${after}`));
        title.append(line);
      }
    }
    if (def.requiredLevel && choice) title.firstElementChild?.append(
      uiText(locked ? 'level-warning' : 'detail-note', ` · ${def.requiredLevel} 级`));
    if (locked && !choice) title.append(uiText('level-warning', `卸下后需 ${def.requiredLevel} 级才能重新穿戴`));
    if (def.set) {
      const need = uiText(meetsRank(id, this.rank) ? 'detail-note' : 'level-warning', rankRequirement(id, this.rank));
      need.prepend(rankEmblem(EQUIPMENT_SETS[def.set].requiredRank));
      title.append(need);
      const setInfo = setInfoFor(id, view.equipment);
      if (setInfo) {
        const active = setInfo.bonuses.filter(bonus => bonus.active)
          .map(bonus => `${bonus.pieces} 件 ${bonus.name}`).join('、');
        title.append(uiText('detail-set',
          `${setInfo.name}套装 ${setInfo.progress}${active ? ` · ${trying ? '试穿预览' : '已生效'} ${active}` : ''}`));
      }
    }
    if (choice && (def.slot || def.usable)) {
      const action = button(
        'armory-action primary',
        def.slot ? (trying ? '确认装备' : '已装备同款') : '使用',
        () => {
          if (def.slot) this.requestEquip(id, choice.index);
          else this.onUse?.(id, choice.index);
        },
      );
      const canEquip = !!prepareEquipFromBag(this.bag, this.gear, this.affixes, id, choice.index, this.enhances, { gem: this.gem });
      action.disabled = !this.alive || (def.slot ? !trying || !canEquip : def.heal || def.useEffect === 'rations' ? !this.canHeal : !this.canUseOther);
      if (def.slot && !canEquipClass(this.classId, id)) { action.disabled = true; action.textContent = '当前职业不可穿戴'; }
      else if (def.slot && !meetsRank(id, this.rank)) { action.disabled = true; action.textContent = '军衔不足'; }
      else if (locked) { action.disabled = true; action.textContent = '等级不足'; }
      else if (def.slot && trying && !canEquip) action.textContent = '背包空间不足';
      if (def.manaRestore && !this.canRestoreMana) { action.disabled = true; action.textContent = this.classId === 'mage' ? '法力已满' : '仅法师使用'; }
      actions.append(
        action,
        button('armory-action', '取消', () => {
          this.choice = undefined;
          this.render();
        }),
      );
    } else if (choice) {
      actions.append(button('armory-action', '收起详情', () => {
        this.choice = undefined;
        this.render();
      }));
    } else if (slot) {
      const room = bagRoom(this.bag, id);
      const remove = button('armory-action', room ? '卸下' : '背包已满', () => this.onUnequip?.(slot, id));
      remove.disabled = !this.alive || !room;
      actions.append(remove);
    }
    if (choice && def.usable) actions.append(button('armory-action', '放入快捷栏', () => this.onShortcut?.(id)));
    if (choice && def.discardable !== false) {
      const discard = button('armory-action discard-item-action', '丢弃…', () => this.openDiscard(choice.index));
      discard.disabled = !this.alive || this.busy;
      actions.append(discard);
    }
    this.detail.replaceChildren(itemIcon(id), title, actions);
    // 装备才显示符文槽：背包里选中的那一件，或者已穿戴的部位。
    const target: RuneTarget | null = def.slot
      ? choice ? { item: id, index: choice.index } : slot ? { item: id, slot } : null
      : null;
    if (target) this.detail.append(this.renderRunes(id, target));
  }

  private renderRunes(id: ItemId, target: RuneTarget): HTMLElement {
    const section = block('rune-sockets');
    const current = 'index' in target
      ? this.bag.slots[target.index]?.affixes ?? []
      : this.affixes[target.slot] ?? [];
    section.append(uiText('rune-sockets-title', `符文槽 ${current.length} / ${runeSockets(id)}`));
    for (const affix of current) {
      const take = button('armory-action', '拆下', () => this.requestRune('unsocket', target, affix));
      take.disabled = !this.alive || this.runePending || this.busy;
      const row = block('rune-row');
      row.append(uiText('rune-name', `${runeName(affix)} · ${runeEffect(affix)}`), take);
      section.append(row);
    }
    const owned = RUNE_IDS.map((rune) => parseRuneId(rune)!).filter((affix) => runeCount(this.runes, affix) > 0);
    if (!owned.length) {
      section.append(uiText('detail-note', current.length ? '符文袋是空的。' : '符文袋是空的：去铁匠那里刻符文。'));
      return section;
    }
    for (const affix of owned) {
      const problem = socketProblem(id, current, affix, this.runes);
      const put = button('armory-action', problem ? RUNE_ERRORS[problem] : '镶嵌', () => this.requestRune('socket', target, affix));
      put.disabled = !this.alive || this.runePending || this.busy || !!problem;
      const row = block('rune-row');
      row.append(uiText('rune-name', `${runeName(affix)} · ${runeEffect(affix)} ×${runeCount(this.runes, affix)}`), put);
      section.append(row);
    }
    return section;
  }

  private requestRune(kind: 'socket' | 'unsocket', target: RuneTarget, rune: Affix): void {
    if (!this.alive || this.runePending || this.busy) return;
    this.closeContextMenu();
    this.runePending = true;
    this.render();
    if (kind === 'socket') this.onSocket?.(target, rune);
    else this.onUnsocket?.(target, rune);
  }

  private openDiscard(index: number): void {
    if (!this.alive || this.busy || this.moveMode) return;
    this.tooltip.hide();
    this.closeContextMenu();
    this.discardDialog.show(index);
  }
}
