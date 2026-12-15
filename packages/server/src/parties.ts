import {
  MAX_LEVEL, PARTY_ACTIVITIES, PARTY_INVITE_MS, PARTY_SHARE_MIN_MS, PARTY_OFFLINE_GRACE_MS,
  PARTY_RECRUIT_APPLICANT_LIMIT, PARTY_RECRUIT_COOLDOWN_MS, PARTY_RECRUIT_MS,
  PARTY_SIZE, LOOT_MODES, readPartyRecruitNote,
} from '@mmo/shared';
import type { ClientMsg, Faction, LootMode, PartyActivity, PartyErrorReason, PartyRecruitApplicant, PartyRecruitPost, PartyState } from '@mmo/shared';
import type { Player } from './entity';

type PartyRequest = Extract<ClientMsg, {
  t: 'partySync' | 'partyCreate' | 'partyInvite' | 'partyReply' | 'partyLeave' | 'partyKick' | 'partyTransfer'
  | 'partyRecruitCreate' | 'partyRecruitCancel' | 'partyRecruitApply' | 'partyRecruitJoin' | 'partyRecruitDecide'
  | 'lootMode';
}>;

interface Member {
  characterId: number;
  name: string;
  level: number;
  joinedAt: number;
  offlineAt: number | null;
}

interface Party {
  id: number;
  leaderId: number;
  createdAt: number;
  members: Member[];
  nextRecruitAt: number;
  recruit: Recruit | null;
  lastStateAt: number;
  /** 精锐、试炼场和巨龙装备的分配模式；建队时默认随机分配。 */
  lootMode: LootMode;
}

interface Invite {
  id: number;
  partyId: number;
  fromCharacterId: number;
  toCharacterId: number;
  expiresAt: number;
}

interface Recruit extends PartyRecruitPost {
  applicants: number[];
  targetSize: number;
}

interface PartyHost {
  player(id: number): Player | undefined;
  playerByCharacter(characterId: number): Player | undefined;
  players(): Iterable<Player>;
}

/** 队伍、邀请和招募板都在线态，不写存档；服务器重启后自然解散。 */
export class Parties {
  private nextPartyId = 1;
  private nextInviteId = 1;
  private nextPostId = 1;
  private readonly parties = new Map<number, Party>();
  private readonly byCharacter = new Map<number, number>();
  private readonly invites = new Map<number, Invite>();
  private readonly outgoing = new Map<number, number>();

  constructor(private readonly host: PartyHost) {}

  /** 登录/重连时把成员从离线状态接回来；没有队伍的角色不做事。 */
  sync(p: Player): void {
    const party = this.partyOf(p.characterId);
    p.conn.send({ t: 'partyState', state: party ? this.state(party, p.characterId) : null });
    if (p.faction && p.trialId === undefined) p.conn.send({ t: 'partyRecruit', posts: this.recruitPosts(p.faction) });
    if (party?.recruit && party.leaderId === p.characterId) {
      p.conn.send({ t: 'partyApplications', postId: party.recruit.postId, applicants: this.applicants(party.recruit) });
    }
  }

  online(p: Player, now: number): void {
    const party = this.partyOf(p.characterId);
    if (!party) return;
    const member = party.members.find(m => m.characterId === p.characterId);
    if (!member) return;
    member.offlineAt = null;
    member.name = p.name;
    member.level = p.level;
    party.lastStateAt = 0;
    this.publish(party, now);
  }

  /** 世界移除玩家时只标记离线，90 秒内重连仍能回到原队。 */
  offline(p: Player, now: number): void {
    this.removeApplicantFromPosts(p.characterId);
    const party = this.partyOf(p.characterId);
    if (!party) return;
    const member = party.members.find(m => m.characterId === p.characterId);
    if (!member || member.offlineAt !== null) return;
    member.offlineAt = now;
    member.name = p.name;
    member.level = p.level;
    this.publish(party, now);
  }

  partyOf(characterId: number): Party | undefined {
    const partyId = this.byCharacter.get(characterId);
    return partyId === undefined ? undefined : this.parties.get(partyId);
  }

  members(characterId: number): readonly Player[] {
    const party = this.partyOf(characterId);
    if (!party) return [];
    return party.members.flatMap(member => {
      const p = this.host.playerByCharacter(member.characterId);
      return p ? [p] : [];
    });
  }

