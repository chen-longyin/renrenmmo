import { describe, expect, it, vi } from 'vitest';
import { Game } from '../src/game';
import type { MageCast } from '@mmo/shared';

function setup(casting: boolean) {
  const game: Game = Object.create(Game.prototype);
  const cast: MageCast = { id: 7, skill: 'arcaneBurst', start: 0, until: 1200, center: { x: 85, z: 80 } };
  const send = vi.fn(), hideTarget = vi.fn(), dispose = vi.fn();
  const targeting = { targetId: 2, clear() { this.targetId = 0; } };
  Object.assign(game, {
    selfId: 1, selectedId: 2, mageCast: casting ? cast : null, castRequestedUntil: 0,
    castVersions: new Map([[1, 7]]), selfView: { setMageCast: vi.fn() },
    remotes: new Map([[2, { view: { root: {}, dispose } }]]), drops: new Map(),
    net: { send, serverNow: () => 1200 }, targeting, targetSeq: 3,
    local: { display: { preparing: false }, cancelJumpRun: () => false }, input: { cancelAttack: vi.fn() },
    autoAttack: { active: false, finish: vi.fn() },
    sparks: { cancelFor: vi.fn() }, telegraphs: { remove: vi.fn() },
    skillEffects: { remove: vi.fn() }, mageEffects: { remove: vi.fn(), cast: vi.fn() },
    hud: { hideTarget, setCast: vi.fn() }, ring: { hide: vi.fn() },
    portraits: { queue: { bind: vi.fn() } },
  });
  const chase = () => Reflect.apply(Reflect.get(game, 'chaseTarget'), game, [1200]);
  return { game, send, hideTarget, dispose, targeting, chase };
}

describe('地面施法期间的目标离场', () => {
  it('收到权威读条结束通知后才同步清理离场目标，期间立即关闭头像菜单', () => {
    const s = setup(true);
    s.game.handleMessage({ t: 'leave', ids: [2] });
    expect(s.hideTarget).toHaveBeenCalledOnce();
    expect(s.dispose).toHaveBeenCalledOnce();
    s.chase();
    expect(s.send).not.toHaveBeenCalled();
    expect(s.targeting.targetId).toBe(2);
    s.game.handleMessage({ t: 'castState', id: 1, castId: 7, cast: null });
    s.chase();
    expect(s.send.mock.calls).toEqual([[{ t: 'target', id: 0, seq: 4, stopMove: undefined }]]);
    expect(s.targeting.targetId).toBe(0);
    s.chase();
    expect(s.send).toHaveBeenCalledOnce();
  });
  it('未施法时仍立即清理离场目标', () => {
    const s = setup(false);
    s.game.handleMessage({ t: 'leave', ids: [2] });
    expect(s.targeting.targetId).toBe(0);
    expect(s.send).toHaveBeenCalledWith({ t: 'target', id: 0, seq: 4, stopMove: undefined });
  });
});

describe('远程普攻表现', () => {
  it.each([true, false])('根据服务器标识区分星辉弹与枪击，法杖 %s', staff => {
    const game: Game = Object.create(Game.prototype);
    const actor = { root: { position: { x: 10, y: 0, z: 10 } }, height: 2,
      weaponKind: staff ? 'staff' : 'pistol', shoot: vi.fn(), muzzlePosition: vi.fn(), inForeground: true };
    const release = vi.fn(), playAt = vi.fn();
    Object.assign(game, { selfId: 1, net: { serverNow: () => 200 }, mageEffects: { release }, playAt,
      viewOf: (id: number) => id === 1 ? actor : null });
    const shot = { interval: 1000, ...(staff ? { staff: true as const } : {}) };
    const origin = { x: 10, z: 10 };
    game['onHit'](1, 2, 20, { ...shot, origin, target: { x: 10, z: 18 } });
    game['onAttackMiss'](1, { x: 0, z: 1 }, shot);
    expect(actor.shoot).toHaveBeenCalledTimes(2);
    expect(playAt.mock.calls.map(([cue]) => cue)).toEqual(Array(2).fill(staff ? 'spellCast' : 'gunshot'));
    expect(actor.muzzlePosition).toHaveBeenCalledTimes(staff ? 0 : 2);
    if (staff) {
      expect(release).toHaveBeenCalledWith(1, 'star', origin, { x: 10, z: 18 }, 200, true);
      expect(release).toHaveBeenCalledWith(1, 'star', actor.root.position, { x: 10, z: 22 }, 200, true);
    } else expect(release).not.toHaveBeenCalled();
  });
});
