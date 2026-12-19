import { groundFor } from './world-extension/ground';
import { Biome, REGEN_DELAY_MS, Terrain, villageAt } from '@mmo/shared';
import type { BossStatus, GameMap, Point, Village, SkillHitFx, MageSpell } from '@mmo/shared';
import cues from './assets/audio/cues.json';
import type { SoundId } from './synth';

export type Cue = keyof typeof cues.sfx | keyof typeof cues.events | SoundId;
export const SONGS = cues.songs;
export type Theme = keyof typeof SONGS;
export type Ambience = 'night' | 'wind' | 'forest' | 'birds' | 'river' | 'fire' | 'waste' | 'rift';
export interface Soundscape {
  theme: Theme;
  rhythm?: 'pursuit' | 'fury';
  backdrop?: Ambience;
  nearby?: Ambience;
}
export const TITLE: Soundscape = { theme: 'title' };

export function meleeCue(armed: boolean): 'slash' | 'punch' {
  return armed ? 'slash' : 'punch';
}

export const SPELL_CUES = {
  fireBolt: 'fireCast', frostBolt: 'iceCast', arcaneShield: 'shield', arcaneBurst: 'burst', manaFlow: 'shield', starfall: 'burst',
} as const satisfies Record<MageSpell, Cue>;

export function rangedImpactCue(fx: SkillHitFx | undefined, staffBolt: boolean): Cue | null {
  if (fx?.guarded || fx?.set === 'block') return 'block';
  if (fx?.absorbed) return 'absorb';
  if (fx?.chargedStrike) return 'heavy';
  if (fx?.spell === 'fireBolt') return 'fireHit';
  if (fx?.spell === 'frostBolt') return 'iceHit';
  if (fx?.spell === 'arcaneBurst') return 'burstHit';
  return staffBolt ? 'spellImpact' : null;
}

export function stepCue(map: GameMap, x: number, z: number, boots: boolean): Cue {
  if (map.space) {
    const surface = groundFor(map.space).sample(x, z);
    const material = surface === 'wood' ? 'Wood' : surface === 'stone' ? 'Stone' :
      surface === 'wet' || surface === 'water' ? 'Wet' : 'Grass';
    return `${boots ? 'step' : 'bare'}${material}`;
  }
  const terrain = map.terrain[Math.floor(z)*map.size + Math.floor(x)];
  const material = terrain === Terrain.Bridge
    ? map.bridges.find(b => x >= b.x && x < b.x+b.w && z >= b.z && z < b.z+b.d)?.style === 'timber' ? 'Wood' : 'Stone'
    : terrain === Terrain.Stone || terrain === Terrain.Village ? 'Stone'
    : terrain === Terrain.Bank || terrain === Terrain.Water ? 'Wet'
    : terrain === Terrain.Road ? 'Dirt' : 'Grass';
  return `${boots ? 'step' : 'bare'}${material}`;
}

function near(a: Point, b: Point, radius: number) {
  return (a.x-b.x)**2 + (a.z-b.z)**2 < radius**2;
}

/** 地貌每 250ms 采一次。村界与敌我无关，木桥和石桥上也能听见水声。 */
export function region(map: GameMap, villages: Village[], at: Point, burning?:ReadonlySet<string>, night = false): Soundscape {
  const x = Math.floor(at.x), z = Math.floor(at.z);
  const biome = map.expansion?.biomes[z*map.size+x];
  const land = map.terrain[z*map.size+x];
  const village = villageAt(villages, x, z);
  const rift = biome === Biome.Rift || map.landmarks.some(l => l.kind === 'ruins' && near(l,at,24));
  const barren = biome === Biome.Waste || map.expansion?.outposts.some(p => near(p,at,19));
  const woods = land === Terrain.Forest || biome === Biome.Pine || biome === Biome.Grove;
  const theme = village?.faction ?? (rift || barren ? 'ruins' : 'valley');
  const daylight = village ? 'birds' : rift ? 'rift' : barren || biome === Biome.Mountain ||
    biome === Biome.Canyon ? 'waste' : woods ? 'forest' : 'wind';
  // 仅替换白天的鸟鸣、林地和风声。水声与柴火独立叠加，荒地和裂隙保留各自的地貌声音。
  const backdrop = night && daylight !== 'rift' && daylight !== 'waste' ? 'night' : daylight;
  const fire = map.sites?.objects.some(o => (o.kind === 'campfire' || burning?.has(o.id)) && near(o,at,10));
  let water = village?.faction === 'tidebound' || land === Terrain.Bridge || land === Terrain.Bank;
  for (let row = Math.max(z-6,0); !water && row <= Math.min(z+6,map.size-1); row++) {
    const start = row*map.size;
    for (let col = Math.max(x-6,0); col <= Math.min(x+6,map.size-1); col++) {
      if (map.terrain[start+col] === Terrain.Water) { water = true; break; }
    }
  }
  return { theme, backdrop, nearby: fire ? 'fire' : water ? 'river' : undefined };
}

