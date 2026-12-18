import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { CLIENT_INTERACTION_RANGE, emptyMap, INTERACTION_RANGE, readBag } from '@mmo/shared';
import type { ChestKind, WorldObject } from '@mmo/shared';
import { Game } from '../src/game';
import { LocalPlayer } from '../src/localPlayer';
import { StrikeSounds } from '../src/interactionFeedback';
import { InteractionView } from '../src/interactionView';

function setup(kind: WorldObject['kind'] = 'chest', chest: ChestKind = 'supply') {
  const object: WorldObject = {
    id: 'object_a', kind, chest, faction: 'stonewatch', name: '测试交互点', model: 'Chest_Wood',
    x: 11, z: 20, at: { x: 10, z: 20 },
  };
  const other: WorldObject = { ...object, id: 'object_b', x: 31, at: { x: 30, z: 20 } };
  const panel = { open: false, hide: vi.fn(() => { panel.open = false; }), activity: vi.fn(), feedback: vi.fn(), runes: vi.fn() };
  const prompt = { hidden: true }, action = { disabled: false }, progress = { hidden: true };
  const send = vi.fn(), move = vi.fn((_x: number, _z: number) => true), cue = vi.fn();
  const local = new LocalPlayer(emptyMap());
  const hud = { setExternalPanel: vi.fn(), clearForgeReturn: vi.fn(), panelOpen: false };
  const view: InteractionView = Object.create(InteractionView.prototype);
  Object.assign(view, {
    selected: null, arrived: false, pending: false, state: null, attempt: null, forgePhase: 'idle',
    forgePanel: panel, forgeEligible: false, returningFromBag: false, hud, prompt, action, progress, local, split:{},ignite:{},burning:new Set(),bag:{gold:0,slots:[]},
    title: {}, hint: {}, lastUi: 0, notice: {}, noticeUntil: 0,
    fragments:{ update: vi.fn() }, effects: { update: vi.fn() }, decorations: [], batches: [], send, move, cue, notify: vi.fn(),
    states: new Map([object, other].map(o => [o.id, { id: o.id, phase: 'ready', generation: 0, until: 0 }])),
    requestId: 0,
    targets: [object, other].map((o, i) => ({ object: o, pickId: -100 - i, root: { visible: true }, marker: { element: {style:{}} } })),
  });
  const update = (distance = 0, dead = false, moving = false) => {
    local.place(object.at.x + distance, object.at.z);
    local.onServerState(local.x, local.z, moving);
    view.update(local.x, local.z, 1000, .016, dead, 'stonewatch', false, moving);
  };
  const activate = (job?: 'split' | 'light') => view['activate'](job);
  return { view, prompt, action, progress, panel, hud, send, move, local, cue, object, update, activate };
}

