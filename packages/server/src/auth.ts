import { createHash, randomBytes } from 'node:crypto';
import type { Pool, QueryResult } from 'pg';
import {
  isValidPassword,
  isValidUsername,
  normalizeUsername,
  passwordChangeProblem,
  PASSWORD_CHANGE_UNCERTAIN_MESSAGE,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from '@mmo/shared';
import type { ApiError, ApiErrorCode, AuthSuccess } from '@mmo/shared';
import { hashPassword, verifyPassword } from './password';
import { KEY_PREFIX } from './redis';
import type { Redis } from './redis';
import { errorText } from './errors';

/** 会话有效期。每次用令牌进入游戏都会重新计时。 */
const SESSION_TTL_S = 7 * 24 * 3600;
/** 同一个账号在这段时间内最多尝试登录这么多次，成功登录后清零。 */
const MAX_LOGIN_ATTEMPTS = 10;
const LOGIN_ATTEMPT_WINDOW_S = 15 * 60;
const MAX_PASSWORD_ATTEMPTS = 5;

/** 存在 Redis 里的会话内容。 */
export interface Session {
  accountId: number;
  characterId: number;
  name: string;
  authVersion: number;
}

export type AuthResult = ({ ok: true } & AuthSuccess) | ({ ok: false; status: number } & ApiError);
export type PasswordResult = { ok: true } | ({ ok: false; status: number } & ApiError);
type SessionInvalidation = 'password_changed' | 'password_uncertain' | 'account_disabled';
type SessionResolution = { session: Session; disabled: false } | { session: null; disabled: boolean };
interface UncertainAccount {
  recovery: Promise<void> | null;
}

function fail(status: number, error: ApiErrorCode, message: string): { ok: false; status: number } & ApiError {
  return { ok: false, status, error, message };
}

/** Redis 里只存令牌的哈希：即使 Redis 的数据泄露，也拿不到能直接用的令牌。 */
function sessionKey(token: string, prefix: string): string {
  return `${prefix}session:${createHash('sha256').update(token).digest('hex')}`;
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: unknown }).code === '23505';
}

/**
 * 账号注册、登录和会话。
 * 账号存在 PostgreSQL，会话令牌和登录尝试次数存在 Redis。
 */
export class Auth {
  private dummyHash: Promise<string> | null = null;
  private readonly changedVersions = new Map<number, { version: number; reason: SessionInvalidation }>();
  /** 保留最后一次禁用的版本；解禁后仍须拒绝那之前签发的会话。 */
  private readonly lastDisabledVersion = new Map<number, number>();
  private readonly uncertainAccounts = new Map<number, UncertainAccount>();
  onSessionsInvalidated?: (accountId: number) => void;

  constructor(
    private readonly db: Pool,
    private readonly redis: Redis,
    private readonly prefix = KEY_PREFIX,
    private readonly accountPrefix = KEY_PREFIX,
  ) {}

  async register(usernameInput: unknown, password: unknown): Promise<AuthResult> {
    if (typeof usernameInput !== 'string' || typeof password !== 'string') {
      return fail(400, 'bad_request', '请求格式不正确。');
    }
    const username = normalizeUsername(usernameInput);
    if (!isValidUsername(username)) {
      return fail(
        400,
        'invalid_username',
        `账号名需要 ${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} 个字符，只能用文字、数字和下划线。`,
      );
    }
    if (!isValidPassword(password)) {
      return fail(400, 'invalid_password', `密码需要 ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} 位。`);
    }

    const taken = fail(409, 'username_taken', '这个账号名已经被注册了。');
    // 先查一次，名字被占用时不用白算一次密码哈希。并发注册同名账号由唯一索引兜底。
    const existing = await this.db.query('SELECT 1 FROM accounts WHERE lower(username) = lower($1)', [username]);
    if (existing.rows.length > 0) return taken;

    const passwordHash = await hashPassword(password);
    let row: { account_id: number; character_id: number };
    try {
      // 账号和角色在同一条语句里创建，要么都成功要么都不存在。
      const res = await this.db.query<{ account_id: number; character_id: number }>(
        `WITH a AS (
           INSERT INTO accounts (username, password_hash, last_login_at)
           VALUES ($1, $2, now())
           RETURNING id
         )
         INSERT INTO characters (account_id, name)
         SELECT id, $1 FROM a
         RETURNING account_id, id AS character_id`,
        [username, passwordHash],
      );
      row = res.rows[0];
    } catch (err) {
      if (isUniqueViolation(err)) return taken;
      throw err;
    }

    const token = await this.createSession({ accountId: row.account_id, characterId: row.character_id, name: username, authVersion: 0 });
    return { ok: true, token, name: username };
  }