  /** 掉落生成时截取永久角色编号，离队和新入队都不会改变已有拾取资格。 */
  memberCharacterIds(characterId: number): readonly number[] {
    return this.partyOf(characterId)?.members.map(member => member.characterId) ?? [];
  }

  sameParty(a: number, b: number): boolean {
    const party = this.partyOf(a);
    return !!party && party.members.some(m => m.characterId === b);
  }

  /** 两名成员都入队超过 30 秒后，击杀与巡查进度才会共享。 */
  shareReady(a: number, b: number, now: number): boolean {
    const party = this.partyOf(a);
    if (!party || !this.sameParty(a, b)) return false;
    const first = party.members.find(m => m.characterId === a);
    const second = party.members.find(m => m.characterId === b);
    if (!first || !second) return false;
    return now - Math.max(first.joinedAt, second.joinedAt) >= PARTY_SHARE_MIN_MS;
  }

  isLeader(characterId: number): boolean {
    return this.partyOf(characterId)?.leaderId === characterId;
  }

  /** 结算时读取归属队伍的分配模式；没有队伍时返回 null，归属人改按伤害加权抽。 */
  lootModeOf(characterId: number): LootMode | null {
    return this.partyOf(characterId)?.lootMode ?? null;
  }

  request(p: Player, msg: PartyRequest, now: number): void {
    switch (msg.t) {
      case 'partySync': return this.sync(p);
      case 'partyCreate': return this.create(p, now);
      case 'partyInvite': return this.invite(p, msg.targetId, now);
      case 'partyReply': return this.reply(p, msg.inviteId, msg.accept, now);
      case 'partyLeave': return this.leave(p, now);
      case 'partyKick': return this.kick(p, msg.characterId, now);
      case 'partyTransfer': return this.transfer(p, msg.characterId, now);
      case 'partyRecruitCreate': return this.createRecruit(p, msg, now);
      case 'partyRecruitCancel': return this.cancelRecruit(p, now);
      case 'partyRecruitApply': return this.applyRecruit(p, msg.postId, now);
      case 'partyRecruitJoin': return this.joinRecruit(p, msg.postId, now);
      case 'partyRecruitDecide': return this.decideRecruit(p, msg.postId, msg.applicantId, msg.accept, now);
      case 'lootMode': return this.setLootMode(p, msg.mode, now);
    }
  }

  private setLootMode(p: Player, mode: LootMode, now: number): void {
    const party = this.partyOf(p.characterId);
    if (!party) return this.error(p, 'notInParty');
    if (party.leaderId !== p.characterId) return this.error(p, 'notLeader');
    if (!LOOT_MODES.includes(mode)) return this.error(p, 'unavailable');
    if (party.lootMode === mode) return;
    party.lootMode = mode;
    this.notice(party, mode === 'random' ? '掉落分配改为随机分配。' : '掉落分配改为全员拾取。');
    this.publish(party, now);
  }

  private create(p: Player, now: number): void {
    if (!this.available(p)) return this.error(p, 'unavailable');
    if (!p.faction) return this.error(p, 'sameFactionOnly');
    if (this.partyOf(p.characterId)) return this.error(p, 'alreadyInParty');
    this.createParty(p, now);
  }

  tick(now: number): void {
    for (const [id, invite] of this.invites) {
      if (invite.expiresAt <= now) {
        this.invites.delete(id);
        if (this.outgoing.get(invite.fromCharacterId) === id) this.outgoing.delete(invite.fromCharacterId);
      }
    }
    let changed = false;
    for (const party of [...this.parties.values()]) {
      for (const member of [...party.members]) {
        if (member.offlineAt === null || now - member.offlineAt < PARTY_OFFLINE_GRACE_MS) continue;
        if (party.leaderId === member.characterId) {
          const next = this.nextLeader(party, member.characterId);
          if (next) {
            party.leaderId = next.characterId;
            this.notice(party, `${member.name} 离线超过 90 秒，队长已转给 ${next.name}。`);
          }
        }
        this.removeMember(party, member, now);
        changed = true;
      }
      if (party.recruit && party.recruit.expiresAt <= now) {
        this.clearRecruit(party, now);
        changed = true;
      }
      // 队伍面板里的血量和死亡状态不需要每帧同步，2 秒一次足够。
      if (now >= party.lastStateAt + 2_000) {
        party.lastStateAt = now;
        this.publish(party, now);
      }
      if (party.members.length === 0 && this.parties.has(party.id)) this.disband(party, now);
    }
    if (changed) this.broadcastRecruit(now);
  }

