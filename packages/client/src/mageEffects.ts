import * as THREE from 'three';
import { MAGE } from '@mmo/shared';
import type { ActiveEffect, MageCast, MageSpell, Point } from '@mmo/shared';
import { SkillParticles } from './skillParticles';
import type { EffectTextureLoader } from './skillParticles';
import type { SkillActor } from './skillEffects';
import { STAFF_FLIGHT_MS, STAFF_RELEASE_MS } from './weaponMotions';

type SpellVisual = MageSpell | 'star';
interface SpellActor extends SkillActor {
  staffTip?(out: THREE.Vector3): boolean;
  staffGuide?(out: THREE.Vector3): boolean;
}

/** 复用 Kenney 贴图和固定批次，法术与状态均由可靠消息驱动。 */
export class MageEffects {
  private readonly batch: SkillParticles;
  private readonly actors = new Map<number, { actor: SpellActor; shield: number; frost: number; cast: MageCast | null }>();
  private readonly releases = Array.from({ length: 32 }, () => ({ owner: 0, until: 0, at: 0, skill: 'fireBolt' as SpellVisual, pendingTip: false, from: new THREE.Vector3(), to: new THREE.Vector3() }));
  private readonly point = new THREE.Vector3();
  constructor(scene: THREE.Scene, loader?: EffectTextureLoader) { this.batch = new SkillParticles(scene, loader); }
  track(id: number, actor: SpellActor, effects: readonly ActiveEffect[]): void {
    this.actors.set(id, { actor, shield: 0, frost: 0, cast: null }); this.set(id, effects, 0);
  }
  set(id: number, effects: readonly ActiveEffect[], now: number): boolean {
    const entry = this.actors.get(id); if (!entry) return false;
    const shield = effects.find(e => e.id === 'arcaneShield')?.until ?? 0;
    const broken = entry.shield > now && !shield;
    entry.shield = shield; entry.frost = effects.find(e => e.id === 'frostSlow')?.until ?? 0;
    return broken;
  }
  cast(id: number, cast: MageCast | null): void { const entry = this.actors.get(id); if (entry) entry.cast = cast; }
  release(id: number, skill: SpellVisual, from: Point, to: Point, now: number, staff = false): void {
    const burst = this.releases.find(b => b.until <= now) ?? this.releases.reduce((a, b) => a.until < b.until ? a : b);
    const pendingTip = staff && (skill === 'star' || skill === 'fireBolt' || skill === 'frostBolt');
    const at = pendingTip ? now + STAFF_RELEASE_MS : now;
    Object.assign(burst, { owner: id, skill, pendingTip, at, until: at + (skill === 'arcaneBurst' ? 700 : 450) });
    burst.from.set(from.x, 1.2, from.z); burst.to.set(to.x, skill === 'arcaneBurst' ? .12 : 1.1, to.z);
  }
  remove(id: number): void { this.actors.delete(id); for (const b of this.releases) if (b.owner === id) b.until = 0; }
  update(now: number, camera: THREE.Camera, selfId: number, selectedId: number, low: boolean): void {
    // 法术光点贴着杖头和掌心，近景时过大的镜头偏移会让光点脱离挂点。
    this.batch.begin(camera, .025);
    let enhanced = 0;
    for (const [id, entry] of this.actors) {
      const { actor, cast, shield, frost } = entry;
      if (!actor.alive || !actor.root.parent || !(cast || shield > now || frost > now)) continue;
      const priority = id === selfId || id === selectedId;
      if (!priority && enhanced++ >= (low ? 6 : 16)) continue;
      if (cast && now < cast.until) {
        this.point.set(cast.center.x, .09, cast.center.z);
        const progress = THREE.MathUtils.clamp((now - cast.start) / (cast.until - cast.start), 0, 1);
        this.batch.quad('circle_03', this.point, MAGE.burstRadius * 2, MAGE.burstRadius * 2, 0xb58cff, .55, 0, true);
        this.batch.quad('magic_02', this.point, MAGE.burstRadius * 2 * progress, MAGE.burstRadius * 2 * progress, 0xddb7ff, .5, -now / 1800, true);
        actor.skillAnchor(this.point);
        this.batch.quad('light_01', this.point, .7, .7, 0xc793ff, .6, now / 700);
        if (actor.staffGuide?.(this.point))
          this.batch.quad('magic_02', this.point, .32 + progress * .24, .32 + progress * .24, 0x88dbff, .8, -now / 350);
      }
      if (shield > now) {
        this.point.copy(actor.root.position); this.point.y += actor.height * .55;
        this.batch.quad('circle_03', this.point, actor.height * 1.1, actor.height * 1.35, 0x9e8cff, .4, now / 2500);
        this.point.copy(actor.root.position); this.point.y += .06;
        this.batch.quad('magic_02', this.point, 1.8, 1.8, 0xb797ff, .35, -now / 2300, true);
      }
      if (frost > now) {
        this.point.copy(actor.root.position); this.point.y += .08;
        this.batch.quad('magic_02', this.point, 1.4, 1.4, 0x83dcff, .45, 0, true);
      }
    }
    let count = 0;
    for (const b of this.releases) {
      if (now >= b.until) continue;
      if (b.pendingTip) {
        // 发射前光点跟随真实杖头，发射后锁定起点，避免跑动把弹道拖弯。
        const actor = this.actors.get(b.owner)?.actor;
        if (actor?.alive && actor.staffTip?.(this.point)) b.from.copy(this.point);
        if (now < b.at) {
          if (++count <= (low ? 10 : 24)) this.batch.quad('light_01', b.from, .48, .48, 0xb6ebff, .8, 0);
          continue;
        }
        b.pendingTip = false;
      }
      if (++count > (low ? 10 : 24)) continue;
      const t = Math.max(0, (now - b.at) / (b.until - b.at));
      const color = b.skill === 'fireBolt' ? 0xff923e : b.skill === 'frostBolt' ? 0x80ddff : b.skill === 'star' ? 0xffe49a : 0xbf96ff;
      if (b.skill === 'arcaneBurst') {
        this.point.copy(b.to);
        this.batch.quad('magic_02', this.point, 6 * (.7 + t * .3), 6 * (.7 + t * .3), color, (1-t) * .8, -t, true);
        this.point.y += .6;
        this.batch.quad('light_01', this.point, 3.5 * (1-t), 3 * (1-t), 0xe6ceff, 1-t);
      } else if (b.skill !== 'arcaneShield') {
        const travel = (now - b.at) / STAFF_FLIGHT_MS;
        this.point.lerpVectors(b.from, b.to, Math.min(1, travel));
        this.batch.quad(b.skill === 'fireBolt' ? 'flame_05' : 'magic_02', this.point, .6 + t * .4, .65 + t * .5, color, 1-t, t * 3);
        for (let i = 1; i <= (low ? 2 : 5); i++) {
          this.point.lerpVectors(b.from, b.to, Math.min(1, Math.max(0, travel - i * .035)));
          this.batch.quad('light_01', this.point, .3, .3, color, (1-t) / (i+1));
        }
      }
    }
    this.batch.end();
  }
  dispose(): void { this.actors.clear(); this.batch.dispose(); }
}