describe('场景操作对话框的生命周期', () => {
  it.each(['hearth', 'timber', 'mine'] as const)('与 %s 交互时让路牌文字避开角色，关闭和换选恢复', kind => {
    const { view, prompt, object } = setup(kind);
    if (kind === 'mine') object.mine = 'normal';
    view.select(-100, false);
    expect(prompt).toMatchObject({ hidden: false, className: 'world-interaction harvest' });
    view.close();
    expect(prompt.hidden).toBe(true);
    view.targets[1].object.kind = 'chest';
    view.select(-101, false);
    expect(prompt).toMatchObject({ hidden: false, className: 'world-interaction' });
  });

  it.each(['iron_ore', 'raw_gem'])('%s 下载失败时其他场景包正常加载，重试只补缺少的组件', async failed => {
    const { view } = setup();
    const retry = { hidden: true };
    const targets = view.targets.map((t, i) => ({
      object: { ...t.object, kind: 'mine', mine: i ? 'rich' : 'normal' },
      root: new THREE.Group(), marker: { position: new THREE.Vector3(), element: { classList: { add: vi.fn() } } },
    }));
    Object.assign(view, { targets, retry, map: { obstacles: [] }, loaded: new Set(), resources: [],
      reflections: { lightItem() {}, surfaces: { prepareScenery() {} } } });
    let reject = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async url => {
      if (reject && url.endsWith('item_' + failed + '.glb')) throw Error('下载失败');
      return { scene: new THREE.Group() } as GLTF;
    });
    try {
      await view['load']();
      expect(retry.hidden).toBe(false);
      for (const pack of ['core', 'market', 'smith', 'camp']) expect(view['loaded'].has(pack)).toBe(true);
      expect(view.targets[1].ore?.children).toHaveLength(1);
      expect(view.targets[0].ore?.children.length ?? 0).toBe(failed === 'iron_ore' ? 0 : 1);
      loader.mockClear();
      reject = false;
      await view['load']();
      expect(loader).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('item_' + failed + '.glb'));
      expect(retry.hidden).toBe(true);
      expect(view.targets[0].ore?.children).toHaveLength(1);
      expect(view.targets[1].ore?.children).toHaveLength(2);
      expect(targets[1].root.children).toEqual([view.targets[1].ore,view.targets[1].seam?.root]);
    } finally {
      loader.mockRestore();
      warn.mockRestore();
    }
  });

  it('远景保留交互模型，名称和点选范围仍限 48 米内', () => {
    const s = setup();
    const target = s.view.targets[0];
    s.update(50);
    expect(target.root.visible).toBe(true);
    expect(target.marker.visible).toBe(false);
    s.update(10);
    expect(target.root.visible).toBe(true);
    expect(target.marker.visible).toBe(true);
  });

  it('首次同步直接显示箱盖姿态，远处的开合会播完，走近和重复广播不重播', () => {
    const s = setup();
    const target = s.view.targets[0];
    const lid = new THREE.Object3D();
    target.mixer = new THREE.AnimationMixer(lid);
    const clip = (name: string, from: number, to: number) => new THREE.AnimationClip(
      target.object.model + ':' + name, .5, [new THREE.NumberKeyframeTrack('.position[y]', [0, .5], [from, to])],
    );
    target.clips = [clip('Opened', 1, 1), clip('Open', 0, 1), clip('Close', 1, 0)];
    Reflect.get(s.view, 'states').clear();
    const sync = (phase: 'cooldown' | 'ready', generation: number) =>
      s.view.chests([{ id: s.object.id, phase, generation, until: 10000 }]);
    sync('cooldown', 1);
    expect(lid.position.y).toBe(1);
    expect(s.cue).not.toHaveBeenCalled();
    for (const phase of ['ready', 'cooldown'] as const) {
      const generation = phase === 'ready' ? 1 : 2;
      sync(phase, generation);
      for (let i = 0; i < 32; i++) {
        s.update(51);
        if (i === 16) sync(phase, generation);
      }
      expect(target.marker.visible).toBe(false);
      expect(target.action?.isRunning()).toBe(false);
      expect(lid.position.y).toBe(phase === 'ready' ? 0 : 1);
      s.update(1);
      expect(lid.position.y).toBe(phase === 'ready' ? 0 : 1);
    }
    expect(s.cue).toHaveBeenCalledTimes(1);
  });

  it.each(['supply', 'iron', 'treasure'] as const)('%s 宝箱离开范围后关闭，冷却广播和回到附近不会自行弹回', chest => {
    const s = setup('chest', chest);
    s.view.select(-100); s.update();
    expect(s.prompt.hidden).toBe(false);
    expect(s.action.disabled).toBe(false);
    s.update(INTERACTION_RANGE + .1);
    expect(s.prompt.hidden).toBe(true);
    s.view.chests([{ id: s.object.id, phase: 'cooldown', generation: 1, until: 10000 }]);
    s.view.receive(null); s.update();
    expect(s.prompt.hidden).toBe(true);
    expect(s.send).not.toHaveBeenCalled();
    s.view.select(-100); s.update();
    expect(s.prompt.hidden).toBe(false);
    expect(s.action.disabled).toBe(true);
  });

  it('初次远距离接近保留提示，抵达后允许边界余量，走出服务端范围才关闭', () => {
    const s = setup(); s.view.select(-100); s.update(20);
    expect(s.move).toHaveBeenCalledWith(s.object.at.x, s.object.at.z);
    expect(s.prompt.hidden).toBe(false);
    expect(s.action.disabled).toBe(true);
    s.update(CLIENT_INTERACTION_RANGE);
    expect(s.action.disabled).toBe(false);
    s.update(INTERACTION_RANGE);
    expect(s.prompt.hidden).toBe(false);
    expect(s.action.disabled).toBe(true);
    s.update(INTERACTION_RANGE + .01);
    expect(s.prompt.hidden).toBe(true);
  });

  it.each(['opening', 'settling'] as const)('%s 时走远只关闭界面，仍等待权威状态且不重发请求', phase => {
    const s = setup(); s.view.select(-100); s.update(); s.activate();
    s.view.receive({ objectId: s.object.id, phase, until: 4000 });
    s.update(); s.update(20); s.update(30);
    expect(s.prompt.hidden).toBe(true);
    expect(s.view.busy).toBe(true);
    expect(s.send.mock.calls).toEqual([[{ t: 'interact', id: s.object.id }]]);
    s.view.receive(null); s.update();
    expect(s.view.busy).toBe(false);
    expect(s.prompt.hidden).toBe(true);
    expect(s.cue.mock.calls.some(([sound]) => sound === 'chestOpen')).toBe(false);
  });

  it.each(['campfire', 'forge'] as const)('%s 使用同样的距离关闭规则并清掉背包返回入口', kind => {
    const s = setup(kind); s.view.select(-100); s.update();
    s.panel.open = kind === 'forge';
    Reflect.set(s.view, 'returningFromBag', kind === 'forge');
    s.update(20);
    expect(s.prompt.hidden).toBe(true);
    expect(s.panel.open).toBe(false);
    expect(s.hud.clearForgeReturn).toHaveBeenCalled();
    expect(Reflect.get(s.view, 'selected')).toBeNull();
  });

  it('选另一个远处交互点重新开始接近，死亡时立即关闭', () => {
    const s = setup(); s.view.select(-100); s.update();
    s.view.select(-101); s.update();
    expect(s.prompt.hidden).toBe(false);
    expect(s.action.disabled).toBe(true);
    s.update(0, true);
    expect(s.prompt.hidden).toBe(true);
  });
});