/** 仅用于本地听感。一次命中或只锁定目标不会启动战鼓，双手斧姿态也不代表全职业交战。 */
export class ValleyAudio {
  private lastHit = -Infinity;
  private firstHit = -Infinity;
  private lastPvp = -Infinity;
  private lastDragon = -Infinity;
  private theme?: Theme;
  private candidate?: Theme;
  private changed = 0;
  private boss = false;
  private seen = new Set<string>();
  private first = true;
  private nextCheck = 0;
  private lastForge = -Infinity;

  constructor(private readonly map: GameMap, private readonly villages: Village[], private readonly dragon: Point,
    private readonly soundscape?: (at: Point) => Soundscape) {}

  hit(now: number, pvp: boolean, dragon: boolean): void {
    if (now-this.lastHit >= REGEN_DELAY_MS) this.firstHit = now;
    this.lastHit = now;
    if (pvp) this.lastPvp = now;
    if (dragon) this.lastDragon = now;
  }

  resetBattle(): void {
    this.lastHit = this.firstHit = this.lastPvp = this.lastDragon = -Infinity;
    this.boss = false;
    this.nextCheck = 0;
  }

  bossEnded(status: BossStatus, play: (cue: Cue) => void): void {
    if (!this.boss) return;
    if (status.phase === 'settling') play('victory');
    this.resetBattle();
  }

  update(now: number, at: Point, status: BossStatus | null, serverTime: number,
    play: (cue: Cue) => void, burning?:ReadonlySet<string>, night = false): Soundscape | undefined {
    if (now < this.nextCheck) return;
    this.nextCheck = now+250;
    const area = this.soundscape?.(at) ?? region(this.map,this.villages,at,burning,night);
    if (!this.theme) this.theme = area.theme;
    if (this.candidate !== area.theme) { this.candidate = area.theme; this.changed = now; }
    if (now-this.changed >= 2000) this.theme = area.theme;
    const battle = status?.phase === 'alive' && status.enrageAt !== undefined &&
      (near(at,this.dragon,30) || now-this.lastDragon < REGEN_DELAY_MS);
    if (battle && !this.boss) play('roar');
    if (status && status.phase !== 'alive') this.bossEnded(status,play);
    this.boss = battle;
    if (battle) return { ...area, theme: 'dragon', rhythm: status.enrageAt! <= serverTime ? 'fury' : undefined };
    const sustained = this.lastHit-this.firstHit >= 4000 && now-this.lastHit < REGEN_DELAY_MS;
    if (area.theme === 'stonewatch' && now-this.lastForge >= 15000) {
      if (!this.first) play('anvil');
      this.lastForge = now;
    }
    for (const site of this.map.expansion?.discoveries ?? []) {
      if (!this.seen.has(site.name) && near(site,at,7)) {
        this.seen.add(site.name);
        if (!this.first) play('discover');
      }
    }
    this.first = false;
    return { ...area, theme: this.theme, rhythm: sustained ? now-this.lastPvp < REGEN_DELAY_MS ? 'fury' : 'pursuit' : undefined };
  }
}
