import { FACTION_NAMES } from './world-extension/worldTheme';
import { CHAT_NEARBY_RADIUS, CHAT_TEXT_LIMIT, isValidUsername } from '@mmo/shared';
import type { ChatChannel, ChatEntry, ChatError, ChatSend } from '@mmo/shared';
import { ChatLog } from './chatLog';
import { ChatSession } from './chatSession';
import { uiIcon } from './ui';
import { GameSelect } from './gameSelect';

const labels: Record<ChatChannel, string> = {
  nearby: '附近', world: '世界', party: '队伍', alliance: '同盟', whisper: '私聊', system: '系统',
};
const scopes: Record<ChatChannel, string> = {
  nearby: `附近 ${CHAT_NEARBY_RADIUS} 米内的同阵营玩家`, world: '两个阵营的在线玩家', whisper: '指定的在线玩家，可跨阵营',
  party: '当前队伍的在线成员，不限距离', alliance: '本村阵营的全图在线玩家',
  system: '系统公告记录，只读',
};
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const VISIBLE_MESSAGES = 20;

export type ChatInputMode = 'mouse' | 'touch' | 'keyboard';

export class ChatPanel {
  readonly element = document.querySelector<HTMLElement>('#chat-panel')!;
  private readonly log = this.element.querySelector<HTMLOListElement>('.chat-log')!;
  private readonly launcher = this.element.querySelector<HTMLButtonElement>('.chat-open')!;
  private readonly failureCount = this.launcher.querySelector<HTMLElement>('.chat-failure-count')!;
  private readonly editor = this.element.querySelector<HTMLElement>('.chat-editor')!;
  private readonly channel = new GameSelect('聊天频道', 'chat-channel');
  private readonly address = this.element.querySelector<HTMLElement>('.chat-address')!;
  private readonly recipient = this.element.querySelector<HTMLInputElement>('#chat-recipient')!;
  private readonly contacts = new GameSelect('最近私聊', 'chat-contacts');
  private readonly input = this.element.querySelector<HTMLInputElement>('#chat-text')!;
  private readonly button = this.element.querySelector<HTMLButtonElement>('.chat-send')!;
  private readonly systemHint = this.element.querySelector<HTMLElement>('.chat-system-hint')!;
  private readonly feedback = this.element.querySelector<HTMLElement>('.chat-feedback')!;
  private readonly failure = this.element.querySelector<HTMLElement>('.chat-failure')!;
  private readonly failureReason = this.failure.querySelector<HTMLElement>('.chat-failure-reason')!;
  private readonly failureOriginal = this.failure.querySelector<HTMLElement>('.chat-failure-original')!;
  private readonly retry = this.failure.querySelector<HTMLButtonElement>('.chat-retry')!;
  private readonly dismiss = this.failure.querySelector<HTMLButtonElement>('.chat-dismiss')!;
  private readonly latest = this.element.querySelector<HTMLButtonElement>('.chat-latest')!;
  private readonly unread = this.element.querySelector<HTMLButtonElement>('.chat-unread')!;
  private readonly history = new ChatLog(this.log);
  private session: ChatSession | null = null;
  private hudVisible = false;
  private composing = false;
  private touchInput = false;
  private frame = 0;
  private contactOptions = '';
  private focusViewport: { width: number; height: number } | null = null;