describe('点火、休息和开箱只在服务器确认站定后开放', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['hearth', '点火'], ['hearth', '休息'], ['campfire', '休息'], ['chest', '开启'],
  ] as const)('%s %s 不用旧快照、移动快照或预测停步放行，确认后仍须手动点击', (kind, action) => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const s = setup(kind), { local, view, object } = s;
    const ignite = action === '点火';
    const button = ignite ? view['ignite'] : s.action;
    const click = () => s.activate(ignite ? 'light' : undefined);
    if (kind === 'hearth') {
      Object.assign(view, { bag: readBag({ firewood: 2 }) });
      if (!ignite) view['states'].set(object.id, { id: object.id, phase: 'cooldown', generation: 1, until: 600_000 });
    }
    const { x, z } = object.at;
    local.place(x + 1.4, z);
    local.onServerState(local.x, z, false, 990);
    s.move.mockImplementation((tx, tz) => local.requestMove(tx, tz));
    const frame = () => view.update(local.x, local.z, 1000, .016, false, 'stonewatch', false, local.hasMovement);
    view.select(-100);
    frame();
    expect(button.disabled).toBe(true);
    click();
    clock.mockReturnValue(1250);
    local.update(.25, 1250);
    expect(local.hasMovement).toBe(false);
    frame();
    expect(button.disabled).toBe(true);
    local.onServerState(x + .02, z, true, 1240);
    frame();
    expect(button.disabled).toBe(true);
    expect(view['hint'].textContent).toBe('正在确认站位…');
    click();
    local.onServerState(x, z, false, 1300);
    frame(); frame();
    expect(button.disabled).toBe(false);
    expect(s.send).not.toHaveBeenCalled();
    // 按钮绘制和点击之间可能又收到移动快照。
    local.onServerState(x, z, true, 1400);
    click();
    expect(s.send).not.toHaveBeenCalled();
    local.onServerState(x, z, false, 1500);
    frame();
    click(); click();
    expect(s.send).toHaveBeenCalledExactlyOnceWith(ignite
      ? { t: 'campAction', action: 'light', id: object.id, requestId: 1 }
      : { t: 'interact', id: object.id });
    view.error('busy');
    frame(); frame();
    expect(s.send).toHaveBeenCalledOnce();
  });

  it('短距离走近时，途中收到的起点站定快照不能提前放行', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const s = setup('campfire'), { local, view } = s;
    const { x, z } = s.object.at;
    local.place(x + 1, z);
    s.move.mockImplementation((tx, tz) => local.requestMove(tx, tz));
    const frame = () => view.update(local.x, local.z, 1000, .016, false, 'stonewatch', false, local.hasMovement);
    view.select(-100);
    clock.mockReturnValue(1100);
    local.update(.1, 1100);
    local.onServerState(x + 1, z, false, 1030);
    frame();
    clock.mockReturnValue(1200);
    local.update(.1, 1200);
    frame();
    expect(local.hasMovement).toBe(false);
    expect(s.action.disabled).toBe(true);
    expect(view['hint'].textContent).toBe('正在确认站位…');
    view.cancelApproach();
    local.onServerState(x, z, false, 1200);
    frame();
    expect(s.prompt.hidden).toBe(true);
    expect(s.send).not.toHaveBeenCalled();
  });

  it('大地图导航至营火后在普通交互距离内可休息，无需走到劈柴落脚点', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const s = setup('hearth');
    s.view['states'].set(s.object.id, { id: s.object.id, phase: 'cooldown', generation: 1, until: 600_000 });
    s.update(CLIENT_INTERACTION_RANGE);
    clock.mockReturnValue(1010);
    s.view.selectMine(s.object.id);
    s.view.update(s.local.x, s.local.z, 1010, .016, false, 'stonewatch', false);
    expect(s.action.disabled).toBe(true);
    s.update(CLIENT_INTERACTION_RANGE);
    expect(s.action.disabled).toBe(false);
    expect(s.move).not.toHaveBeenCalled();
    expect(s.send).not.toHaveBeenCalled();
    s.activate();
    expect(s.send).toHaveBeenCalledExactlyOnceWith({ t: 'interact', id: s.object.id });
  });

  it.each(['hearth', 'campfire', 'chest', 'forge'] as const)('中途选敌撤销 %s 操作条，迟到的站定快照不会重新打开', kind => {
    const s = setup(kind);
    s.view.select(-100);
    s.update(2.8, false, true);
    expect(s.prompt.hidden).toBe(false);
    s.view.cancelApproach();
    s.update(2.8); s.update();
    expect(s.prompt.hidden).toBe(true);
    expect(s.view.busy).toBe(false);
    expect(s.send).not.toHaveBeenCalled();
  });

  it.each(['resting', 'opening', 'settling'] as const)('发出请求后及 %s 期间由服务器决定是否中断', phase => {
    const s = setup(phase === 'resting' ? 'campfire' : 'chest');
    s.view.select(-100); s.update(); s.activate();
    s.view.cancelApproach();
    expect(s.prompt.hidden).toBe(false);
    expect(s.view.busy).toBe(true);
    s.view.receive({ objectId: s.object.id, phase, until: 4000 });
    s.view.cancelApproach();
    s.update();
    expect(s.prompt.hidden).toBe(false);
    expect(s.view.busy).toBe(true);
    expect(s.send).toHaveBeenCalledOnce();
  });

  it('旧宝箱仍在结算时，选敌也能关闭另一个目的地的操作条', () => {
    const s = setup();
    s.view.select(-100); s.update(); s.activate();
    s.view.receive({ objectId: s.object.id, phase: 'settling', until: 0 });
    s.view.select(-101); s.update(0, false, true);
    s.view.cancelApproach();
    expect(s.prompt.hidden).toBe(true);
    expect(s.view.busy).toBe(true);
    s.view.receive(null); s.update();
    expect(s.view.busy).toBe(false);
    expect(s.prompt.hidden).toBe(true);
    expect(s.send).toHaveBeenCalledExactlyOnceWith({ t: 'interact', id: s.object.id });
  });
});

