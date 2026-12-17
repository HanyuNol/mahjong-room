import type { DatabaseSync } from 'node:sqlite';
import type { RuleConfig, SeatIndex, SettlementResult } from '@mahjong/core';
import type { HandSeatSummaries, OnlineHandRecord } from '@mahjong/protocol';

export interface AccountRow {
  id: number;
  username: string;
  passwordHash: string;
  nickname: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRow {
  tokenHash: string;
  accountId: number;
  createdAt: string;
  expiresAt: string;
}

export interface CloudHandInput {
  accountId: number;
  roomInstanceId: string;
  roomCode: string;
  round: number;
  seat: SeatIndex;
  playedAt: string;
  ruleConfig: RuleConfig;
  hand: OnlineHandRecord;
}

export interface CloudHandRecord {
  id: number;
  roomCode: string;
  round: number;
  playedAt: string;
  seat: SeatIndex;
  ruleConfig: RuleConfig;
  dealerSeat: SeatIndex;
  settlement: SettlementResult;
  seats: HandSeatSummaries;
  scores: [number, number, number, number];
}

export interface CloudRecordSummary {
  totalHands: number;
  wins: number;
  highestFan: number;
  netScore: number;
}

export interface CloudRecordPage {
  records: CloudHandRecord[];
  nextCursor: string | null;
  summary: CloudRecordSummary;
}

export interface CloudRecordStore {
  appendHandRecords(records: readonly CloudHandInput[]): number;
  listByAccount(
    accountId: number,
    options?: { limit?: number; cursor?: string | null },
  ): CloudRecordPage;
  getByIdForAccount(accountId: number, id: number): CloudHandRecord | null;
  getSummary(accountId: number): CloudRecordSummary;
  clearForAccount(accountId: number): void;
}

function mapAccountRow(row: Record<string, unknown>): AccountRow {
  return {
    id: Number(row.id),
    username: String(row.username),
    passwordHash: String(row.password_hash),
    nickname: String(row.nickname),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapSessionRow(row: Record<string, unknown>): SessionRow {
  return {
    tokenHash: String(row.token_hash),
    accountId: Number(row.account_id),
    createdAt: String(row.created_at),
    expiresAt: String(row.expires_at),
  };
}

export class SqliteAccountStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  findById(id: number): AccountRow | null {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
    return row === undefined ? null : mapAccountRow(row);
  }

  findByUsername(username: string): AccountRow | null {
    const row = this.db.prepare('SELECT * FROM accounts WHERE username = ?').get(username);
    return row === undefined ? null : mapAccountRow(row);
  }

  createAccount(input: {
    username: string;
    passwordHash: string;
    nickname: string;
    nowIso: string;
  }): AccountRow {
    const result = this.db
      .prepare(
        'INSERT INTO accounts (username, password_hash, nickname, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(input.username, input.passwordHash, input.nickname, input.nowIso, input.nowIso);
    const id = Number(result.lastInsertRowid);
    const created = this.findById(id);
    if (created === null) {
      throw new Error('创建账号后无法读取记录');
    }
    return created;
  }

  updateNickname(id: number, nickname: string, nowIso: string): AccountRow | null {
    const result = this.db
      .prepare('UPDATE accounts SET nickname = ?, updated_at = ? WHERE id = ?')
      .run(nickname, nowIso, id);
    if (Number(result.changes) === 0) return null;
    return this.findById(id);
  }

  updatePassword(id: number, passwordHash: string, nowIso: string): void {
    this.db
      .prepare('UPDATE accounts SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(passwordHash, nowIso, id);
  }

  deleteAccount(id: number): void {
    this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  }
}

export class SqliteSessionStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  createSession(row: SessionRow): void {
    this.db
      .prepare(
        'INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      )
      .run(row.tokenHash, row.accountId, row.createdAt, row.expiresAt);
  }

  findSession(tokenHash: string): SessionRow | null {
    const row = this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash);
    return row === undefined ? null : mapSessionRow(row);
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteSessionsForAccount(accountId: number): void {
    this.db.prepare('DELETE FROM sessions WHERE account_id = ?').run(accountId);
  }

  deleteOtherSessions(accountId: number, keepTokenHash: string): void {
    this.db
      .prepare('DELETE FROM sessions WHERE account_id = ? AND token_hash <> ?')
      .run(accountId, keepTokenHash);
  }

  deleteExpired(nowIso: string): number {
    const result = this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
    return Number(result.changes);
  }
}

interface ParsedCloudHand {
  ruleConfig: RuleConfig;
  dealerSeat: SeatIndex;
  settlement: SettlementResult;
  seats: HandSeatSummaries;
  scores: [number, number, number, number];
}

function parseStoredHand(json: string): ParsedCloudHand | null {
  try {
    const value = JSON.parse(json) as unknown;
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;
    if (typeof record.ruleConfig !== 'object' || record.ruleConfig === null) return null;
    if (typeof record.settlement !== 'object' || record.settlement === null) return null;
    if (!Array.isArray(record.seats) || record.seats.length !== 4) return null;
    if (!Array.isArray(record.scores) || record.scores.length !== 4) return null;
    if (typeof record.dealerSeat !== 'number') return null;
    return {
      ruleConfig: record.ruleConfig as RuleConfig,
      dealerSeat: record.dealerSeat as SeatIndex,
      settlement: record.settlement as SettlementResult,
      seats: record.seats as HandSeatSummaries,
      scores: record.scores as [number, number, number, number],
    };
  } catch {
    return null;
  }
}

function encodeCursor(playedAt: string, id: number): string {
  return Buffer.from(JSON.stringify([playedAt, id]), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { playedAt: string; id: number } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'number' &&
      Number.isInteger(parsed[1])
    ) {
      return { playedAt: parsed[0], id: parsed[1] };
    }
  } catch {
    // fallthrough
  }
  throw new RangeError('CURSOR_INVALID');
}

export class SqliteCloudRecordStore implements CloudRecordStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  appendHandRecords(records: readonly CloudHandInput[]): number {
    if (records.length === 0) return 0;
    const statement = this.db.prepare(`
      INSERT OR IGNORE INTO online_hand_records (
        account_id, room_instance_id, room_code, round, seat, played_at,
        win, total_fan, score_change, rule_json, hand_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let inserted = 0;
    this.db.exec('BEGIN');
    try {
      for (const entry of records) {
        const win = entry.hand.settlement.winner?.seat === entry.seat ? 1 : 0;
        const totalFan = entry.hand.settlement.winner?.totalFan ?? 0;
        const scoreChange = entry.hand.settlement.scoreChanges[entry.seat] ?? 0;
        const result = statement.run(
          entry.accountId,
          entry.roomInstanceId,
          entry.roomCode,
          entry.round,
          entry.seat,
          entry.playedAt,
          win,
          totalFan,
          scoreChange,
          JSON.stringify(entry.ruleConfig),
          JSON.stringify(entry.hand),
          entry.playedAt,
        );
        inserted += Number(result.changes);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // 忽略回滚异常
      }
      throw error;
    }
    return inserted;
  }

  getSummary(accountId: number): CloudRecordSummary {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total_hands,
                COALESCE(SUM(win), 0) AS wins,
                COALESCE(MAX(total_fan), 0) AS highest_fan,
                COALESCE(SUM(score_change), 0) AS net_score
         FROM online_hand_records WHERE account_id = ?`,
      )
      .get(accountId);
    return {
      totalHands: Number(row?.total_hands ?? 0),
      wins: Number(row?.wins ?? 0),
      highestFan: Number(row?.highest_fan ?? 0),
      netScore: Number(row?.net_score ?? 0),
    };
  }

  listByAccount(
    accountId: number,
    options: { limit?: number; cursor?: string | null } = {},
  ): CloudRecordPage {
    const limit = options.limit ?? 20;
    const cursor =
      options.cursor !== undefined && options.cursor !== null && options.cursor.length > 0
        ? decodeCursor(options.cursor)
        : null;
    const rows =
      cursor === null
        ? this.db
            .prepare(
              `SELECT * FROM online_hand_records WHERE account_id = ?
               ORDER BY played_at DESC, id DESC LIMIT ?`,
            )
            .all(accountId, limit + 1)
        : this.db
            .prepare(
              `SELECT * FROM online_hand_records
               WHERE account_id = ? AND (played_at < ? OR (played_at = ? AND id < ?))
               ORDER BY played_at DESC, id DESC LIMIT ?`,
            )
            .all(accountId, cursor.playedAt, cursor.playedAt, cursor.id, limit + 1);

    const pageRows = rows.slice(0, limit);
    const records: CloudHandRecord[] = [];
    for (const row of pageRows) {
      const parsed = parseStoredHand(String(row.hand_json));
      if (parsed === null) continue;
      records.push({
        id: Number(row.id),
        roomCode: String(row.room_code),
        round: Number(row.round),
        playedAt: String(row.played_at),
        seat: Number(row.seat) as SeatIndex,
        ruleConfig: parsed.ruleConfig,
        dealerSeat: parsed.dealerSeat,
        settlement: parsed.settlement,
        seats: parsed.seats,
        scores: parsed.scores,
      });
    }
    let nextCursor: string | null = null;
    if (rows.length > limit) {
      const last = pageRows[pageRows.length - 1];
      if (last !== undefined) {
        nextCursor = encodeCursor(String(last.played_at), Number(last.id));
      }
    }
    return { records, nextCursor, summary: this.getSummary(accountId) };
  }

  getByIdForAccount(accountId: number, id: number): CloudHandRecord | null {
    const row = this.db
      .prepare('SELECT * FROM online_hand_records WHERE account_id = ? AND id = ?')
      .get(accountId, id);
    if (row === undefined) return null;
    const parsed = parseStoredHand(String(row.hand_json));
    if (parsed === null) return null;
    return {
      id: Number(row.id),
      roomCode: String(row.room_code),
      round: Number(row.round),
      playedAt: String(row.played_at),
      seat: Number(row.seat) as SeatIndex,
      ruleConfig: parsed.ruleConfig,
      dealerSeat: parsed.dealerSeat,
      settlement: parsed.settlement,
      seats: parsed.seats,
      scores: parsed.scores,
    };
  }

  clearForAccount(accountId: number): void {
    this.db.prepare('DELETE FROM online_hand_records WHERE account_id = ?').run(accountId);
  }
}
