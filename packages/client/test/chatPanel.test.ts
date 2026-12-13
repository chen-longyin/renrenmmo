import { afterEach, expect, it, vi } from 'vitest';
import { ChatPanel } from '../src/chatPanel';
import type { ChatEntry, ChatSend, SystemNotice } from '@mmo/shared';

vi.mock('../src/ui', () => ({ uiIcon: () => null }));
// 控件的浏览、确认与取消由 SelectState 和浏览器交互验收覆盖；这里检查聊天草稿的接入。
vi.mock('../src/gameSelect', () => ({ GameSelect: class {
  readonly element: HTMLButtonElement;
  constructor(_label: string, className: string) {
    this.element = document.querySelector('#chat-panel')!.querySelector('.' + className)!;
  }
  get value(): string { return this.element.value; }
  set value(value: string) { this.element.value = value; }
  set hidden(value: boolean) { this.element.hidden = value; }
  set title(value: string) { this.element.title = value; }
  set onChange(callback: (value: string, mode: 'keyboard') => void) {
    this.element.onchange = () => callback(this.value, 'keyboard');
  }
  setOptions(): void {}
  close(): void {}
} }));
vi.mock('../src/chatLog', () => ({ ChatLog: class {
  following = true;
  constructor(private readonly root: HTMLElement) {}
  reset(): void { this.root.replaceChildren(); }
  preservePosition(update: () => void): void { update(); }
  render(messages: readonly ChatEntry[], row: (m: ChatEntry) => HTMLElement): void {
    this.root.replaceChildren(...messages.map(row));
  }
  recentHeight(count: number): number { return Math.min(count, this.root.children.length) * 8; }
  goToLatest(): void {}
  isVisible(): boolean { return false; }
} }));
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const controls = new Map<string, Control>();
  let focused: Control | null = null;
  let frame: FrameRequestCallback | undefined;
  class Control extends EventTarget {
    value = '';
    textContent = '';
    hidden = false;
    children: (Control | string)[] = [];
    readonly dataset: Record<string, string> = {};
    readonly classes = new Set<string>();
    readonly classList = {
      contains: (name: string) => this.classes.has(name),
      toggle: (name: string, enabled: boolean) => enabled ? this.classes.add(name) : this.classes.delete(name),
    };
    readonly style = { setProperty: vi.fn(), removeProperty: vi.fn() };
    oninput?: () => void;
    onclick?: (ev: MouseEvent) => void;
    onfocus?: () => void;
    onblur?: () => void;
    onchange?: () => void;
    constructor(readonly tag = 'div', readonly parentElement: Control | null = null) { super(); }
    querySelector(selector: string): Control {
      if (!controls.has(selector)) controls.set(selector, new Control('div', this));
      return controls.get(selector)!;
    }
    closest(selector: string): Control | null {
      if (this.tag === selector || (this.tag === 'button' && selector === 'button[data-reply]' && this.dataset.reply)) return this;
      return this.parentElement?.closest(selector) ?? null;
    }
    contains(el: Control | null): boolean { return el === this || !!el?.parentElement && this.contains(el.parentElement); }
    focus(): void {
      if (focused === this) return;
      focused?.blur();
      focused = this;
      this.onfocus?.();
    }
    blur(): void { if (focused === this) { focused = null; this.onblur?.(); } }
    prepend(): void {}
    append(...children: (Control | string)[]): void { this.children.push(...children); }
    replaceChildren(...children: (Control | string)[]): void { this.children = children; }
    replaceWith(): void {}
    setAttribute(): void {}
  }
  class Button extends Control {}
  const parent = new Control(), root = new Control('div', parent);
  const doc = Object.assign(new EventTarget(), {
    querySelector: () => root,
    createElement: (tag: string) => tag === 'button' ? new Button(tag) : new Control(tag),
  });
  Object.defineProperty(doc, 'activeElement', { get: () => focused });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    innerWidth: 390, innerHeight: 844,
    visualViewport: Object.assign(new EventTarget(), { height: 844, offsetTop: 0 }),
  }));
  vi.stubGlobal('Element', Control);
  vi.stubGlobal('HTMLElement', Control);
  vi.stubGlobal('HTMLButtonElement', Button);
  vi.stubGlobal('ResizeObserver', class { observe(): void {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  for (const button of ['.chat-close', '.chat-retry', '.chat-dismiss', '.chat-send']) {
    controls.set(button, new Control('button', root));
  }
  const chat = new ChatPanel();
  const sent: ChatSend[] = [];
  chat.start('松风', message => { sent.push(message); return true; });
  chat.setHudVisible(true);
  chat.focusFromGame();
  const body = controls.get('#chat-text')!;
  const channel = controls.get('.chat-channel')!;
  const press = (target: Control, pointerType = 'touch') => {
    const event = Object.assign(new Event('pointerdown', { cancelable: true }), { pointerType });
    Object.defineProperty(event, 'target', { value: target });
    chat.element.onpointerdown!(event as PointerEvent);
    return event.defaultPrevented;
  };
  const edit = (value: string) => { body.value = value; body.oninput!(); };
  const replyTo = (name: string) => {
    const log = controls.get('.chat-log')!;
    const button = new Control('button', log);
    button.dataset.reply = name;
    const click = new Event('click');
    Object.defineProperty(click, 'target', { value: button });
    log.onclick!(click as MouseEvent);
  };
  const render = () => { const pending = frame; frame = undefined; pending?.(0); };
  return { Control, controls, root, parent, body, channel, press, edit, replyTo, chat, sent, render };
}

it('聊天栏与系统频道按最近 20 条设置高度，收起时不删除更早消息', () => {
  const { root, controls, chat, channel, render } = setup();
  expect(root.style.setProperty).toHaveBeenCalledWith('--chat-visible-messages', '20');
  for (let id = 1; id <= 21; id++) chat.receive({ t: 'systemNotice', channel: 'system', id, time: id, text: '公告' });
  chat.receive({ t: 'chatMessage', channel: 'nearby', id: 22, from: '青竹', faction: 'stonewatch', time: 22, text: '集合' });
  render();
  const list = controls.get('.chat-log')!;
  expect(list.style.setProperty).toHaveBeenLastCalledWith('--chat-history-height', '160px');
  expect(list.children).toHaveLength(22);
  channel.value = 'system';
  channel.onchange!();
  render();
  chat.collapse();
  expect(list.children).toHaveLength(21);
  expect(list.style.setProperty).toHaveBeenLastCalledWith('--chat-history-height', '160px');
});

it('打字时触摸收起或队友名字会保留焦点到点击，仍可切换输入框', () => {
  const { Control, controls, root, body, press } = setup();
  const close = controls.get('.chat-close')!, recipient = controls.get('#chat-recipient')!;
  const name = new Control('button', controls.get('.chat-log'));
  const icon = new Control('span', name);
  expect(press(close)).toBe(true);
  expect(press(name)).toBe(true);
  recipient.focus();
  expect(press(icon)).toBe(true);
  expect(press(body)).toBe(false);
  expect(press(controls.get('.chat-log')!)).toBe(false);
  expect(press(close, 'mouse')).toBe(false);
  expect(press(controls.get('.chat-retry')!, 'mouse')).toBe(true);
  root.focus();
  expect(press(close)).toBe(false);
});

it('选词期间点另一位队友，确认的正文留在原私聊，输入框恢复所选队友的草稿', () => {
  const { controls, root, body, channel, edit, replyTo } = setup();
  replyTo('云杉');
  edit('集市见');
  replyTo('青竹');
  root.dispatchEvent(new Event('compositionstart'));
  edit('dongmen');
  body.onblur = () => {
    edit('东门集合');
    root.dispatchEvent(new Event('compositionend'));
  };
  replyTo('云杉');
  expect(channel.value).toBe('whisper');
  expect(controls.get('#chat-recipient')!.value).toBe('云杉');
  expect(body.value).toBe('集市见');
  replyTo('青竹');
  expect(body.value).toBe('东门集合');
});

it('头像私聊只填写收件人并聚焦，按收件人保留草稿，不自动发送', () => {
  const { chat, body, controls, channel, edit, sent } = setup();
  edit('附近的便条');
  expect(chat.openWhisper('晨潮信使', 'mouse')).toBe(true);
  expect(channel.value).toBe('whisper');
  expect(controls.get('#chat-recipient')!.value).toBe('晨潮信使');
  expect(document.activeElement).toBe(body);
  expect(body.value).toBe('');
  edit('桥边见');
  chat.openWhisper('石溪队友', 'touch');
  expect(body.value).toBe('');
  chat.openWhisper('晨潮信使', 'keyboard');
  expect(body.value).toBe('桥边见');
  channel.value = 'nearby';
  channel.onchange!();
  expect(body.value).toBe('附近的便条');
  expect(sent).toEqual([]);
});

it('头像入口切换时先提交输入法到原草稿，隐藏或结束聊天后不能再次打开', () => {
  const { chat, root, body, edit } = setup();
  chat.openWhisper('晨潮信使', 'touch');
  root.dispatchEvent(new Event('compositionstart'));
  edit('qiao');
  body.onblur = () => {
    edit('桥上等');
    root.dispatchEvent(new Event('compositionend'));
  };
  expect(chat.openWhisper('石溪队友', 'mouse')).toBe(true);
  body.onblur = undefined;
  chat.openWhisper('晨潮信使', 'mouse');
  expect(body.value).toBe('桥上等');
  expect(chat.openWhisper('松风', 'mouse')).toBe(false);
  expect(chat.openWhisper('非法 名字', 'mouse')).toBe(false);
  chat.setHudVisible(false);
  expect(chat.openWhisper('晨潮信使', 'mouse')).toBe(false);
  chat.reset();
  chat.setHudVisible(true);
  expect(chat.openWhisper('晨潮信使', 'mouse')).toBe(false);
});

it('敌方世界发言、收到的跨阵营私聊与发出的私聊都提供对方名字入口', () => {
  const { chat, controls, render, Control } = setup();
  const common = { t: 'chatMessage' as const, time: 1, text: '集合' };
  chat.receive({ ...common, id: 1, channel: 'world', from: '晨潮信使', faction: 'tidebound' });
  chat.receive({ ...common, id: 2, channel: 'whisper', from: '晨潮信使', to: '松风', faction: 'tidebound' });
  chat.receive({ ...common, id: 3, channel: 'whisper', from: '松风', to: '晨潮信使', faction: 'stonewatch' });
  chat.receive({ ...common, id: 4, channel: 'world', from: '松风', faction: 'stonewatch' });
  render();
  const rows = controls.get('.chat-log')!.children as InstanceType<typeof Control>[];
  expect(rows).toHaveLength(4);
  const reply = (row: InstanceType<typeof Control>) => row.children.find(child => child instanceof Control && child.dataset.reply);
  for (const row of rows.slice(0, 3)) expect(reply(row)).toMatchObject({ dataset: { reply: '晨潮信使' } });
  expect(reply(rows[3])).toBeUndefined();
});

it('系统公告与聊天按顺序显示一次，切换只读系统频道仍保留聊天草稿', () => {
  const { chat, controls, render, Control, edit, body, channel, sent } = setup();
  edit('正在集合');
  const fromPlayer = { t: 'chatMessage' as const, channel: 'world' as const, from: '信使',
    faction: 'tidebound' as const, time: 1, text: '收到' };
  const notice: SystemNotice = { t: 'systemNotice', channel: 'system', id: 2, time: 2, text: '远古巨龙已在南三桥重生。' };
  chat.receive({ ...fromPlayer, id: 1 });
  chat.receive(notice);
  chat.receive(notice);
  chat.receive({ ...fromPlayer, id: 3 });
  render();
  const rows = controls.get('.chat-log')!.children as InstanceType<typeof Control>[];
  expect(rows.map(row => row.dataset.id)).toEqual(['1', '2', '3']);
  expect(rows[1].children).toMatchObject([{ tag: 'time' }, { textContent: '[系统]' }, notice.text]);
  expect(rows.every(row => /^\d{2}:\d{2}$/.test((row.children[0] as InstanceType<typeof Control>).textContent))).toBe(true);
  expect(body.value).toBe('正在集合');
  channel.value = 'system'; channel.onchange!(); render();
  expect((controls.get('.chat-log')!.children as InstanceType<typeof Control>[]).map(row => row.dataset.id)).toEqual(['2']);
  expect(body.hidden).toBe(true);
  expect(controls.get('.chat-send')!.hidden).toBe(true);
  expect(controls.get('.chat-system-hint')!.hidden).toBe(false);
  edit('伪造公告');
  expect(sent).toEqual([]);
  channel.value = 'nearby'; channel.onchange!(); render();
  expect((controls.get('.chat-log')!.children as InstanceType<typeof Control>[]).map(row => row.dataset.id)).toEqual(['1', '2', '3']);
  expect(body.hidden).toBe(false);
  expect(body.value).toBe('正在集合');
});

it('软键盘尚未收起时，下拉控件获得焦点仍保留聊天避让位置', () => {
  const { chat, channel, parent } = setup();
  Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 544 });
  chat.openWhisper('云杉', 'touch');
  window.visualViewport!.dispatchEvent(new Event('resize'));
  expect(parent.classes.has('chat-keyboard')).toBe(true);
  channel.focus();
  window.visualViewport!.dispatchEvent(new Event('resize'));
  expect(parent.classes.has('chat-keyboard')).toBe(true);
  Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 844 });
  window.visualViewport!.dispatchEvent(new Event('resize'));
  expect(parent.classes.has('chat-keyboard')).toBe(false);
});

