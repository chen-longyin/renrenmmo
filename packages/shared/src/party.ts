import type { LootMode } from './loot';
import type { Faction } from './villages';

export const PARTY_SIZE = 4;
export const PARTY_SHARE_RADIUS = 40;
export const PARTY_SHARE_MIN_MS = 30_000;
export const PARTY_XP_BONUS = 0.05;
export const PARTY_XP_BONUS_MAX = 0.15;
export const PARTY_LOOT_PRIORITY_MS = 30_000;
export const PARTY_INVITE_MS = 60_000;
export const PARTY_OFFLINE_GRACE_MS = 90_000;
export const PARTY_RECRUIT_MS = 10 * 60_000;
export const PARTY_RECRUIT_COOLDOWN_MS = 5 * 60_000;
export const PARTY_RECRUIT_NOTE_LIMIT = 40;
export const PARTY_RECRUIT_APPLICANT_LIMIT = 4;

/** 招募备注在协议入口校验，避免超长文本进入服务器状态。 */
export function readPartyRecruitNote(value: unknown): string | null {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u.test(value)) return null;
  const note = value.trim();
  return Array.from(note).length <= PARTY_RECRUIT_NOTE_LIMIT ? note : null;
}

export type PartyActivity = 'trial' | 'elite' | 'weekly' | 'other';
export const PARTY_ACTIVITIES: readonly PartyActivity[] = ['trial', 'elite', 'weekly', 'other'];

export const PARTY_ACTIVITY_NAMES: Record<PartyActivity, string> = {
  trial: '小队试炼',
  elite: '精英怪',
  weekly: '周悬赏',
  other: '其他',
};

export interface PartyMemberState {
  classId?: import('./classes').CharacterClass;
  characterId: number;
  name: string;
  level: number;
  hp: number;
  maxHp: number;
  leader: boolean;
  dead: boolean;
  online: boolean;
}

export interface PartyState {
  partyId: number;
  /** 当前接收者的永久角色编号，用于识别队长和自身成员。 */
  selfCharacterId: number;
  leaderId: number;
  members: PartyMemberState[];
  /** 队伍创建后的毫秒时间戳，只用于显示。 */
  createdAt: number;
  /** 精锐、试炼场和巨龙装备的分配模式；只有队长能改。 */
  lootMode: LootMode;
}

export interface PartyInvitation {
  inviteId: number;
  partyId: number;
  fromName: string;
  fromLevel: number;
  expiresAt: number;
}

export interface PartyRecruitPost {
  postId: number;
  partyId: number;
  leaderName: string;
  leaderLevel: number;
  faction: Faction;
  activity: PartyActivity;
  /** 还差几个人；由队伍空位计算，发布者不能填超过空位的值。 */
  missing: number;
  minLevel: number;
  note: string;
  /** true 表示直接加入；false 表示需要队长审批。 */
  open: boolean;
  createdAt: number;
  expiresAt: number;
}

export interface PartyRecruitApplicant {
  characterId: number;
  name: string;
  level: number;
}

export type PartyErrorReason =
  | 'unavailable'
  | 'alreadyInParty'
  | 'notInParty'
  | 'partyFull'
  | 'notLeader'
  | 'sameFactionOnly'
  | 'inviteExpired'
  | 'inviteBusy'
  | 'targetInParty'
  | 'leaderCannotLeave'
  | 'recruitCooldown'
  | 'recruitExpired'
  | 'recruitFull'
  | 'recruitClosed'
  | 'recruitLevel'
  | 'recruitFaction'
  | 'recruitBusy'
  | 'badText';

/** 队伍招募的筛选条件，客户端只做展示，服务端仍会重新校验。 */
export interface PartyRecruitFilter {
  activity?: PartyActivity;
  minLevel?: number;
}