describe('手动操作取消旧场景对话框', () => {
  function gameSetup() {
    const s = setup();
    const game: Game = Object.create(Game.prototype);
    const requestMove = vi.fn(() => true), pickAt = vi.fn(() => 7), selectTarget = vi.fn(), visitMerchant = vi.fn();
    Object.assign(game, {
      relics: { interrupt: vi.fn(), select: vi.fn(() => false) }, interactions: s.view, selfView: {}, selfDead: false, requestMove, pickAt, selectTarget, visitMerchant,
      quest: { interrupt: vi.fn(), select: vi.fn(() => false) }, merchants: [], warehouses: [],
      headingToShop: null, headingToWarehouse: null,
      drops: new Map(), remotes: new Map([[7, {}]]),
    });
    const call = (method: string, ...args: unknown[]) => Reflect.apply(Reflect.get(game, method), game, args);
    s.view.select(-100); s.update(20);
    return { ...s, game, call, requestMove, pickAt, selectTarget, visitMerchant };
  }

  it('尚未抵达时点地面改道也关闭提示，并正常发起新移动', () => {
    const s = gameSetup(); s.call('onMoveInput', 50, 60);
    expect(s.prompt.hidden).toBe(true);
    expect(s.requestMove).toHaveBeenCalledWith(50, 60);
    expect(s.send).not.toHaveBeenCalled();
  });

  it('选择怪物清掉宝箱提示，并保留原有的选敌入口', () => {
    const s = gameSetup(); s.call('onPick', 100, 100);
    expect(s.prompt.hidden).toBe(true);
    expect(s.selectTarget).toHaveBeenCalledWith(7, {}, false);
  });

  it('选择商人清掉宝箱提示，选择另一个宝箱则保留新的提示', () => {
    const s = gameSetup(), merchant = { id: -1 };
    Reflect.set(s.game, 'merchants', [merchant]); s.pickAt.mockReturnValue(-1);
    s.call('onPick', 100, 100);
    expect(s.prompt.hidden).toBe(true);
    expect(s.visitMerchant).toHaveBeenCalledWith(merchant);
    s.pickAt.mockReturnValue(-101); s.call('onPick', 100, 100);
    expect(s.prompt.hidden).toBe(false);
    expect(s.move).toHaveBeenLastCalledWith(30, 20);
  });

  it('左键点商人或场景交互点走点选入口，不进入攻击分支', () => {
    const s = gameSetup(), merchant = { id: -1 };
    Reflect.set(s.game, 'merchants', [merchant]);
    s.pickAt.mockReturnValue(-1);
    expect(s.call('onAttackPick', 100, 100)).toBe(false);
    expect(s.visitMerchant).toHaveBeenCalledWith(merchant);
    expect(s.selectTarget).not.toHaveBeenCalled();

    s.pickAt.mockReturnValue(-101);
    expect(s.call('onAttackPick', 100, 100)).toBe(false);
    expect(s.move).toHaveBeenLastCalledWith(30, 20);
    expect(s.selectTarget).not.toHaveBeenCalled();
  });

  it('左键点地上物品沿用拾取导航，不向原目标空挥', () => {
    const s = gameSetup(), onMoveInput = vi.fn();
    Reflect.set(s.game, 'selectedId', 7);
    Reflect.set(s.game, 'drops', new Map([[8, { x: 50, z: 60 }]]));
    Reflect.set(s.game, 'onMoveInput', onMoveInput);
    s.pickAt.mockReturnValue(8);
    expect(s.call('onAttackPick', 100, 100)).toBe(false);
    expect(onMoveInput).toHaveBeenCalledWith(50, 60);
    expect(s.selectTarget).not.toHaveBeenCalled();
  });

  it('左键点剧情 NPC 或物资箱沿用对应交互入口', () => {
    const s = gameSetup();
    const questSelect = vi.fn(() => true), relicSelect = vi.fn(() => true);
    Reflect.set(s.game, 'quest', { interrupt: vi.fn(), select: questSelect });
    s.pickAt.mockReturnValue(-301);
    expect(s.call('onAttackPick', 100, 100)).toBe(false);
    expect(questSelect).toHaveBeenCalledWith(-301);

    Reflect.set(s.game, 'relics', { interrupt: vi.fn(), select: relicSelect });
    s.pickAt.mockReturnValue(-302);
    expect(s.call('onAttackPick', 100, 100)).toBe(false);
    expect(relicSelect).toHaveBeenCalledWith(-302);
    expect(s.selectTarget).not.toHaveBeenCalled();
  });
});