  async login(usernameInput: unknown, password: unknown): Promise<AuthResult> {
    if (typeof usernameInput !== 'string' || typeof password !== 'string') {
      return fail(400, 'bad_request', '请求格式不正确。');
    }
    // 账号不存在和密码错误返回同样的结果，不透露账号是否存在。
    const badCredentials = fail(401, 'bad_credentials', '账号或密码不正确。');
    const username = normalizeUsername(usernameInput);
    if (!isValidUsername(username) || !isValidPassword(password)) return badCredentials;

    // 先计数再校验：并发的大量尝试也只有前几次能真正走到密码校验。
    const attemptsKey = `${this.accountPrefix}login-attempts:${username.toLowerCase()}`;
    const [attempts] = await this.redis
      .multi()
      .incr(attemptsKey)
      .expire(attemptsKey, LOGIN_ATTEMPT_WINDOW_S, 'NX')
      .exec();
    if (Number(attempts) > MAX_LOGIN_ATTEMPTS) {
      return fail(429, 'too_many_attempts', '尝试登录的次数太多，请 15 分钟后再试。');
    }

    const readAccount = () => this.db.query<{ account_id: number; password_hash: string; auth_version: number; disabled_at: Date | null; character_id: number; name: string }>(
      `SELECT a.id AS account_id, a.password_hash, a.auth_version, a.disabled_at, c.id AS character_id, c.name
       FROM accounts a
       JOIN characters c ON c.account_id = a.id
       WHERE lower(a.username) = lower($1)`,
      [username],
    );
    let row = (await readAccount()).rows.at(0);
    if (row && this.uncertainAccounts.has(row.account_id)) {
      await this.recoverSessions(row.account_id);
      // 恢复会提高版本，也可能等到原改密完成，必须重新读取密码与版本再校验。
      row = (await readAccount()).rows.at(0);
    }
    // 账号不存在时也算一次哈希，让两种失败的耗时接近。
    const matches = await verifyPassword(password, row?.password_hash ?? (await this.getDummyHash()));
    if (!row || !matches) return badCredentials;
    if (row.disabled_at) return fail(403, 'account_disabled', '账号已被禁用，请联系管理员。');

    await this.redis.del(attemptsKey);
    // 校验哈希期间可能刚好改密，不能用已经作废的密码签发新版本会话。
    const updated = await this.db.query(
      'UPDATE accounts SET last_login_at = now() WHERE id = $1 AND auth_version = $2 AND password_hash = $3 AND disabled_at IS NULL RETURNING id',
      [row.account_id, row.auth_version, row.password_hash],
    );
    if (updated.rows.length === 0) return badCredentials;
    const session = { accountId: row.account_id, characterId: row.character_id, name: row.name, authVersion: row.auth_version };
    const token = await this.createSession(session);
    if (!this.isSessionCurrent(session)) {
      await this.logout(token);
      return badCredentials;
    }
    return { ok: true, token, name: row.name };
  }

  /** 用令牌取会话，并把有效期重新计时。令牌无效或过期时返回 null。 */
  async resolveSession(token: string): Promise<Session | null> {
    return (await this.resolveSessionForEntry(token)).session;
  }