it('队伍频道未组队显示提示，入队后可发送且队伍未读进入左下角聊天', () => {
  const { chat, controls, channel, body, edit, sent, render, Control } = setup();
  channel.value = 'party'; channel.onchange!();
  expect(body.hidden).toBe(true);
  expect(controls.get('.chat-system-hint')!.textContent).toBe('加入队伍后可发送');
  chat.setParty(7);
  expect(body.hidden).toBe(false);
  edit('队伍集合');
  const form = controls.get('form')! as unknown as HTMLFormElement;
  form.onsubmit!(new Event('submit', { cancelable: true }) as SubmitEvent);
  expect(sent[0]).toMatchObject({ channel: 'party', text: '队伍集合' });
  chat.receive({ t: 'chatMessage', channel: 'party', partyId: 7, id: 1, time: 1000,
    from: '队友', faction: 'stonewatch', text: '收到' });
  render();
  expect(controls.get('.chat-unread')!.textContent).toContain('未读队伍消息');
  const rows = controls.get('.chat-log')!.children as InstanceType<typeof Control>[];
  expect(rows[0].children[1]).toMatchObject({ textContent: '[队伍]' });
  chat.setParty(null); render();
  expect(body.hidden).toBe(true);
  expect(controls.get('.chat-log')!.children).toHaveLength(0);
  channel.value = 'alliance'; channel.onchange!();
  expect(body.hidden).toBe(false);
  edit('同盟集合');
  form.onsubmit!(new Event('submit', { cancelable: true }) as SubmitEvent);
  expect(sent.at(-1)).toMatchObject({ channel: 'alliance', text: '同盟集合' });
});