  private invite(p: Player, targetId: number, now: number): void {
    if (!this.available(p)) return this.error(p, 'unavailable');
    const target = this.host.player(targetId);
    if (!target || target === p || !this.available(target)) return this.error(p, 'unavailable');
    if (p.faction !== target.faction) return this.error(p, 'sameFactionOnly');
    if (this.partyOf(target.characterId)) return this.error(p, 'targetInParty');
    const party = this.partyOf(p.characterId);
    if (!party) {
      const previous = this.outgoing.get(p.characterId);
      if (previous !== undefined) this.removeInvite(previous);
    } else {
      if (party.leaderId !== p.characterId) return this.error(p, 'notLeader');
      if (party.members.length >= PARTY_SIZE) return this.error(p, 'partyFull');
      const previous = this.outgoing.get(p.characterId);
      if (previous !== undefined && this.invites.has(previous)) return this.error(p, 'inviteBusy');
    }
    const id = this.nextInviteId++;
    const invite: Invite = {
      id,
      partyId: party?.id ?? 0,
      fromCharacterId: p.characterId,
      toCharacterId: target.characterId,
      expiresAt: now + PARTY_INVITE_MS,
    };
    this.invites.set(id, invite);
    this.outgoing.set(p.characterId, id);
    target.conn.send({ t: 'partyInvite', invitation: {
      inviteId: id, partyId: invite.partyId, fromName: p.name, fromLevel: p.level, expiresAt: invite.expiresAt,
    } });
    p.conn.send({ t: 'partyNotice', text: `已向 ${target.name} 发出组队邀请。` });
  }

  private reply(p: Player, inviteId: number, accept: boolean, now: number): void {
    if (!this.available(p)) return this.error(p, 'unavailable');
    const invite = this.invites.get(inviteId);
    if (!invite || invite.toCharacterId !== p.characterId || invite.expiresAt <= now) {
      return this.error(p, 'inviteExpired');
    }
    this.removeInvite(inviteId);
    if (!accept) {
      const from = this.host.playerByCharacter(invite.fromCharacterId);
      from?.conn.send({ t: 'partyNotice', text: `${p.name} 拒绝了组队邀请。` });
      return;
    }
    if (this.partyOf(p.characterId)) return this.error(p, 'alreadyInParty');
    const from = this.host.playerByCharacter(invite.fromCharacterId);
    if (!from || !this.available(from) || from.faction !== p.faction) {
      return this.error(p, 'inviteExpired');
    }
    let party = this.partyOf(from.characterId);
    if (invite.partyId !== 0 && (!party || party.id !== invite.partyId)) return this.error(p, 'inviteExpired');
    if (party) {
      if (party.leaderId !== from.characterId) return this.error(p, 'inviteExpired');
      if (party.members.length >= PARTY_SIZE) return this.error(p, 'partyFull');
    } else {
      party = this.createParty(from, now);
    }
    this.addMember(party, p, now);
    this.notice(party, `${p.name} 加入了队伍。`);
  }

  private leave(p: Player, now: number): void {
    const party = this.partyOf(p.characterId);
    if (!party) return this.error(p, 'notInParty');
    if (party.leaderId === p.characterId && party.members.length > 1) {
      const next = this.nextLeader(party, p.characterId);
      if (next) {
        party.leaderId = next.characterId;
        this.notice(party, `${p.name} 离开了队伍，${next.name} 成为队长。`);
      }
    }
    this.removeMember(party, party.members.find(m => m.characterId === p.characterId)!, now);
  }

  private kick(p: Player, characterId: number, now: number): void {
    const party = this.partyOf(p.characterId);
    if (!party) return this.error(p, 'notInParty');
    if (party.leaderId !== p.characterId) return this.error(p, 'notLeader');
    if (characterId === p.characterId) return this.error(p, 'unavailable');
    const member = party.members.find(m => m.characterId === characterId);
    if (!member) return this.error(p, 'unavailable');
    this.removeMember(party, member, now);
    const target = this.host.playerByCharacter(characterId);
    target?.conn.send({ t: 'partyNotice', text: '你已被队长移出队伍。' });
    target?.conn.send({ t: 'partyState', state: null });
    this.notice(party, `${member.name} 已被移出队伍。`);
  }