it('走到落脚点前不发起采集，地图导航后的确认按钮会先走到位，手动取消后不续发', () => {
  const {view,object,update,activate,move,send} = setup('mine');
  object.mine='normal';
  update(1.2);
  view.select(-100,false);
  activate();
  expect(move).toHaveBeenCalledWith(object.at.x,object.at.z);
  update(.3, false, true);
  expect(send).not.toHaveBeenCalled();
  view.close();
  update(.01);
  expect(send).not.toHaveBeenCalled();
  view.select(-100,true);
  update(.01);
  update(0);
  expect(send).toHaveBeenCalledExactlyOnceWith({t:'interact',id:object.id});
});

describe('采集等本人站定快照', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['mine', 'timber', 'hearth'] as const)('%s 预测到位后拒绝旧快照、移动和超距，确认后恰好提交一次', kind => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const s = setup(kind), { local } = s;
    if (kind === 'mine') s.object.mine = 'normal';
    const { x, z } = s.object.at;
    local.place(x + 1.4, z);
    Object.assign(s.view, { bag: readBag({ wood_log: 1 }) });
    s.move.mockImplementation((tx, tz) => local.requestMove(tx, tz));
    const frame = () => s.view.update(local.x, local.z, 1000, .016, false, 'stonewatch', false, local.hasMovement);
    frame();
    s.view.select(-100, kind !== 'hearth');
    if (kind === 'hearth') s.activate('split');
    expect(s.move).toHaveBeenCalledExactlyOnceWith(x, z);
    for (let i = 1; i <= 18; i++) {
      clock.mockReturnValue(1000 + i * 1000 / 60);
      local.update(1 / 60, performance.now());
      frame();
    }
    expect(local.hasMovement).toBe(false);
    expect(s.view.busy).toBe(true);
    expect(s.view['hint'].textContent).toBe('正在确认站位…');
    s.view.select(-100);
    local.onServerState(x, z, false, 999); frame();
    local.onServerState(x, z, true, 1100); frame();
    local.onServerState(x + .12, z, false, 1200); frame();
    expect(s.send).not.toHaveBeenCalled();
    expect(kind === 'hearth' ? s.view['split'].disabled : s.action.disabled).toBe(true);
    s.activate(kind === 'hearth' ? 'split' : undefined);
    expect(s.move).toHaveBeenCalledOnce();
    local.onServerState(x, z + .01, false, 1300);
    frame(); frame();
    expect(s.send).toHaveBeenCalledExactlyOnceWith(kind === 'hearth'
      ? { t: 'campAction', action: 'split', id: s.object.id, requestId: 1 }
      : { t: 'interact', id: s.object.id });
  });

  it('预测已到位但本人快照仍偏离时，重新选择会重走最后一段', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const s = setup('timber');
    const { x, z } = s.object.at;
    s.update();
    s.view.select(-100);
    expect(s.move).not.toHaveBeenCalled();
    const frame = () => s.view.update(x, z, 1000, .016, false, 'stonewatch', false);
    s.local.onServerState(x + .15, z, false, 1050);
    clock.mockReturnValue(1100);
    frame();
    clock.mockReturnValue(4100);
    frame();
    expect(s.send).not.toHaveBeenCalled();
    expect(s.view.busy).toBe(false);
    s.view.select(-100);
    expect(s.move).toHaveBeenCalledExactlyOnceWith(x, z);
    frame();
    expect(s.send).not.toHaveBeenCalled();
    s.local.onServerState(x, z, false, 4200);
    frame();
    expect(s.send).toHaveBeenCalledExactlyOnceWith({t:'interact', id:s.object.id});
  });

  it('等待从本地停步起算，超时撤销且迟到的确认不能复活旧意图', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const s = setup('timber');
    const stance = vi.spyOn(s.local, 'atWorkStance').mockReturnValue(false);
    s.view.select(-100);
    clock.mockReturnValue(12_000);
    s.update(1, false, true);
    s.update();
    expect(s.view.busy).toBe(true);
    clock.mockReturnValue(15_000);
    s.update();
    expect(s.view.busy).toBe(false);
    expect(s.prompt.hidden).toBe(true);
    expect(s.view.notify).toHaveBeenCalledOnce();
    stance.mockReturnValue(true);
    s.update();
    expect(s.send).not.toHaveBeenCalled();
  });

  it.each(['拒绝移动', '提前停下', '切换战斗', '死亡'] as const)('%s 时释放采集等待，不会再抢回目标', reason => {
    const s = setup('timber');
    s.update(1.4);
    s.move.mockReturnValue(reason !== '拒绝移动');
    s.view.select(-100);
    if (reason === '提前停下') s.update(.3);
    if (reason === '切换战斗') s.view.cancelApproach();
    if (reason === '死亡') s.update(0, true);
    expect(s.view.busy).toBe(false);
    expect(s.prompt.hidden).toBe(true);
    s.update();
    expect(s.send).not.toHaveBeenCalled();
  });

  it('已站定不重发移动，服务端拒绝后不自动重试，再次确认开工立即清除旧错误', () => {
    const s = setup('timber');
    s.update();
    s.view.select(-100);
    s.update();
    s.view.error('busy');
    s.update(); s.update();
    expect(s.view['hint'].textContent).toContain('请站定');
    expect(s.send).toHaveBeenCalledOnce();
    s.activate();
    s.update();
    expect(s.move).not.toHaveBeenCalled();
    expect(s.send).toHaveBeenCalledTimes(2);
    s.view.receive({objectId: s.object.id, phase: 'chopping', until: 5000});
    s.view.cancelApproach();
    s.update();
    expect(s.view['hint'].textContent).toContain('正在伐木');
    expect(s.view.busy).toBe(true);
  });

  it('等待站定期间树被别人占用时放弃原采集，不在恢复后补发', () => {
    const s = setup('timber');
    s.view.select(-100);
    s.view.forest([{id:s.object.id,phase:'opening',until:4500,generation:0}]);
    s.update();
    expect(s.view.busy).toBe(false);
    s.view.forest([{id:s.object.id,phase:'ready',until:0,generation:0}]);
    s.update();
    expect(s.send).not.toHaveBeenCalled();
  });
});

