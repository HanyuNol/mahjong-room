import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { ACCOUNT_MIGRATIONS, openAccountDatabase } from '../src/account/database';
import { AccountError, AccountService } from '../src/account/accountService';
import { registerAccountRoutes } from '../src/account/accountRoutes';
import { hashPassword, verifyDummyPassword, verifyPassword } from '../src/account/password';
import { SlidingWindowLimiter } from '../src/account/rateLimiter';
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  hashSessionToken,
  parseCookieValue,
  serializeClearedSessionCookie,
  serializeSessionCookie,
} from '../src/account/sessionToken';
import {
  SqliteAccountStore,
  SqliteCloudRecordStore,
  SqliteSessionStore,
  type CloudHandInput,
} from '../src/account/stores';
import type { OnlineHandRecord } from '@mahjong/protocol';

const FIXED_NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

function createStores() {
  const db = openAccountDatabase({ path: ':memory:', now: () => FIXED_NOW });
  return {
    db,
    accountStore: new SqliteAccountStore(db),
    sessionStore: new SqliteSessionStore(db),
    cloudStore: new SqliteCloudRecordStore(db),
  };
}

function createService(
  stores = createStores(),
  overrides: Partial<ConstructorParameters<typeof AccountService>[0]> = {},
) {
  let now = FIXED_NOW;
  let tokenCounter = 0;
  const service = new AccountService({
    accountStore: stores.accountStore,
    sessionStore: stores.sessionStore,
    cloudRecordStore: stores.cloudStore,
    now: () => now,
    tokenFactory: () => `token-${(tokenCounter += 1)}`,
    nicknameFactory: () => '牌友123456',
    ...overrides,
  });
  return {
    ...stores,
    service,
    setNow: (value: number) => {
      now = value;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function expectAccountError(fn: () => unknown, code: string, message?: RegExp): void {
  try {
    fn();
    expect.unreachable(`应抛出 AccountError(${code})`);
  } catch (error) {
    expect(error).toBeInstanceOf(AccountError);
    expect((error as AccountError).code).toBe(code);
    if (message !== undefined) {
      expect((error as AccountError).message).toMatch(message);
    }
  }
}

async function expectAccountErrorAsync(
  fn: () => Promise<unknown>,
  code: string,
  message?: RegExp,
): Promise<void> {
  try {
    await fn();
    expect.unreachable(`应抛出 AccountError(${code})`);
  } catch (error) {
    expect(error).toBeInstanceOf(AccountError);
    expect((error as AccountError).code).toBe(code);
    if (message !== undefined) {
      expect((error as AccountError).message).toMatch(message);
    }
  }
}

function makeHand(
  playedAt: string,
  options: { round?: number; winnerSeat?: 0 | 1 | 2 | 3; totalFan?: number } = {},
): OnlineHandRecord {
  const winnerSeat = options.winnerSeat ?? 0;
  const totalFan = options.totalFan ?? 12;
  const scoreChanges: [number, number, number, number] = [0, 0, 0, 0];
  for (const seat of [0, 1, 2, 3] as const) {
    if (seat === winnerSeat) scoreChanges[seat] = 3 * (8 + totalFan);
    else scoreChanges[seat] = -(8 + totalFan);
  }
  return {
    round: options.round ?? 1,
    playedAt,
    ruleConfig: { minFan: 8, allowMultipleWinners: false, allowRobbingKong: true },
    dealerSeat: 0,
    settlement: {
      type: 'win',
      winner: {
        seat: winnerSeat,
        winType: 'self_draw',
        winningTile: 'm1',
        fromSeat: null,
        fanItems: [{ id: 'mcr-test', name: '清一色', fan: totalFan }],
        totalFan,
        basePoints: 8,
        scoreChanges,
      },
      scoreChanges,
      nextDealerSeat: 1,
    },
    seats: [
      { kind: 'human', name: '甲' },
      { kind: 'human', name: '乙' },
      { kind: 'bot', name: '人机3', difficulty: 'easy' },
      { kind: 'bot', name: '人机4', difficulty: 'normal' },
    ],
    scores: [scoreChanges[0], scoreChanges[1], scoreChanges[2], scoreChanges[3]],
  };
}

function cloudInput(
  accountId: number,
  hand: OnlineHandRecord,
  seat: 0 | 1 | 2 | 3 = 0,
  roomInstanceId = 'room-instance-1',
  roomCode = 'ABC234',
): CloudHandInput {
  return {
    accountId,
    roomInstanceId,
    roomCode,
    round: hand.round,
    seat,
    playedAt: hand.playedAt,
    ruleConfig: hand.ruleConfig,
    hand,
  };
}

describe('账号数据库与仓库（SQLite node:sqlite）', () => {
  it('内存库创建迁移表与三张业务表，迁移幂等', () => {
    const db = openAccountDatabase({ path: ':memory:', now: () => FIXED_NOW });
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => String(row.name));
    expect(tables).toEqual([
      'accounts',
      'online_hand_records',
      'schema_migrations',
      'sessions',
      'sqlite_sequence',
    ]);
    const versions = db
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all()
      .map((row) => Number(row.version));
    expect(versions).toEqual(ACCOUNT_MIGRATIONS.map((migration) => migration.version));
    expect(db.prepare('PRAGMA foreign_keys').get()).toMatchObject({ foreign_keys: 1 });
    db.close();
  });

  it('文件数据库重启后数据保留且迁移不重复执行', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mahjong-account-'));
    const path = join(dir, 'test.sqlite');
    try {
      const first = openAccountDatabase({ path, now: () => FIXED_NOW });
      new SqliteAccountStore(first).createAccount({
        username: 'alice',
        passwordHash: 'hash',
        nickname: '爱丽丝',
        nowIso: '2026-12-18T12:00:00.000Z',
      });
      first.close();
      const second = openAccountDatabase({ path, now: () => FIXED_NOW + 1000 });
      expect(new SqliteAccountStore(second).findByUsername('alice')?.nickname).toBe('爱丽丝');
      expect(second.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get()?.count).toBe(
        1,
      );
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('账号/会话仓库 CRUD、级联删除与过期清理', () => {
    const { accountStore, sessionStore, db } = createStores();
    const account = accountStore.createAccount({
      username: 'alice',
      passwordHash: 'scrypt$fake',
      nickname: '爱丽丝',
      nowIso: '2026-12-18T12:00:00.000Z',
    });
    expect(accountStore.findById(account.id)?.username).toBe('alice');
    expect(accountStore.findByUsername('missing')).toBeNull();
    expect(() =>
      accountStore.createAccount({
        username: 'alice',
        passwordHash: 'x',
        nickname: '重复',
        nowIso: '2026-12-18T12:00:00.000Z',
      }),
    ).toThrow(/UNIQUE/);
    expect(
      accountStore.updateNickname(account.id, '新昵称', '2026-12-18T12:01:00.000Z'),
    ).toMatchObject({ nickname: '新昵称' });
    expect(accountStore.updateNickname(999, 'x', '2026-12-18T12:01:00.000Z')).toBeNull();
    accountStore.updatePassword(account.id, 'new-hash', '2026-12-18T12:02:00.000Z');
    expect(accountStore.findById(account.id)?.passwordHash).toBe('new-hash');

    sessionStore.createSession({
      tokenHash: 'h1',
      accountId: account.id,
      createdAt: '2026-12-18T12:00:00.000Z',
      expiresAt: '2026-12-18T13:00:00.000Z',
    });
    sessionStore.createSession({
      tokenHash: 'h2',
      accountId: account.id,
      createdAt: '2026-12-18T12:00:00.000Z',
      expiresAt: '2026-12-18T14:00:00.000Z',
    });
    expect(sessionStore.findSession('h1')?.accountId).toBe(account.id);
    sessionStore.deleteOtherSessions(account.id, 'h1');
    expect(sessionStore.findSession('h2')).toBeNull();
    expect(sessionStore.deleteExpired('2026-12-18T13:30:00.000Z')).toBe(1);
    expect(sessionStore.findSession('h1')).toBeNull();
    expect(sessionStore.findSession('h2')).toBeNull();

    const cloudStore = new SqliteCloudRecordStore(db);
    const hand = makeHand('2026-12-18T12:00:00.000Z');
    cloudStore.appendHandRecords([cloudInput(account.id, hand)]);
    expect(cloudStore.getSummary(account.id).totalHands).toBe(1);
    accountStore.deleteAccount(account.id);
    expect(accountStore.findById(account.id)).toBeNull();
    expect(cloudStore.getSummary(account.id).totalHands).toBe(0);
    db.close();
  });

  it('云端战绩仓库去重、分页游标、汇总、详情隔离与清空', () => {
    const { accountStore, cloudStore, db } = createStores();
    const account = accountStore.createAccount({
      username: 'alice',
      passwordHash: 'x',
      nickname: '爱丽丝',
      nowIso: '2026-12-18T12:00:00.000Z',
    });
    const other = accountStore.createAccount({
      username: 'bob',
      passwordHash: 'x',
      nickname: '鲍勃',
      nowIso: '2026-12-18T12:00:00.000Z',
    });
    const first = makeHand('2026-12-18T12:00:01.000Z', { round: 1, totalFan: 12 });
    const second = makeHand('2026-12-18T12:05:00.000Z', {
      round: 2,
      winnerSeat: 1,
      totalFan: 24,
    });
    const third = makeHand('2026-12-18T12:10:00.000Z', { round: 3, totalFan: 8 });
    expect(cloudStore.appendHandRecords([cloudInput(account.id, first)])).toBe(1);
    expect(cloudStore.appendHandRecords([cloudInput(account.id, first)])).toBe(0);
    cloudStore.appendHandRecords([
      cloudInput(account.id, second, 1),
      cloudInput(account.id, third),
      cloudInput(other.id, first, 0, 'room-instance-2', 'XYZ789'),
    ]);

    const page1 = cloudStore.listByAccount(account.id, { limit: 2 });
    expect(page1.records).toHaveLength(2);
    expect(page1.records.map((record) => record.round)).toEqual([3, 2]);
    expect(page1.records[1]).toMatchObject({
      seat: 1,
      roomCode: 'ABC234',
      settlement: { winner: { seat: 1, totalFan: 24 } },
    });
    expect(page1.nextCursor).not.toBeNull();
    expect(page1.summary).toEqual({
      totalHands: 3,
      wins: 3,
      highestFan: 24,
      netScore: 60 + 96 + 48,
    });

    const page2 = cloudStore.listByAccount(account.id, {
      limit: 2,
      cursor: page1.nextCursor,
    });
    expect(page2.records.map((record) => record.round)).toEqual([1]);
    expect(page2.nextCursor).toBeNull();
    expect(() => cloudStore.listByAccount(account.id, { cursor: 'bad-cursor' })).toThrow(
      RangeError,
    );

    const own = cloudStore.getByIdForAccount(account.id, page1.records[0]!.id);
    expect(own?.round).toBe(3);
    expect(cloudStore.getByIdForAccount(other.id, page1.records[0]!.id)).toBeNull();
    cloudStore.clearForAccount(account.id);
    expect(cloudStore.getSummary(account.id).totalHands).toBe(0);
    expect(cloudStore.getSummary(other.id).totalHands).toBe(1);
    db.close();
  });
});

describe('密码与会话令牌', () => {
  it('scrypt 加盐哈希可验证、盐随机、错误密码与损坏哈希拒绝', async () => {
    const hash1 = await hashPassword('correct horse battery');
    const hash2 = await hashPassword('correct horse battery');
    expect(hash1).not.toBe(hash2);
    expect(hash1.startsWith('scrypt$')).toBe(true);
    expect(hash1).not.toContain('correct horse battery');
    expect(await verifyPassword('correct horse battery', hash1)).toBe(true);
    expect(await verifyPassword('wrong password', hash1)).toBe(false);
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$1$2$3$bad$hash')).toBe(false);
    await expect(verifyDummyPassword('anything')).resolves.toBeUndefined();
  });

  it('会话令牌随机、Cookie 序列化/解析/清理正确', () => {
    const token1 = createSessionToken();
    const token2 = createSessionToken();
    expect(token1).not.toBe(token2);
    expect(token1.length).toBeGreaterThanOrEqual(42);
    expect(hashSessionToken(token1)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token1)).not.toBe(token1);

    const cookie = serializeSessionCookie(token1, { ttlMs: 60_000, secure: true });
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=${encodeURIComponent(token1)}`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=60');
    expect(cookie).toContain('Secure');
    expect(parseCookieValue(`foo=1; ${SESSION_COOKIE_NAME}=${token1}; bar=2`)).toBe(token1);
    expect(parseCookieValue('foo=1')).toBeNull();
    expect(parseCookieValue(undefined)).toBeNull();
    const cleared = serializeClearedSessionCookie(false);
    expect(cleared).toContain('Max-Age=0');
    expect(cleared).not.toContain('Secure');
  });
});

describe('AccountService 账号业务', () => {
  it('注册：规范化用户名、默认/自定义昵称、重名与格式校验', async () => {
    const stores = createStores();
    const { service } = createService(stores);
    const result = await service.register(
      { username: 'Alice_01', password: 'password123' },
      { ip: '1.1.1.1' },
    );
    expect(result.account).toEqual({
      username: 'alice_01',
      nickname: '牌友123456',
      createdAt: new Date(FIXED_NOW).toISOString(),
    });
    expect(result.token).toBe('token-1');
    const stored = stores.accountStore.findByUsername('alice_01');
    expect(stored?.passwordHash.startsWith('scrypt$')).toBe(true);
    expect(stored?.passwordHash).not.toContain('password123');
    expect(JSON.stringify(result.account)).not.toContain('password');
    expect(stores.sessionStore.findSession(hashSessionToken(result.token))?.accountId).toBe(
      stored?.id,
    );
    expect(stores.sessionStore.findSession(result.token)).toBeNull();

    const second = await service.register(
      { username: 'Bob', password: 'password456', nickname: '  小鲍  ' },
      { ip: '1.1.1.1' },
    );
    expect(second.account.nickname).toBe('小鲍');

    await expectAccountErrorAsync(
      () => service.register({ username: 'alice_01', password: 'password789' }, { ip: '2.2.2.2' }),
      'USERNAME_TAKEN',
    );
    for (const invalid of ['ab', 'has space', 'bad-name', 'a'.repeat(25), '中文名']) {
      await expectAccountErrorAsync(
        () => service.register({ username: invalid, password: 'password123' }, { ip: '2.2.2.2' }),
        'INVALID_USERNAME',
      );
    }
    for (const weak of ['short', '1234567', 'a'.repeat(65), 'pass\u0007word']) {
      await expectAccountErrorAsync(
        () => service.register({ username: 'charlie', password: weak }, { ip: '2.2.2.2' }),
        'WEAK_PASSWORD',
      );
    }
    await expectAccountErrorAsync(
      () =>
        service.register(
          { username: 'charlie', password: 'password123', nickname: '坏\u0001名' },
          { ip: '2.2.2.2' },
        ),
      'INVALID_REQUEST',
    );
  });

  it('登录/登出/me/会话过期：统一凭据错误、不存在用户 dummy 校验、令牌轮换', async () => {
    const stores = createStores();
    let dummyCalls = 0;
    const { service, advance } = createService(stores, {
      verifyDummyPassword: async () => {
        dummyCalls += 1;
      },
    });
    await service.register({ username: 'alice', password: 'password123' }, { ip: '1.1.1.1' });
    const login = await service.login(
      { username: 'ALICE', password: 'password123' },
      { ip: '1.1.1.1' },
    );
    expect(login.account.username).toBe('alice');
    expect(login.token).toBe('token-2');

    await expectAccountErrorAsync(
      () => service.login({ username: 'alice', password: 'wrongpass' }, { ip: '1.1.1.1' }),
      'INVALID_CREDENTIALS',
      /用户名或密码错误/,
    );
    await expectAccountErrorAsync(
      () => service.login({ username: 'missing', password: 'wrongpass' }, { ip: '1.1.1.1' }),
      'INVALID_CREDENTIALS',
      /用户名或密码错误/,
    );
    expect(dummyCalls).toBe(1);
    await expectAccountErrorAsync(
      () => service.login({ username: 123, password: 'password123' }, { ip: '1.1.1.1' }),
      'INVALID_REQUEST',
    );

    expect(service.getMe(login.token)).toMatchObject({ username: 'alice' });
    await expectAccountErrorAsync(
      () => Promise.resolve(service.getMe('bad-token')),
      'UNAUTHENTICATED',
    );
    service.logout(login.token);
    await expectAccountErrorAsync(
      () => Promise.resolve(service.getMe(login.token)),
      'UNAUTHENTICATED',
    );

    const third = await service.login(
      { username: 'alice', password: 'password123' },
      { ip: '1.1.1.1' },
    );
    advance(30 * 24 * 60 * 60 * 1000 + 1);
    await expectAccountErrorAsync(
      () => Promise.resolve(service.getMe(third.token)),
      'UNAUTHENTICATED',
    );
    expect(stores.sessionStore.findSession(hashSessionToken(third.token))).toBeNull();
  });

  it('限流：IP 注册/登录尝试与连续登录失败', async () => {
    const stores = createStores();
    let now = FIXED_NOW;
    const { service } = createService(stores, {
      now: () => now,
      ipLimiter: new SlidingWindowLimiter({
        windowMs: 60_000,
        maxAttempts: 2,
        now: () => now,
      }),
      loginFailureLimiter: new SlidingWindowLimiter({
        windowMs: 60_000,
        maxAttempts: 2,
        now: () => now,
      }),
    });
    await service.register({ username: 'alice', password: 'password123' }, { ip: '9.9.9.9' });
    await service.login({ username: 'alice', password: 'password123' }, { ip: '9.9.9.9' });
    await expectAccountErrorAsync(
      () => service.login({ username: 'alice', password: 'password123' }, { ip: '9.9.9.9' }),
      'RATE_LIMITED',
    );
    const secondIp = createService(stores, {
      now: () => now,
      tokenFactory: () => 'second-ip-token-1',
      loginFailureLimiter: new SlidingWindowLimiter({
        windowMs: 60_000,
        maxAttempts: 2,
        now: () => now,
      }),
    });
    await expectAccountErrorAsync(
      () =>
        secondIp.service.login({ username: 'alice', password: 'badpassword' }, { ip: '8.8.8.8' }),
      'INVALID_CREDENTIALS',
    );
    await expectAccountErrorAsync(
      () =>
        secondIp.service.login({ username: 'alice', password: 'badpassword' }, { ip: '8.8.8.8' }),
      'INVALID_CREDENTIALS',
    );
    await expectAccountErrorAsync(
      () =>
        secondIp.service.login({ username: 'alice', password: 'password123' }, { ip: '8.8.8.8' }),
      'RATE_LIMITED',
    );
    now += 61_000;
    await expect(
      secondIp.service.login({ username: 'alice', password: 'password123' }, { ip: '8.8.8.8' }),
    ).resolves.toMatchObject({ account: { username: 'alice' } });
  });

  it('改昵称/改密/删除账号与清空战绩；改密保留当前会话并撤销其他会话', async () => {
    const stores = createStores();
    const { service } = createService(stores);
    const reg = await service.register(
      { username: 'alice', password: 'password123', nickname: '原名' },
      { ip: '1.1.1.1' },
    );
    const second = await service.login(
      { username: 'alice', password: 'password123' },
      { ip: '1.1.1.1' },
    );
    expect(service.updateNickname(reg.token, '  新名字 ')).toMatchObject({ nickname: '新名字' });
    expectAccountError(() => service.updateNickname(reg.token, ''), 'INVALID_REQUEST');

    await expectAccountErrorAsync(
      () =>
        service.changePassword(reg.token, {
          currentPassword: 'wrongpass',
          newPassword: 'newpassword123',
        }),
      'INVALID_CREDENTIALS',
    );
    await expectAccountErrorAsync(
      () =>
        service.changePassword(reg.token, {
          currentPassword: 'password123',
          newPassword: 'short',
        }),
      'WEAK_PASSWORD',
    );
    await service.changePassword(reg.token, {
      currentPassword: 'password123',
      newPassword: 'newpassword123',
    });
    expect(service.getMe(reg.token).username).toBe('alice');
    expectAccountError(() => service.getMe(second.token), 'UNAUTHENTICATED');
    await expectAccountErrorAsync(
      () => service.login({ username: 'alice', password: 'password123' }, { ip: '1.1.1.1' }),
      'INVALID_CREDENTIALS',
    );
    await expect(
      service.login({ username: 'alice', password: 'newpassword123' }, { ip: '1.1.1.1' }),
    ).resolves.toMatchObject({ account: { nickname: '新名字' } });

    const account = stores.accountStore.findByUsername('alice')!;
    stores.cloudStore.appendHandRecords([
      cloudInput(account.id, makeHand('2026-12-18T12:00:00.000Z')),
    ]);
    service.clearRecords(reg.token);
    expect(stores.cloudStore.getSummary(account.id).totalHands).toBe(0);
    stores.cloudStore.appendHandRecords([
      cloudInput(account.id, makeHand('2026-12-18T12:00:00.000Z')),
    ]);

    await expectAccountErrorAsync(
      () => service.deleteAccount(reg.token, { password: 'wrongpassword' }),
      'INVALID_CREDENTIALS',
    );
    await service.deleteAccount(reg.token, { password: 'newpassword123' });
    expect(stores.accountStore.findByUsername('alice')).toBeNull();
    expect(stores.cloudStore.getSummary(account.id).totalHands).toBe(0);
    expectAccountError(() => service.getMe(reg.token), 'UNAUTHENTICATED');
  });

  it('战绩查询/分页/详情/隔离与错误码', async () => {
    const stores = createStores();
    const { service } = createService(stores);
    const alice = await service.register(
      { username: 'alice', password: 'password123' },
      { ip: '1.1.1.1' },
    );
    const bob = await service.register(
      { username: 'bob', password: 'password123' },
      { ip: '1.1.1.1' },
    );
    const aliceRow = stores.accountStore.findByUsername('alice')!;
    const bobRow = stores.accountStore.findByUsername('bob')!;
    stores.cloudStore.appendHandRecords([
      cloudInput(aliceRow.id, makeHand('2026-12-18T12:00:00.000Z', { round: 1 })),
      cloudInput(aliceRow.id, makeHand('2026-12-18T12:05:00.000Z', { round: 2, winnerSeat: 1 }), 1),
      cloudInput(bobRow.id, makeHand('2026-12-18T12:10:00.000Z', { round: 1 }), 0, 'room-bob'),
    ]);

    const page = service.listRecords(alice.token, { limit: 1 });
    expect(page.records).toHaveLength(1);
    expect(page.records[0]!.round).toBe(2);
    expect(page.summary.totalHands).toBe(2);
    expect(page.nextCursor).not.toBeNull();
    const secondPage = service.listRecords(alice.token, { limit: '1', cursor: page.nextCursor });
    expect(secondPage.records[0]!.round).toBe(1);
    expect(secondPage.nextCursor).toBeNull();
    expectAccountError(() => service.listRecords(alice.token, { limit: 0 }), 'INVALID_REQUEST');
    expectAccountError(() => service.listRecords(alice.token, { limit: 51 }), 'INVALID_REQUEST');
    expectAccountError(
      () => service.listRecords(alice.token, { cursor: 'bad-cursor' }),
      'INVALID_REQUEST',
    );
    expectAccountError(() => service.listRecords('bad-token', {}), 'UNAUTHENTICATED');

    const record = service.getRecord(alice.token, page.records[0]!.id);
    expect(record.round).toBe(2);
    expect(JSON.stringify(record)).not.toContain('alice');
    expectAccountError(() => service.getRecord(bob.token, record.id), 'NOT_FOUND');
    expectAccountError(() => service.getRecord(alice.token, 'abc'), 'INVALID_REQUEST');
    expectAccountError(() => service.getRecord(alice.token, 99999), 'NOT_FOUND');
  });

  it('从 Cookie 头解析账号绑定，缺失/无效返回 null 且不抛错', async () => {
    const stores = createStores();
    const { service } = createService(stores);
    const reg = await service.register(
      { username: 'alice', password: 'password123' },
      { ip: '1.1.1.1' },
    );
    const accountId = stores.accountStore.findByUsername('alice')!.id;
    expect(service.resolveAccountIdFromCookie(`other=1; ${SESSION_COOKIE_NAME}=${reg.token}`)).toBe(
      accountId,
    );
    expect(service.resolveAccountIdFromCookie(undefined)).toBeNull();
    expect(service.resolveAccountIdFromCookie(`${SESSION_COOKIE_NAME}=bad`)).toBeNull();
    expect(service.resolveAccountIdFromCookie('')).toBeNull();
  });
});

interface HttpResult {
  status: number;
  headers: Headers;
  body: unknown;
  text: string;
}

async function startAccountApp(options: { secureCookies?: boolean } = {}) {
  const stores = createStores();
  const service = new AccountService({
    accountStore: stores.accountStore,
    sessionStore: stores.sessionStore,
    cloudRecordStore: stores.cloudStore,
    now: () => FIXED_NOW,
    tokenFactory: (() => {
      let counter = 0;
      return () => `route-token-${(counter += 1)}`;
    })(),
    nicknameFactory: () => '牌友654321',
  });
  const app = express();
  registerAccountRoutes(app, service, {
    allowedOrigins: new Set(['http://127.0.0.1:5173']),
    ...(options.secureCookies === undefined ? {} : { secureCookies: options.secureCookies }),
  });
  const server: Server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('监听地址异常');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const requests: Array<Server> = [server];
  return {
    baseUrl,
    stores,
    service,
    close: async () => {
      await new Promise<void>((resolve) => requests[0]!.close(() => resolve()));
      stores.db.close();
    },
  };
}

async function httpJson(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    rawBody?: string;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Origin: 'http://127.0.0.1:5173',
    ...(options.cookie === undefined ? {} : { Cookie: options.cookie }),
    ...(options.headers ?? {}),
  };
  const method = options.method ?? 'GET';
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body:
      options.rawBody !== undefined
        ? options.rawBody
        : options.body !== undefined
          ? JSON.stringify(options.body)
          : method === 'GET' || method === 'DELETE' || method === 'POST'
            ? method === 'GET'
              ? undefined
              : '{}'
            : undefined,
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, headers: response.headers, body, text };
}

function cookieFrom(response: HttpResult): string {
  const setCookie = response.headers.get('set-cookie');
  if (setCookie === null) throw new Error('缺少 Set-Cookie');
  return setCookie.split(';')[0]!;
}

describe('账号 REST 路由（HTTP 集成）', () => {
  let app: Awaited<ReturnType<typeof startAccountApp>> | null = null;
  afterEach(async () => {
    if (app !== null) {
      await app.close();
      app = null;
    }
  });

  it('注册/me/改昵称/登出/登录/Cookie 属性与安全中间件', async () => {
    app = await startAccountApp();
    const badOrigin = await httpJson(app.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { username: 'alice', password: 'password123' },
      headers: { Origin: 'http://evil.example' },
    });
    expect(badOrigin.status).toBe(403);
    expect((badOrigin.body as { error: { code: string } }).error.code).toBe('INVALID_REQUEST');

    const badType = await httpJson(app.baseUrl, '/api/auth/register', {
      method: 'POST',
      rawBody: JSON.stringify({ username: 'alice', password: 'password123' }),
      headers: { 'Content-Type': 'text/plain' },
    });
    expect(badType.status).toBe(400);

    const malformed = await httpJson(app.baseUrl, '/api/auth/register', {
      method: 'POST',
      rawBody: '{broken',
    });
    expect(malformed.status).toBe(400);

    const register = await httpJson(app.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { username: 'Alice', password: 'password123' },
    });
    expect(register.status).toBe(201);
    expect(register.headers.get('cache-control')).toBe('no-store');
    expect(register.headers.get('x-content-type-options')).toBe('nosniff');
    expect(register.body).toEqual({
      account: {
        username: 'alice',
        nickname: '牌友654321',
        createdAt: new Date(FIXED_NOW).toISOString(),
      },
    });
    expect(register.text).not.toContain('password');
    const cookieHeader = register.headers.get('set-cookie') ?? '';
    expect(cookieHeader).toContain('HttpOnly');
    expect(cookieHeader).toContain('SameSite=Lax');
    expect(cookieHeader).toContain('Path=/');
    const cookie = cookieFrom(register);

    const meNoAuth = await httpJson(app.baseUrl, '/api/auth/me');
    expect(meNoAuth.status).toBe(401);
    expect((meNoAuth.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
    const me = await httpJson(app.baseUrl, '/api/auth/me', { cookie });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ account: { username: 'alice' } });

    const rename = await httpJson(app.baseUrl, '/api/auth/me', {
      method: 'PATCH',
      cookie,
      body: { nickname: '新昵称' },
    });
    expect(rename.status).toBe(200);
    expect(rename.body).toMatchObject({ account: { nickname: '新昵称' } });

    const logout = await httpJson(app.baseUrl, '/api/auth/logout', { method: 'POST', cookie });
    expect(logout.status).toBe(204);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await httpJson(app.baseUrl, '/api/auth/me', { cookie })).status).toBe(401);

    const wrongLogin = await httpJson(app.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'alice', password: 'wrongpass' },
    });
    expect(wrongLogin.status).toBe(401);
    expect(wrongLogin.body).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: '用户名或密码错误' },
    });
    const login = await httpJson(app.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { username: 'alice', password: 'password123' },
    });
    expect(login.status).toBe(200);
    expect(login.body).toMatchObject({ account: { nickname: '新昵称' } });
    const loginCookie = cookieFrom(login);

    const password = await httpJson(app.baseUrl, '/api/auth/password', {
      method: 'POST',
      cookie: loginCookie,
      body: { currentPassword: 'password123', newPassword: 'newpassword123' },
    });
    expect(password.status).toBe(204);

    const delBad = await httpJson(app.baseUrl, '/api/auth/delete', {
      method: 'POST',
      cookie: loginCookie,
      body: { password: 'wrong' },
    });
    expect(delBad.status).toBe(400);
    const del = await httpJson(app.baseUrl, '/api/auth/delete', {
      method: 'POST',
      cookie: loginCookie,
      body: { password: 'newpassword123' },
    });
    expect(del.status).toBe(204);
    expect((await httpJson(app.baseUrl, '/api/auth/me', { cookie: loginCookie })).status).toBe(401);
  });

  it('战绩接口：鉴权、列表/详情/清空、越权隔离、Secure Cookie 选项', async () => {
    const secureApp = await startAccountApp({ secureCookies: true });
    app = secureApp;
    const reg = await httpJson(secureApp.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { username: 'alice', password: 'password123' },
    });
    expect(reg.headers.get('set-cookie')).toContain('Secure');
    const aliceCookie = cookieFrom(reg);
    const bobReg = await httpJson(secureApp.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { username: 'bob', password: 'password123' },
    });
    const bobCookie = cookieFrom(bobReg);
    const aliceId = secureApp.stores.accountStore.findByUsername('alice')!.id;
    const bobId = secureApp.stores.accountStore.findByUsername('bob')!.id;
    secureApp.stores.cloudStore.appendHandRecords([
      cloudInput(aliceId, makeHand('2026-12-18T12:00:00.000Z', { round: 1 })),
      cloudInput(aliceId, makeHand('2026-12-18T12:05:00.000Z', { round: 2 }), 0, 'room-1'),
      cloudInput(bobId, makeHand('2026-12-18T12:10:00.000Z', { round: 1 }), 0, 'room-2'),
    ]);

    expect((await httpJson(secureApp.baseUrl, '/api/records')).status).toBe(401);
    const list = await httpJson(secureApp.baseUrl, '/api/records?limit=1', {
      cookie: aliceCookie,
    });
    expect(list.status).toBe(200);
    expect(list.headers.get('cache-control')).toBe('no-store');
    const page = list.body as {
      records: Array<{ id: number; round: number }>;
      nextCursor: string | null;
      summary: { totalHands: number };
    };
    expect(page.records).toHaveLength(1);
    expect(page.nextCursor).not.toBeNull();
    expect(page.summary.totalHands).toBe(2);
    expect(list.text).not.toContain('alice');
    expect(list.text).not.toContain('password');

    const list2 = await httpJson(
      secureApp.baseUrl,
      `/api/records?limit=1&cursor=${encodeURIComponent(page.nextCursor!)}`,
      { cookie: aliceCookie },
    );
    expect(list2.status).toBe(200);
    expect((list2.body as { records: unknown[] }).records).toHaveLength(1);

    const detail = await httpJson(secureApp.baseUrl, `/api/records/${page.records[0]!.id}`, {
      cookie: aliceCookie,
    });
    expect(detail.status).toBe(200);
    const bobCross = await httpJson(secureApp.baseUrl, `/api/records/${page.records[0]!.id}`, {
      cookie: bobCookie,
    });
    expect(bobCross.status).toBe(404);
    expect(
      (await httpJson(secureApp.baseUrl, '/api/records?limit=bad', { cookie: aliceCookie })).status,
    ).toBe(400);
    expect(
      (await httpJson(secureApp.baseUrl, '/api/records?cursor=bad', { cookie: aliceCookie }))
        .status,
    ).toBe(400);

    const clear = await httpJson(secureApp.baseUrl, '/api/records', {
      method: 'DELETE',
      cookie: aliceCookie,
    });
    expect(clear.status).toBe(204);
    const afterClear = await httpJson(secureApp.baseUrl, '/api/records', {
      cookie: aliceCookie,
    });
    expect((afterClear.body as { summary: { totalHands: number } }).summary.totalHands).toBe(0);
    const bobRecords = await httpJson(secureApp.baseUrl, '/api/records', { cookie: bobCookie });
    expect((bobRecords.body as { summary: { totalHands: number } }).summary.totalHands).toBe(1);
  });
});
