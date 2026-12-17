import { randomInt } from 'node:crypto';
import { isValidName, normalizeName } from '@mahjong/room';
import {
  DEFAULT_SESSION_TTL_MS,
  createSessionToken,
  hashSessionToken,
  parseCookieValue,
} from './sessionToken';
import { hashPassword, verifyDummyPassword, verifyPassword } from './password';
import { SlidingWindowLimiter } from './rateLimiter';
import type {
  AccountRow,
  CloudHandRecord,
  CloudRecordPage,
  CloudRecordStore,
  SqliteAccountStore,
  SqliteSessionStore,
} from './stores';

export type AccountErrorCode =
  | 'INVALID_REQUEST'
  | 'INVALID_USERNAME'
  | 'WEAK_PASSWORD'
  | 'USERNAME_TAKEN'
  | 'INVALID_CREDENTIALS'
  | 'UNAUTHENTICATED'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'NOT_FOUND';

const ERROR_STATUS: Record<AccountErrorCode, number> = {
  INVALID_REQUEST: 400,
  INVALID_USERNAME: 400,
  WEAK_PASSWORD: 400,
  USERNAME_TAKEN: 409,
  INVALID_CREDENTIALS: 401,
  UNAUTHENTICATED: 401,
  RATE_LIMITED: 429,
  SERVICE_UNAVAILABLE: 503,
  NOT_FOUND: 404,
};

export class AccountError extends Error {
  readonly code: AccountErrorCode;
  readonly status: number;

  constructor(code: AccountErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'AccountError';
    this.code = code;
    this.status = status ?? ERROR_STATUS[code];
  }
}

export interface PublicAccount {
  username: string;
  nickname: string;
  createdAt: string;
}

export interface AccountSessionResult {
  account: PublicAccount;
  token: string;
  expiresAt: string;
}

export interface AccountServiceOptions {
  accountStore: SqliteAccountStore;
  sessionStore: SqliteSessionStore;
  cloudRecordStore: CloudRecordStore;
  now?: () => number;
  sessionTtlMs?: number;
  ipLimiter?: SlidingWindowLimiter;
  loginFailureLimiter?: SlidingWindowLimiter;
  tokenFactory?: () => string;
  nicknameFactory?: () => string;
  hashPassword?: (password: string) => Promise<string>;
  verifyPassword?: (password: string, stored: string) => Promise<boolean>;
  verifyDummyPassword?: (password: string) => Promise<void>;
}

const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,24}$/;
const MAX_RECORD_LIMIT = 50;
const DEFAULT_RECORD_LIMIT = 20;

function defaultNicknameFactory(): string {
  return `牌友${randomInt(0, 1_000_000).toString().padStart(6, '0')}`;
}

export function normalizeAccountUsername(raw: unknown): string {
  if (typeof raw !== 'string' || !USERNAME_PATTERN.test(raw)) {
    throw new AccountError('INVALID_USERNAME', '用户名需为 3–24 位字母、数字或下划线');
  }
  return raw.toLowerCase();
}

export function validateAccountPassword(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AccountError('WEAK_PASSWORD', '密码长度需为 8–64 个字符');
  }
  for (const character of raw) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) {
      throw new AccountError('WEAK_PASSWORD', '密码不能包含控制字符');
    }
  }
  const length = [...raw].length;
  if (length < 8 || length > 64) {
    throw new AccountError('WEAK_PASSWORD', '密码长度需为 8–64 个字符');
  }
  return raw;
}

export function normalizeAccountNickname(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new AccountError('INVALID_REQUEST', '昵称需为 1–16 个字符且不能包含控制字符');
  }
  const normalized = normalizeName(raw);
  if (!isValidName(normalized)) {
    throw new AccountError('INVALID_REQUEST', '昵称需为 1–16 个字符且不能包含控制字符');
  }
  return normalized;
}

function toPublicAccount(row: AccountRow): PublicAccount {
  return {
    username: row.username,
    nickname: row.nickname,
    createdAt: row.createdAt,
  };
}