  /** 进入世界时区分禁用账号与普通失效会话，给浏览器准确的断开提示。 */
  async resolveSessionForEntry(token: string): Promise<SessionResolution> {
    const raw = await this.redis.getEx(sessionKey(token, this.prefix), { type: 'EX', value: SESSION_TTL_S });
    if (raw === null) return { session: null, disabled: false };
    let session: Session;
    try {
      const value = JSON.parse(raw) as Partial<Session>;
      const version = value.authVersion === undefined ? 0 : value.authVersion;
      if (!Number.isSafeInteger(value.accountId) || value.accountId! <= 0 ||
          !Number.isSafeInteger(value.characterId) || value.characterId! <= 0 ||
          typeof value.name !== 'string' || !Number.isSafeInteger(version) || version < 0) return { session: null, disabled: false };
      session = { accountId: value.accountId!, characterId: value.characterId!, name: value.name, authVersion: version };
    } catch {
      // 内容损坏的会话当作无效处理。
      return { session: null, disabled: false };
    }
    await this.recoverSessions(session.accountId);
    const account = await this.db.query<{ auth_version: number; disabled_at: Date | null }>(
      'SELECT auth_version, disabled_at FROM accounts WHERE id = $1', [session.accountId]);
    if (account.rows[0]?.disabled_at) return { session: null, disabled: true };
    if (account.rows[0]?.auth_version !== session.authVersion || !this.isSessionCurrent(session)) return { session: null, disabled: false };
    return { session, disabled: false };
  }

  /** 进入世界的最后一段不能等待 I/O，用本进程已确认的改密版本拦截正在读档的旧连接。 */
  isSessionCurrent(session: Session): boolean {
    return this.sessionInvalidation(session) === null;
  }

  sessionInvalidation(session: Session): SessionInvalidation | null {
    if (session.authVersion <= (this.lastDisabledVersion.get(session.accountId) ?? -1)) return 'account_disabled';
    if (this.uncertainAccounts.has(session.accountId)) return 'password_uncertain';
    const revoked = this.changedVersions.get(session.accountId);
    return revoked && session.authVersion < revoked.version ? revoked.reason : null;
  }

  private rememberVersion(accountId: number, version: number, reason: SessionInvalidation): void {
    // 不同数据库连接的应答可能乱序，迟到的旧版本不能撤销已经生效的失效记录。
    if (version > (this.changedVersions.get(accountId)?.version ?? -1)) {
      this.changedVersions.set(accountId, { version, reason });
    }
  }

  /** 查询仍持有连接的账号，管理员禁用后及时踢下线；不在游戏 tick 内访问数据库。 */
  async syncConnectedSessions(sessions: readonly Session[]): Promise<void> {
    if (!sessions.length) return;
    const ids = [...new Set(sessions.map(session => session.accountId))];
    const result = await this.db.query<{ id: number; auth_version: number; disabled_at: Date | null }>(
      'SELECT id, auth_version, disabled_at FROM accounts WHERE id = ANY($1::int[])', [ids]);
    const accounts = new Map(result.rows.map(row => [row.id, row]));
    const invalid = new Set<number>();
    for (const session of sessions) {
      const account = accounts.get(session.accountId);
      if (!account) {
        this.rememberVersion(session.accountId, session.authVersion + 1, 'password_changed');
        invalid.add(session.accountId);
      } else if (account.disabled_at) {
        this.lastDisabledVersion.set(session.accountId, Math.max(this.lastDisabledVersion.get(session.accountId) ?? -1, account.auth_version));
        this.rememberVersion(session.accountId, account.auth_version, 'account_disabled');
        invalid.add(session.accountId);
      } else if (account.auth_version !== session.authVersion) {
        this.rememberVersion(session.accountId, account.auth_version, 'password_changed');
        invalid.add(session.accountId);
      }
    }
    for (const id of invalid) this.onSessionsInvalidated?.(id);
  }

  private async recoverSessions(accountId: number): Promise<void> {
    const uncertain = this.uncertainAccounts.get(accountId);
    if (!uncertain) return;
    uncertain.recovery ??= this.confirmSessionRevocation(accountId, uncertain)
      .finally(() => { uncertain.recovery = null; });
    await uncertain.recovery;
    // 恢复期间可能又收到另一次写入失败，旧恢复结果不能解除新的进场限制。
    if (this.uncertainAccounts.has(accountId)) throw new Error('账号会话更新尚未确认');
  }