  private transfer(p: Player, characterId: number, now: number): void {
    const party = this.partyOf(p.characterId);
    if (!party) return this.error(p, 'notInParty');
    if (party.leaderId !== p.characterId) return this.error(p, 'notLeader');
    if (characterId === p.characterId) return this.error(p, 'unavailable');
    const member = party.members.find(m => m.characterId === characterId);
    const nextLeader = this.host.playerByCharacter(characterId);
    if (!member || member.offlineAt !== null || !nextLeader || nextLeader.disconnectedUntil !== null) {
      return this.error(p, 'unavailable');
    }
    party.leaderId = member.characterId;
    this.notice(party, `${member.name} 成为新的队长。`);
    this.publish(party, now);
    this.updateRecruit(party);
    this.sendApplications(party);
  }

  private createRecruit(p: Player, msg: Extract<PartyRequest, { t: 'partyRecruitCreate' }>, now: number): void {
    const party = this.partyOf(p.characterId);
    if (!party) return this.error(p, 'notInParty');
    if (party.leaderId !== p.characterId) return this.error(p, 'notLeader');
    if (party.recruit) return this.error(p, 'recruitBusy');
    if (now < party.nextRecruitAt) return this.error(p, 'recruitCooldown');
    if (!PARTY_ACTIVITIES.includes(msg.activity)) return this.error(p, 'recruitClosed');
    const capacity = PARTY_SIZE - party.members.length;
    if (capacity <= 0 || msg.missing < 1 || msg.missing > capacity) return this.error(p, 'recruitFull');
    if (!Number.isInteger(msg.minLevel) || msg.minLevel < 1 || msg.minLevel > MAX_LEVEL) return this.error(p, 'recruitLevel');
    if (!p.faction) return this.error(p, 'sameFactionOnly');
    const note = readPartyRecruitNote(msg.note);
    if (note === null) return this.error(p, 'badText');
    const post: Recruit = {
      postId: this.nextPostId++, partyId: party.id, leaderName: p.name, leaderLevel: p.level,
      faction: p.faction, activity: msg.activity as PartyActivity, missing: msg.missing, minLevel: msg.minLevel,
      note, open: msg.open === true, createdAt: now, expiresAt: now + PARTY_RECRUIT_MS, applicants: [],
      targetSize: party.members.length + msg.missing,
    };
    party.recruit = post;
    party.nextRecruitAt = now + PARTY_RECRUIT_COOLDOWN_MS;
    this.broadcastRecruit();
    this.notice(party, '招募已发布到本阵营招募板。');
  }

  private cancelRecruit(p: Player, now: number): void {
    const party = this.partyOf(p.characterId);
    if (!party) return this.error(p, 'notInParty');
    if (party.leaderId !== p.characterId) return this.error(p, 'notLeader');
    if (!party.recruit) return this.error(p, 'recruitExpired');
    this.clearRecruit(party, now);
    this.broadcastRecruit();
  }

  private applyRecruit(p: Player, postId: number, now: number): void {
    const post = this.findRecruit(postId, now);
    if (!post) return this.error(p, 'recruitExpired');
    if (post.faction !== p.faction) return this.error(p, 'recruitFaction');
    if (p.level < post.minLevel) return this.error(p, 'recruitLevel');
    if (this.partyOf(p.characterId)) return this.error(p, 'alreadyInParty');
    if (post.open) return this.joinRecruit(p, postId, now);
    if (this.pruneApplicants(post)) this.sendApplications(this.parties.get(post.partyId)!);
    if (post.applicants.includes(p.characterId)) return this.error(p, 'recruitBusy');
    if (post.applicants.length >= PARTY_RECRUIT_APPLICANT_LIMIT) return this.error(p, 'recruitFull');
    post.applicants.push(p.characterId);
    this.sendApplications(this.parties.get(post.partyId)!);
    p.conn.send({ t: 'partyNotice', text: '已提交入队申请，等待队长审批。' });
  }

  private joinRecruit(p: Player, postId: number, now: number): void {
    const post = this.findRecruit(postId, now);
    if (!post) return this.error(p, 'recruitExpired');
    if (!post.open) return this.error(p, 'recruitClosed');
    if (post.faction !== p.faction) return this.error(p, 'recruitFaction');
    if (p.level < post.minLevel) return this.error(p, 'recruitLevel');
    const party = this.parties.get(post.partyId);
    if (!party || party.members.length >= PARTY_SIZE) return this.error(p, 'recruitFull');
    if (this.partyOf(p.characterId)) return this.error(p, 'alreadyInParty');
    this.addMember(party, p, now);
    this.notice(party, `${p.name} 通过招募板加入了队伍。`);
  }