function isUniqueUsernameError(error: unknown): boolean {
  return (
    error instanceof Error && /UNIQUE constraint failed: accounts\.username/i.test(error.message)
  );
}

export class AccountService {
  private readonly accountStore: SqliteAccountStore;
  private readonly sessionStore: SqliteSessionStore;
  private readonly cloudRecordStore: CloudRecordStore;
  private readonly now: () => number;
  private readonly sessionTtlMs: number;
  private readonly ipLimiter: SlidingWindowLimiter;
  private readonly loginFailureLimiter: SlidingWindowLimiter;
  private readonly tokenFactory: () => string;
  private readonly nicknameFactory: () => string;
  private readonly hashPasswordFn: (password: string) => Promise<string>;
  private readonly verifyPasswordFn: (password: string, stored: string) => Promise<boolean>;
  private readonly verifyDummyPasswordFn: (password: string) => Promise<void>;

  constructor(options: AccountServiceOptions) {
    const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    if (!Number.isInteger(sessionTtlMs) || sessionTtlMs <= 0) {
      throw new RangeError('sessionTtlMs 必须为正整数毫秒');
    }
    this.accountStore = options.accountStore;
    this.sessionStore = options.sessionStore;
    this.cloudRecordStore = options.cloudRecordStore;
    this.now = options.now ?? (() => Date.now());
    this.sessionTtlMs = sessionTtlMs;
    this.tokenFactory = options.tokenFactory ?? createSessionToken;
    this.nicknameFactory = options.nicknameFactory ?? defaultNicknameFactory;
    this.hashPasswordFn = options.hashPassword ?? hashPassword;
    this.verifyPasswordFn = options.verifyPassword ?? verifyPassword;
    this.verifyDummyPasswordFn = options.verifyDummyPassword ?? verifyDummyPassword;
    this.ipLimiter =
      options.ipLimiter ??
      new SlidingWindowLimiter({
        windowMs: 5 * 60 * 1000,
        maxAttempts: 20,
        now: this.now,
      });
    this.loginFailureLimiter =
      options.loginFailureLimiter ??
      new SlidingWindowLimiter({
        windowMs: 15 * 60 * 1000,
        maxAttempts: 5,
        now: this.now,
      });
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private createSession(accountId: number): { token: string; expiresAt: string } {
    const createdAt = this.nowIso();
    const expiresAt = new Date(this.now() + this.sessionTtlMs).toISOString();
    const token = this.tokenFactory();
    this.sessionStore.createSession({
      tokenHash: hashSessionToken(token),
      accountId,
      createdAt,
      expiresAt,
    });
    return { token, expiresAt };
  }

  private findAccountByToken(token: string | null | undefined): AccountRow | null {
    if (typeof token !== 'string' || token.length === 0) return null;
    const tokenHash = hashSessionToken(token);
    const session = this.sessionStore.findSession(tokenHash);
    if (session === null) return null;
    if (Date.parse(session.expiresAt) <= this.now()) {
      this.sessionStore.deleteSession(tokenHash);
      return null;
    }
    const account = this.accountStore.findById(session.accountId);
    if (account === null) {
      this.sessionStore.deleteSession(tokenHash);
      return null;
    }
    return account;
  }

  private requireAccountRow(token: string | null | undefined): AccountRow {
    if (typeof token !== 'string' || token.length === 0) {
      throw new AccountError('UNAUTHENTICATED', '请先登录');
    }
    let account: AccountRow | null;
    try {
      account = this.findAccountByToken(token);
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '账号服务暂时不可用，请稍后重试');
    }
    if (account === null) {
      throw new AccountError('UNAUTHENTICATED', '请先登录');
    }
    return account;
  }