  constructor() {
    this.element.style.setProperty('--chat-visible-messages', String(VISIBLE_MESSAGES));
    this.element.querySelector('.chat-channel-slot')!.replaceWith(this.channel.element);
    this.element.querySelector('.chat-contacts-slot')!.replaceWith(this.contacts.element);
    this.channel.setOptions((Object.keys(labels) as ChatChannel[]).map(value => ({ value, label: labels[value] })));
    this.contacts.hidden = true;
    this.launcher.prepend(uiIcon('chat'));
    this.launcher.onclick = () => this.openEditor();
    this.editor.querySelector<HTMLButtonElement>('.chat-close')!.onclick = () => this.collapse();
    this.input.maxLength = CHAT_TEXT_LIMIT * 2;
    this.channel.onChange = (value, mode) => {
      this.touchInput = mode === 'touch';
      this.select(value as ChatChannel);
    };
    this.contacts.onChange = (value, mode) => {
      this.touchInput = mode === 'touch';
      if (value) this.select('whisper', value);
      this.contacts.value = '';
    };
    this.recipient.oninput = () => { this.session?.editRecipient(this.recipient.value); this.updateComposer(); };
    this.input.oninput = () => { this.session?.edit(this.input.value); this.updateComposer(); };
    this.input.onfocus = () => { if (this.session?.confirmRecipient()) this.updateComposer(); };
    this.element.onpointerdown = ev => {
      this.touchInput = ev.pointerType === 'touch';
      const editing = document.activeElement === this.input || document.activeElement === this.recipient;
      if (!editing || !(ev.target instanceof Element)) return;
      const button = ev.target.closest('button');
      // 软键盘收起会把按钮移出手指下方，等 click 执行操作时再按需转移焦点。
      if (button && (this.touchInput || button === this.retry || button === this.dismiss)) ev.preventDefault();
    };
    this.element.addEventListener('focusin', () => {
      this.focusViewport ??= { width: window.innerWidth, height: window.innerHeight };
      this.layoutKeyboard();
    });
    this.element.addEventListener('focusout', () => queueMicrotask(this.layoutKeyboard));
    this.element.addEventListener('compositionstart', () => { this.composing = true; });
    this.element.addEventListener('compositionend', () => { this.composing = false; });
    this.element.onkeydown = ev => {
      if (ev.target === this.log && ev.key !== 'Escape') return;
      ev.stopPropagation();
      if (this.composing || ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Escape') { ev.preventDefault(); this.collapse(); return; }
      if (ev.key !== 'Enter' || (ev.target !== this.input && ev.target !== this.recipient)) return;
      ev.preventDefault();
      if (ev.repeat) return;
      if (ev.target === this.recipient) {
        this.session?.confirmRecipient();
        this.updateComposer();
        this.focusComposer();
      } else if (this.input.value.trim()) {
        this.send();
      } else {
        this.session?.edit('');
        this.collapse();
      }
    };
    this.element.querySelector('form')!.onsubmit = ev => { ev.preventDefault(); if (!this.composing) this.send(); };
    this.failure.onkeydown = ev => { if (ev.key === 'Enter' && ev.repeat) ev.preventDefault(); };
    this.failure.onclick = ev => {
      // 处理完会在原位显示下一条，双击只操作玩家刚读过的那一条。
      if (ev.detail > 1) return;
      const id = Number(this.failure.dataset.requestId);
      if (ev.target === this.retry) this.session?.retry(id);
      else if (ev.target === this.dismiss) this.session?.dismissFailure(id);
      else return;
      this.updateFailure();
      this.updateComposer();
    };
    this.log.onclick = ev => {
      const name = ev.target instanceof Element ? ev.target.closest<HTMLButtonElement>('button[data-reply]')?.dataset.reply : undefined;
      if (name) this.openWhisper(name, ev.detail === 0 ? 'keyboard' : this.touchInput ? 'touch' : 'mouse');
    };
    let restoreReading: (() => void) | undefined;
    const rememberReading = () => { restoreReading = this.history.capturePosition(); };
    document.fonts?.addEventListener('loading', rememberReading);
    document.fonts?.addEventListener('loadingdone', () => {
      restoreReading?.();
      restoreReading = undefined;
      this.scheduleRender();
    });
    this.log.onscroll = () => {
      if (this.element.hidden) return;
      this.history.scrolled();
      if (document.fonts?.status === 'loading') rememberReading();
      this.updateReading();
    };
    this.latest.onclick = () => { this.history.goToLatest(); this.updateReading(); };
    this.unread.onclick = () => {
      const session = this.session;
      const id = session?.unreadIds.values().next().value;
      if (id !== undefined && session) {
        if (session.channel === 'system') {
          const message = session.messages.find(entry => entry.id === id);
          if (message?.channel === 'whisper') session.select('whisper', session.isSelf(message.from) ? message.to : message.from);
          else session.select(message?.channel === 'party' ? 'party' : 'nearby');
          this.history.reset();
          this.history.render(session.messages, entry => this.row(entry, session));
          this.updateComposer();
        }
        this.history.reveal(id);
      }
      this.updateReading();
    };
    // HUD 缩放可能只改变按钮和消息行高，记录区此时仍被旧高度限制。
    const resize = new ResizeObserver(() => {
      // 布局挤短记录区后先贴底，避免上一帧的滚动事件被当成用户向上翻页。
      if (this.history.following) this.history.goToLatest();
      this.scheduleRender();
    });
    resize.observe(this.log);
    resize.observe(this.element);
    document.addEventListener('visibilitychange', this.scheduleRender);
    window.addEventListener('resize', this.layoutKeyboard);
    window.addEventListener('resize', this.scheduleRender);
    window.visualViewport?.addEventListener('resize', this.layoutKeyboard);
    window.visualViewport?.addEventListener('scroll', this.layoutKeyboard);
  }

  start(name: string, transmit: (message: ChatSend) => boolean): void {
    this.reset();
    this.session = new ChatSession(name, transmit);
    this.setHudVisible(this.hudVisible);
  }

  reset(): void {
    this.collapse();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.session = null;
    this.element.hidden = true;
    this.touchInput = false;
    this.history.reset();
    this.contacts.setOptions([]);
    this.contactOptions = this.recipient.value = this.input.value = this.feedback.textContent = '';
    this.updateFailure();
    this.unread.hidden = this.latest.hidden = true;
  }

  setHudVisible(visible: boolean): void {
    this.hudVisible = visible;
    const hidden = !visible || !this.session;
    if (this.element.hidden === hidden) return;
    if (hidden) this.collapse();
    this.element.hidden = hidden;
    if (!hidden) this.scheduleRender();
  }

  receive(message: ChatEntry | ChatError): ChatEntry | undefined {
    const accepted = this.session?.receive(message);
    this.scheduleRender();
    return accepted;
  }

  setParty(partyId: number | null): void {
    if (!this.session?.setParty(partyId)) return;
    this.updateComposer();
    this.updateFailure();
    this.scheduleRender();
  }

  focusFromGame(): boolean {
    if (this.element.hidden) return false;
    this.touchInput = false;
    this.openEditor();
    return true;
  }

  canWhisper(name: string): boolean {
    return !!this.session && !this.element.hidden && isValidUsername(name) && !this.session.isSelf(name);
  }

  openWhisper(name: string, inputMode: ChatInputMode): boolean {
    if (!this.canWhisper(name)) return false;
    // 头像入口在聊天面板之外，也要携带触摸来源，才能沿用软键盘避让。
    this.touchInput = inputMode === 'touch';
    this.select('whisper', name);
    return true;
  }

  collapse(): void {
    this.channel.close();
    this.contacts.close();
    this.blurControl();
    this.layoutKeyboard();
    this.setEditorOpen(false);
  }

  private readonly layoutKeyboard = (): void => {
    const parent = this.element.parentElement;
    if (!parent) return;
    // 选择频道时焦点暂时移到按钮，软键盘收起动画完成前仍保留避让位置。
    const editing = [this.input, this.recipient, this.channel.element, this.contacts.element]
      .some(control => control === document.activeElement);
    if (!editing) this.focusViewport = null;
    const vp = window.visualViewport;
    const inset = vp ? Math.max(0, window.innerHeight - vp.height - vp.offsetTop) : 0;
    // 部分浏览器只缩小可视视口，另一些会连布局视口一起缩小。
    const resized = this.focusViewport?.width === window.innerWidth && this.focusViewport.height - window.innerHeight > 80;
    const keyboard = editing && this.touchInput && (inset > 80 || resized);
    // 横屏键盘会改变聊天栏宽度。先记住正在看的消息，避免换行减少后滚动位置被夹到末尾。
    if (parent.classList.contains('chat-keyboard') !== keyboard) {
      this.history.preservePosition(() => {
        parent.classList.toggle('chat-keyboard', keyboard);
        this.sizeHistory();
      });
    }
    if (keyboard) parent.style.setProperty('--chat-keyboard-inset', inset + 'px');
    else parent.style.removeProperty('--chat-keyboard-inset');
  };

  private blurControl(): void {
    const el = document.activeElement;
    if (el instanceof HTMLElement && this.element.contains(el)) el.blur();
    this.composing = false;
  }

  private select(channel: ChatChannel, to?: string): void {
    // 点名字时键盘可能还在选词，先让输入法把这几个字留在原对话的草稿里。
    if (this.composing) this.blurControl();
    if (to === undefined) this.session?.confirmRecipient();
    const wasSystem = this.session?.channel === 'system';
    this.session?.select(channel, to);
    if (wasSystem !== (channel === 'system')) {
      this.history.reset();
      this.scheduleRender();
    }
    this.openEditor();
  }

  private setEditorOpen(open: boolean): void {
    if (this.editor.hidden === !open) return;
    this.history.preservePosition(() => {
      this.editor.hidden = !open;
      this.launcher.hidden = open;
      this.launcher.setAttribute('aria-expanded', String(open));
      this.sizeHistory();
    });
  }

  private openEditor(): void {
    this.setEditorOpen(true);
    this.updateComposer();
    this.updateFailure();
    this.focusComposer();
  }

  private focusComposer(): void {
    const s = this.session;
    if (s?.channel === 'system' || s?.channel === 'party' && !s.inParty) {
      this.channel.element.focus({ preventScroll: true }); return;
    }
    const addressing = s?.channel === 'whisper' && (s.editingRecipient || !isValidUsername(s.recipient));
    (addressing ? this.recipient : this.input).focus({ preventScroll: true });
  }

  private send(): void {
    if (this.button.disabled) return;
    this.session?.send();
    this.updateComposer();
    this.focusComposer();
  }

  private updateComposer(): void {
    const s = this.session;
    if (!s) return;
    if (this.channel.value !== s.channel) this.channel.value = s.channel;
    this.channel.title = scopes[s.channel];
    const system = s.channel === 'system', partyUnavailable = s.channel === 'party' && !s.inParty;
    this.input.hidden = this.button.hidden = system || partyUnavailable;
    this.systemHint.hidden = !system && !partyUnavailable;
    this.systemHint.textContent = system ? '系统消息只读' : '加入队伍后可发送';
    this.input.disabled = system || partyUnavailable;
    this.address.hidden = s.channel !== 'whisper';
    if (!s.editingRecipient && !this.composing && this.recipient.value !== s.recipient) this.recipient.value = s.recipient;
    if (!this.composing && this.input.value !== s.draft.text) this.input.value = s.draft.text;
    let feedback = system || partyUnavailable ? '' : s.draft.error;
    if (s.editingRecipient) feedback = '请先确认收件人';
    else if (s.outboxFull) feedback = '待处理消息已满，请等待回执或处理失败的消息。';
    if (this.feedback.textContent !== feedback) this.feedback.textContent = feedback;
    this.button.textContent = s.editingRecipient ? '确认收件人' : '发送';
    this.button.disabled = system || partyUnavailable || !s.editingRecipient && (!s.draft.text.trim() || s.outboxFull);
    if (!this.address.hidden) this.updateContacts(s);
  }

  private updateFailure(): void {
    const failures = this.session?.failures;
    const count = failures?.size ? `发送失败 ${failures.size} 条` : '';
    if (this.failureCount.textContent !== count) this.failureCount.textContent = count;
    if (!failures?.size) {
      if (this.failure.hidden) return;
      this.failure.hidden = true;
      delete this.failure.dataset.requestId;
      this.failureReason.textContent = this.failureOriginal.textContent = '';
      return;
    }
    this.failure.hidden = false;
    const first = failures.values().next().value!;
    const { request, error } = first;
    const reason = failures.size > 1 ? `${error}（共 ${failures.size} 条未发送）` : error;
    const destination = request.channel === 'whisper' ? '私聊 → ' + request.to : labels[request.channel];
    const original = `[${destination}] ${request.text}`;
    this.failure.dataset.requestId = String(request.requestId);
    if (this.failureReason.textContent !== reason) this.failureReason.textContent = reason;
    if (this.failureOriginal.textContent !== original) {
      this.failureOriginal.textContent = original;
      this.failureOriginal.scrollTop = 0;
    }
  }

  private updateContacts(s: ChatSession): void {
    const options = [...s.contacts().values()];
    const signature = JSON.stringify(options);
    if (signature === this.contactOptions) return;
    this.contactOptions = signature;
    this.contacts.hidden = options.length === 0;
    this.contacts.setOptions([{ value: '', label: '最近私聊' }, ...options.map(({ name, unread }) =>
      ({ value: name, label: unread ? `${name}（${unread}）` : name }))]);
    this.contacts.value = '';
  }

  private sizeHistory(): void {
    this.log.style.setProperty('--chat-history-height', `${Math.ceil(this.history.recentHeight(VISIBLE_MESSAGES))}px`);
  }

  private readonly scheduleRender = (): void => {
    if (this.frame || this.element.hidden || document.hidden) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const session = this.session;
      if (!session || this.element.hidden || document.hidden) return;
      const messages = session.channel === 'system' ? session.messages.filter(m => m.channel === 'system') : session.messages;
      this.history.render(messages, m => this.row(m, session));
      this.sizeHistory();
      if (this.history.following) this.history.goToLatest();
      this.updateReading();
      this.updateFailure();
      this.updateComposer();
    });
  };

  private updateReading(): void {
    const s = this.session;
    if (!s || this.element.hidden || document.hidden) return;
    const count = s.unreadIds.size;
    for (const id of s.unreadIds) {
      if (this.history.isVisible(id)) s.markRead(id);
    }
    this.latest.hidden = this.history.following;
    this.unread.hidden = !s.unreadIds.size;
    if (!this.unread.hidden) {
      const party = sessionUnreadCount(s, 'party');
      const whisper = s.unreadIds.size - party;
      this.unread.textContent = party && whisper ? `私聊 ${whisper} · 队伍 ${party} 条未读`
        : party ? `${party} 条未读队伍消息` : `${whisper} 条未读私聊`;
    }
    if (count !== s.unreadIds.size && !this.address.hidden) this.updateContacts(s);
  }

  private row(m: ChatEntry, s: ChatSession): HTMLLIElement {
    const li = document.createElement('li');
    li.dataset.id = String(m.id);
    li.dataset.channel = m.channel;
    const time = document.createElement('time');
    time.className = 'chat-time';
    time.dateTime = new Date(m.time).toISOString();
    time.textContent = clock.format(m.time);
    li.append(time);
    const tag = document.createElement('span');
    tag.className = 'chat-tag';
    tag.textContent = `[${labels[m.channel]}]`;
    li.append(tag);
    if (m.t === 'systemNotice') {
      li.append(m.text);
      return li;
    }
    if (m.channel === 'world') {
      const faction = document.createElement('span');
      faction.className = 'chat-faction';
      faction.textContent = `[${FACTION_NAMES[m.faction]}]`;
      li.append(faction);
    }
    const outgoing = s.isSelf(m.from);
    const name = m.channel === 'whisper' && outgoing ? m.to : m.from;
    const reply = !s.isSelf(name);
    const who = document.createElement(reply ? 'button' : 'strong');
    who.className = 'chat-name';
    who.textContent = s.isSelf(name) ? '我' : name;
    if (who instanceof HTMLButtonElement) {
      who.type = 'button'; who.dataset.reply = name; who.setAttribute('aria-label', '私聊 ' + name);
    }
    if (m.channel === 'whisper' && outgoing) li.append('我 → ');
    li.append(who);
    if (m.channel === 'whisper' && !outgoing) li.append(' → 我');
    li.append('　' + m.text);
    return li;
  }
}

function sessionUnreadCount(session: ChatSession, channel: ChatChannel): number {
  return session.messages.reduce((count, message) => count + Number(message.channel === channel && session.unreadIds.has(message.id)), 0);
}