  private decideRecruit(p: Player, postId: number, applicantId: number, accept: boolean, now: number): void {
    const party = this.partyOf(p.characterId);
    if (!party) return this.error(p, 'notInParty');
    if (party.leaderId !== p.characterId) return this.error(p, 'notLeader');
    const post = party.recruit;
    if (!post || post.postId !== postId || post.expiresAt <= now) return this.error(p, 'recruitExpired');
    if (this.pruneApplicants(post)) this.sendApplications(party);
    if (!post.applicants.includes(applicantId)) return this.error(p, 'recruitExpired');
    post.applicants = post.applicants.filter(id => id !== applicantId);
    this.sendApplications(party);
    if (!accept) {
      const applicant = this.host.playerByCharacter(applicantId);
      applicant?.conn.send({ t: 'partyNotice', text: '队长拒绝了你的入队申请。' });
    } else {
      const applicant = this.host.playerByCharacter(applicantId);
      if (!applicant || applicant.faction !== p.faction || applicant.level < post.minLevel) {
        return this.error(p, 'unavailable');
      }
      if (party.members.length >= PARTY_SIZE) return this.error(p, 'partyFull');
      if (this.partyOf(applicantId)) return this.error(p, 'alreadyInParty');
      this.addMember(party, applicant, now);
      this.notice(party, `${applicant.name} 通过了招募审批。`);
    }
  }

  private addMember(party: Party, p: Player, now: number): void {
    party.members.push({ characterId: p.characterId, name: p.name, level: p.level, joinedAt: now, offlineAt: null });
    this.byCharacter.set(p.characterId, party.id);
    p.partyId = party.id;
    this.removeApplicantFromPosts(p.characterId);
    party.lastStateAt = 0;
    p.conn.send({ t: 'partyState', state: this.state(party, p.characterId) });
    this.publish(party, now);
    this.updateRecruit(party);
    this.sendApplications(party);
  }

  private removeMember(party: Party, member: Member, now: number): void {
    party.members = party.members.filter(m => m.characterId !== member.characterId);
    this.byCharacter.delete(member.characterId);
    const p = this.host.playerByCharacter(member.characterId);
    if (p) p.partyId = undefined;
    p?.conn.send({ t: 'partyState', state: null });
    if (party.members.length === 0) {
      this.disband(party, now);
      return;
    }
    if (party.leaderId === member.characterId) {
      const next = this.nextLeader(party, member.characterId);
      if (next) party.leaderId = next.characterId;
    }
    this.publish(party, now);
    this.updateRecruit(party);
    this.sendApplications(party);
  }

  private nextLeader(party: Party, excluding: number): Member | undefined {
    const online = party.members.find(m => m.characterId !== excluding && m.offlineAt === null);
    return online ?? party.members.find(m => m.characterId !== excluding);
  }

  private createParty(leader: Player, now: number): Party {
    const party: Party = {
      id: this.nextPartyId++, leaderId: leader.characterId, createdAt: now, members: [],
      nextRecruitAt: 0, recruit: null, lastStateAt: 0, lootMode: 'random',
    };
    this.parties.set(party.id, party);
    party.members.push({ characterId: leader.characterId, name: leader.name, level: leader.level, joinedAt: now, offlineAt: null });
    this.byCharacter.set(leader.characterId, party.id);
    leader.partyId = party.id;
    this.removeApplicantFromPosts(leader.characterId);
    leader.conn.send({ t: 'partyState', state: this.state(party, leader.characterId) });
    return party;
  }

  private disband(party: Party, now: number): void {
    for (const member of party.members) {
      this.byCharacter.delete(member.characterId);
      const p = this.host.playerByCharacter(member.characterId);
      if (p) p.partyId = undefined;
      p?.conn.send({ t: 'partyState', state: null });
    }
    if (party.recruit) party.recruit = null;
    this.parties.delete(party.id);
    this.broadcastRecruit(now);
  }