  async register(
    input: { username?: unknown; password?: unknown; nickname?: unknown },
    context: { ip: string },
  ): Promise<AccountSessionResult> {
    if (!this.ipLimiter.consume(`auth:${context.ip}`)) {
      throw new AccountError('RATE_LIMITED', '操作过于频繁，请稍后再试');
    }
    const username = normalizeAccountUsername(input.username);
    const password = validateAccountPassword(input.password);
    const nickname =
      input.nickname === undefined || input.nickname === null
        ? normalizeAccountNickname(this.nicknameFactory())
        : normalizeAccountNickname(input.nickname);
    let existing;
    try {
      existing = this.accountStore.findByUsername(username);
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '账号服务暂时不可用，请稍后重试');
    }
    if (existing !== null) {
      throw new AccountError('USERNAME_TAKEN', '用户名已被使用');
    }
    const passwordHash = await this.hashPasswordFn(password);
    let account: AccountRow;
    try {
      account = this.accountStore.createAccount({
        username,
        passwordHash,
        nickname,
        nowIso: this.nowIso(),
      });
    } catch (error) {
      if (isUniqueUsernameError(error)) {
        throw new AccountError('USERNAME_TAKEN', '用户名已被使用');
      }
      throw new AccountError('SERVICE_UNAVAILABLE', '账号服务暂时不可用，请稍后重试');
    }
    let session: { token: string; expiresAt: string };
    try {
      session = this.createSession(account.id);
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '账号服务暂时不可用，请稍后重试');
    }
    return {
      account: toPublicAccount(account),
      token: session.token,
      expiresAt: session.expiresAt,
    };
  }

  async login(
    input: { username?: unknown; password?: unknown },
    context: { ip: string },
  ): Promise<AccountSessionResult> {
    if (!this.ipLimiter.consume(`auth:${context.ip}`)) {
      throw new AccountError('RATE_LIMITED', '操作过于频繁，请稍后再试');
    }
    if (typeof input.username !== 'string' || typeof input.password !== 'string') {
      throw new AccountError('INVALID_REQUEST', '请求格式不合法');
    }
    const usernameCandidate = input.username.toLowerCase();
    const failureKey = `login:${context.ip}:${usernameCandidate.slice(0, 64)}`;
    if (this.loginFailureLimiter.isBlocked(failureKey)) {
      throw new AccountError('RATE_LIMITED', '登录尝试过于频繁，请稍后再试');
    }
    let account: AccountRow | null = null;
    try {
      if (USERNAME_PATTERN.test(input.username)) {
        account = this.accountStore.findByUsername(input.username.toLowerCase());
      }
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '账号服务暂时不可用，请稍后重试');
    }
    if (account === null) {
      await this.verifyDummyPasswordFn(input.password);
      this.loginFailureLimiter.record(failureKey);
      throw new AccountError('INVALID_CREDENTIALS', '用户名或密码错误');
    }
    const valid = await this.verifyPasswordFn(input.password, account.passwordHash);
    if (!valid) {
      this.loginFailureLimiter.record(failureKey);
      throw new AccountError('INVALID_CREDENTIALS', '用户名或密码错误');
    }
    this.loginFailureLimiter.reset(failureKey);
    let session: { token: string; expiresAt: string };
    try {
      session = this.createSession(account.id);
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '账号服务暂时不可用，请稍后重试');
    }
    return {
      account: toPublicAccount(account),
      token: session.token,
      expiresAt: session.expiresAt,
    };
  }

  logout(token: string | null | undefined): void {
    if (typeof token !== 'string' || token.length === 0) return;
    try {
      this.sessionStore.deleteSession(hashSessionToken(token));
    } catch {
      // 登出清理失败不暴露给调用方；Cookie 仍会被清除
    }
  }

  getMe(token: string | null | undefined): PublicAccount {
    return toPublicAccount(this.requireAccountRow(token));
  }

  updateNickname(token: string | null | undefined, rawNickname: unknown): PublicAccount {
    const account = this.requireAccountRow(token);
    const nickname = normalizeAccountNickname(rawNickname);
    let updated: AccountRow | null;
    try {
      updated = this.accountStore.updateNickname(account.id, nickname, this.nowIso());
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '账号服务暂时不可用，请稍后重试');
    }
    if (updated === null) {
      throw new AccountError('UNAUTHENTICATED', '请先登录');
    }
    return toPublicAccount(updated);
  }

  async changePassword(
    token: string | null | undefined,
    input: { currentPassword?: unknown; newPassword?: unknown },
  ): Promise<void> {
    const account = this.requireAccountRow(token);
    if (typeof input.currentPassword !== 'string' || typeof input.newPassword !== 'string') {
      throw new AccountError('INVALID_REQUEST', '请求格式不合法');
    }
    const newPassword = validateAccountPassword(input.newPassword);
    const valid = await this.verifyPasswordFn(input.currentPassword, account.passwordHash);
    if (!valid) {
      throw new AccountError('INVALID_CREDENTIALS', '当前密码不正确', 400);
    }
    const passwordHash = await this.hashPasswordFn(newPassword);
    try {
      this.accountStore.updatePassword(account.id, passwordHash, this.nowIso());
      this.sessionStore.deleteOtherSessions(account.id, hashSessionToken(token!));
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '账号服务暂时不可用，请稍后重试');
    }
  }

  async deleteAccount(
    token: string | null | undefined,
    input: { password?: unknown },
  ): Promise<void> {
    const account = this.requireAccountRow(token);
    if (typeof input.password !== 'string') {
      throw new AccountError('INVALID_REQUEST', '请求格式不合法');
    }
    const valid = await this.verifyPasswordFn(input.password, account.passwordHash);
    if (!valid) {
      throw new AccountError('INVALID_CREDENTIALS', '密码不正确', 400);
    }
    try {
      this.accountStore.deleteAccount(account.id);
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '账号服务暂时不可用，请稍后重试');
    }
  }

  listRecords(
    token: string | null | undefined,
    query: {
      limit?: string | number | null | undefined;
      cursor?: string | null | undefined;
    },
  ): CloudRecordPage {
    const account = this.requireAccountRow(token);
    let limit = DEFAULT_RECORD_LIMIT;
    if (query.limit !== undefined && query.limit !== null && query.limit !== '') {
      const parsed = typeof query.limit === 'number' ? query.limit : Number(query.limit);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_RECORD_LIMIT) {
        throw new AccountError('INVALID_REQUEST', '分页参数不合法');
      }
      limit = parsed;
    }
    try {
      return this.cloudRecordStore.listByAccount(account.id, {
        limit,
        cursor: typeof query.cursor === 'string' && query.cursor.length > 0 ? query.cursor : null,
      });
    } catch (error) {
      if (error instanceof RangeError && error.message === 'CURSOR_INVALID') {
        throw new AccountError('INVALID_REQUEST', '分页游标不合法');
      }
      throw new AccountError('SERVICE_UNAVAILABLE', '战绩服务暂时不可用，请稍后重试');
    }
  }

  getRecord(token: string | null | undefined, rawId: string | number): CloudHandRecord {
    const account = this.requireAccountRow(token);
    const id = typeof rawId === 'number' ? rawId : Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new AccountError('INVALID_REQUEST', '战绩编号不合法');
    }
    let record: CloudHandRecord | null;
    try {
      record = this.cloudRecordStore.getByIdForAccount(account.id, id);
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '战绩服务暂时不可用，请稍后重试');
    }
    if (record === null) {
      throw new AccountError('NOT_FOUND', '战绩不存在');
    }
    return record;
  }

  clearRecords(token: string | null | undefined): void {
    const account = this.requireAccountRow(token);
    try {
      this.cloudRecordStore.clearForAccount(account.id);
    } catch {
      throw new AccountError('SERVICE_UNAVAILABLE', '战绩服务暂时不可用，请稍后重试');
    }
  }

  /** 在线房间握手时从 Cookie 头解析账号 ID；无效/过期/数据库异常均按访客返回 null。 */
  resolveAccountIdFromCookie(cookieHeader: string | undefined | null): number | null {
    try {
      const token = parseCookieValue(cookieHeader);
      if (token === null) return null;
      const account = this.findAccountByToken(token);
      return account === null ? null : account.id;
    } catch {
      return null;
    }
  }
}