it('四声落镐由时钟排程，进入视野从下一击开始，取消和离场撤销待播声', () => {
  vi.useFakeTimers();
  try {
    const track = new StrikeSounds(), cue = vi.fn(), cancel = vi.fn();
    track.start(11,0,4000,cue,cancel);
    expect(cue.mock.calls[0][0]).toBeCloseTo(.82);
    vi.advanceTimersByTime(5000);
    expect(cue).toHaveBeenCalledTimes(4);
    expect(cue.mock.calls.map(([,beat])=>beat)).toEqual([0,1,2,3]);
    cue.mockClear();
    track.start(12,2500,4000,cue,cancel);
    expect(cue.mock.calls[0][0]).toBeCloseTo(.32);
    track.stop(12);
    expect(cancel).toHaveBeenCalledOnce();
    track.start(13,2500,4000,cue,cancel);
    track.clear();
    vi.advanceTimersByTime(3000);
    expect(cue).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('本人四声在同一帧预排，长帧不会漏拍，迟到的姿势不追补过去的两击', () => {
  vi.useFakeTimers();
  try {
    const track = new StrikeSounds(), cue = vi.fn(), cancel = vi.fn();
    track.start(15,0,4000,cue,cancel,true);
    expect(cue.mock.calls.map(([d])=>Math.round(d*1000))).toEqual([820,1820,2820,3820]);
    vi.advanceTimersByTime(2800);
    expect(cue).toHaveBeenCalledTimes(4);
    cue.mockClear();
    track.start(15,2500,4000,cue,cancel,true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(cue.mock.calls.map(([d,i])=>[Math.round(d*1000),i])).toEqual([[320,2],[1320,3]]);
    track.clear();
    vi.advanceTimersByTime(3000);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(cue).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('进场直接恢复树桩和已燃营火，首次同步、重复广播和后台均不补播倒树', () => {
  const { view,object,cue } = setup('timber');
  const [tree,hearth] = view.targets;
  const fell = vi.fn(), hit = vi.fn();
  object.treeHeight=5;
  Object.assign(hearth.object,{kind:'hearth'});
  Object.assign(tree,{tree:{fell},marker:{visible:true}});
  Object.assign(hearth,{marker:{visible:true}});
  Object.assign(view,{states:new Map(),fragments:{hit}});
  const changed = (generation:number) => [tree,hearth].map(t => ({
    id:t.object.id,phase:'cooldown' as const,generation,until:600_000,
  }));
  const visible={hidden:false};
  vi.stubGlobal('document',visible);
  try {
    view.forest(changed(1));
    expect(view.burning.has(hearth.object.id)).toBe(true);
    expect(cue).not.toHaveBeenCalled();
    expect(fell).not.toHaveBeenCalled();
    view.forest(changed(1).map(s => ({...s,phase:'ready',until:0})));
    expect(view.burning.has(hearth.object.id)).toBe(false);
    view.forest(changed(2));
    view.forest(changed(2));
    visible.hidden=true;
    view.forest(changed(3));
    visible.hidden=false;
    view.forest(changed(3));
    expect(fell).toHaveBeenCalledOnce();
    expect(hit).toHaveBeenCalledOnce();
    expect(cue.mock.calls.map(([id]) => id)).toEqual(['treeFall','campfire']);
    expect(view.burning.has(hearth.object.id)).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});

it('劳动中断后即使模型已经离场，也会撤销本人预排的全部击打声', () => {
  vi.useFakeTimers();
  try {
    const game:Game=Object.create(Game.prototype);
    const playAt=vi.fn(), cancel=vi.fn(), view={setWork:vi.fn()};
    Object.assign(game,{
      selfId:11,playAt,sound:{cancel},net:{serverNow:()=>100},strikeSounds:new StrikeSounds(),
      interactions:{workSite:()=>({point:{x:1,z:3},sound:'chopWood'})},
    });
    Reflect.apply(game['applyWork'],game,[11,view,{objectId:'timber_pine_a',startedAt:100,tool:'axe'}]);
    expect(playAt).toHaveBeenCalledTimes(4);
    const groups=playAt.mock.calls.map(call=>call[4]);
    game['applyWork'](11,null,null);
    vi.advanceTimersByTime(4100);
    expect(cancel.mock.calls.map(([group])=>group)).toEqual(groups);
    expect(new Set(groups).size).toBe(4);
    expect(playAt).toHaveBeenCalledTimes(4);
  } finally { vi.useRealTimers(); }
});