  private publish(party: Party, now: number): void {
    party.lastStateAt = now;
    for (const member of party.members) {
      this.host.playerByCharacter(member.characterId)?.conn.send({
        t: 'partyState', state: this.state(party, member.characterId),
      });
    }
  }

  private state(party: Party, selfCharacterId: number): PartyState {
    return {
      partyId: party.id,
      selfCharacterId,
      leaderId: party.leaderId,
      createdAt: party.createdAt,
      lootMode: party.lootMode,
      members: party.members.map(member => {
        const p = this.host.playerByCharacter(member.characterId);
        return {
          characterId: member.characterId,
          classId: p?.classId,
          name: p?.name ?? member.name,
          level: p?.level ?? member.level,
          hp: p?.hp ?? 0,
          maxHp: p?.maxHp ?? 0,
          leader: member.characterId === party.leaderId,
          dead: p?.dead ?? false,
          online: !!p && p.disconnectedUntil === null,
        };
      }),
    };
  }

  private notice(party: Party, text: string): void {
    for (const member of party.members) {
      this.host.playerByCharacter(member.characterId)?.conn.send({ t: 'partyNotice', text });
    }
  }

  private error(p: Player, reason: PartyErrorReason): void {
    p.conn.send({ t: 'partyError', reason });
  }

  private available(p: Player): boolean {
    return p.disconnectedUntil === null && !p.dead;
  }

  private removeInvite(id: number): void {
    const invite = this.invites.get(id);
    if (!invite) return;
    this.invites.delete(id);
    if (this.outgoing.get(invite.fromCharacterId) === id) this.outgoing.delete(invite.fromCharacterId);
  }

  private findRecruit(postId: number, now: number): Recruit | undefined {
    for (const party of this.parties.values()) {
      if (party.recruit?.postId === postId && party.recruit.expiresAt > now) return party.recruit;
    }
    return undefined;
  }

  private applicants(post: Recruit): PartyRecruitApplicant[] {
    return post.applicants.flatMap(id => {
      const p = this.host.playerByCharacter(id);
      return p ? [{ characterId: p.characterId, name: p.name, level: p.level }] : [];
    });
  }

  private sendApplications(party: Party): void {
    if (!party.recruit) return;
    const leader = this.host.playerByCharacter(party.leaderId);
    if (leader?.disconnectedUntil === null) leader.conn.send({
      t: 'partyApplications', postId: party.recruit.postId, applicants: this.applicants(party.recruit),
    });
  }

  private removeApplicantFromPosts(characterId: number): void {
    for (const party of this.parties.values()) {
      const post = party.recruit;
      if (!post?.applicants.includes(characterId)) continue;
      post.applicants = post.applicants.filter(id => id !== characterId);
      this.sendApplications(party);
    }
  }

  private pruneApplicants(post: Recruit): boolean {
    const count = post.applicants.length;
    post.applicants = post.applicants.filter(id => {
      const player = this.host.playerByCharacter(id);
      return !!player && player.disconnectedUntil === null && !this.partyOf(id) && player.faction === post.faction &&
        player.level >= post.minLevel;
    });
    return post.applicants.length !== count;
  }

  private updateRecruit(party: Party): void {
    const post = party.recruit;
    if (!post) return;
    const missing = post.targetSize - party.members.length;
    if (missing <= 0) {
      this.clearRecruit(party, Date.now());
      this.broadcastRecruit();
      return;
    }
    post.missing = missing;
    const leader = this.host.playerByCharacter(party.leaderId);
    post.leaderName = leader?.name ?? post.leaderName;
    post.leaderLevel = leader?.level ?? post.leaderLevel;
    this.broadcastRecruit();
  }

  private clearRecruit(party: Party, now: number): void {
    void now;
    party.recruit = null;
  }

  private broadcastRecruit(now = Date.now()): void {
    void now;
    for (const p of this.host.players()) {
      if (!p.faction || p.disconnectedUntil !== null || p.trialId !== undefined) continue;
      p.conn.send({ t: 'partyRecruit', posts: this.recruitPosts(p.faction) });
    }
  }

  recruitPosts(faction: Faction): PartyRecruitPost[] {
    return [...this.parties.values()].flatMap(party => party.recruit && party.recruit.faction === faction
      ? [this.publicPost(party.recruit)] : []);
  }

  private publicPost(post: Recruit): PartyRecruitPost {
    const { applicants, targetSize, ...rest } = post;
    void applicants; void targetSize;
    return { ...rest };
  }
}