  private async confirmSessionRevocation(accountId: number, uncertain: UncertainAccount): Promise<void> {
    // 单纯查询可能读到仍在执行的改密之前的值。提高版本会与原写入串行：
    // 原改密先完成则撤销它的旧会话；本次先完成则原改密的版本条件不再成立。
    const result = await this.db.query<{ auth_version: number }>(
      'UPDATE accounts SET auth_version = auth_version + 1 WHERE id = $1 RETURNING auth_version', [accountId],
    );
    const row = result.rows[0];
    if (!row) throw new Error('账号会话失效更新未完成');
    this.rememberVersion(accountId, row.auth_version, 'password_uncertain');
    if (this.uncertainAccounts.get(accountId) === uncertain) this.uncertainAccounts.delete(accountId);
  }

  async changePassword(token: string, body: Record<string, unknown>): Promise<PasswordResult> {
    const session = await this.resolveSession(token);
    if (!session) return fail(401, 'invalid_session', '登录已失效，请重新登录。');
    const problem = passwordChangeProblem(body);
    if (problem) return fail(400, 'invalid_password', problem);

    const attemptsKey = `${this.accountPrefix}password-attempts:${session.accountId}`;
    const [attempts] = await this.redis.multi().incr(attemptsKey).expire(attemptsKey, LOGIN_ATTEMPT_WINDOW_S, 'NX').exec();
    if (Number(attempts) > MAX_PASSWORD_ATTEMPTS) return fail(429, 'too_many_attempts', '修改密码尝试过多，请 15 分钟后再试。');
    const res = await this.db.query<{ password_hash: string; auth_version: number; disabled_at: Date | null }>(
      'SELECT password_hash, auth_version, disabled_at FROM accounts WHERE id = $1', [session.accountId],
    );
    const account = res.rows[0];
    if (!account || account.disabled_at || account.auth_version !== session.authVersion || !this.isSessionCurrent(session)) {
      return fail(401, 'invalid_session', '登录已失效，请重新登录。');
    }
    if (!await verifyPassword(body.currentPassword as string, account.password_hash)) {
      return fail(400, 'incorrect_password', '当前密码不正确。');
    }
    const hash = await hashPassword(body.newPassword as string);
    let updated: QueryResult<{ auth_version: number }>;
    try {
      updated = await this.db.query<{ auth_version: number }>(
        `UPDATE accounts SET password_hash = $1, auth_version = auth_version + 1
         WHERE id = $2 AND auth_version = $3 AND password_hash = $4 AND disabled_at IS NULL RETURNING auth_version`,
        [hash, session.accountId, session.authVersion, account.password_hash],
      );
    } catch (err) {
      // 连接中断不能证明 SQL 没有提交。先禁止旧连接操作和进场，再确认会话失效。
      this.uncertainAccounts.set(session.accountId, { recovery: null });
      this.onSessionsInvalidated?.(session.accountId);
      console.error(`[auth] 修改密码结果未确认：${errorText(err)}`);
      try {
        await this.recoverSessions(session.accountId);
      } catch (recoveryError) {
        // 数据库恢复后，下一次登录或会话解析会重试；此期间保持禁止进场。
        console.error(`[auth] 确认会话失效失败：${errorText(recoveryError)}`);
      }
      return fail(503, 'password_uncertain', PASSWORD_CHANGE_UNCERTAIN_MESSAGE);
    }
    if (updated.rows.length === 0) return fail(409, 'password_changed', '账号登录状态已更新，请重新登录。');
    // 不依赖 Redis 删除成功：密码与版本在同一条 SQL 中提交，服务重启后旧令牌也无法使用。
    this.rememberVersion(session.accountId, updated.rows[0].auth_version, 'password_changed');
    this.onSessionsInvalidated?.(session.accountId);
    return { ok: true };
  }

  async logout(token: string): Promise<void> {
    await this.redis.del(sessionKey(token, this.prefix));
  }

  private async createSession(session: Session): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.redis.set(sessionKey(token, this.prefix), JSON.stringify(session), {
      expiration: { type: 'EX', value: SESSION_TTL_S },
    });
    return token;
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
    return this.dummyHash;
  }
}
