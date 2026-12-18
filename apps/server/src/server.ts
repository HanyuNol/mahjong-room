import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineRoom, defineServer, type Server } from '@colyseus/core';
import express from 'express';
import { openAccountDatabase } from './account/database';
import { AccountService } from './account/accountService';
import { registerAccountRoutes } from './account/accountRoutes';
import { DEFAULT_SESSION_TTL_MS } from './account/sessionToken';
import { SqliteAccountStore, SqliteCloudRecordStore, SqliteSessionStore } from './account/stores';
import {
  createMahjongRoomClass,
  MAHJONG_ROOM_NAME,
  type MahjongRoomConfig,
} from './rooms/MahjongRoom';
import {
  DEFAULT_BOT_DELAY_MAX_MS,
  DEFAULT_BOT_DELAY_MIN_MS,
  DEFAULT_EMPTY_ROOM_CLEANUP_MS,
  DEFAULT_LOBBY_AUTO_DISSOLVE_MS,
  DEFAULT_RECONNECT_WINDOW_MS,
  DEFAULT_TURN_TIMEOUT_MS,
} from './online/OnlineRoomController';

export interface MahjongServerConfig extends MahjongRoomConfig {
  webOrigin?: string;
  webDistPath?: string | null;
  dbPath?: string;
  sessionTtlMs?: number;
  secureCookies?: boolean;
  accountsEnabled?: boolean;
}

const version = readFileSync(resolve(import.meta.dirname, '../../../VERSION'), 'utf8').trim();

function parseAllowedOrigins(webOrigin: string | undefined): Set<string> {
  const raw = webOrigin ?? process.env.WEB_ORIGIN ?? 'http://127.0.0.1:5173,http://localhost:5173';
  return new Set(
    raw
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  );
}

function resolveWebDistPath(webDistPath: string | null | undefined): string | null {
  if (webDistPath === null) return null;
  const candidate =
    webDistPath ?? process.env.WEB_DIST ?? resolve(import.meta.dirname, '../../web/dist');
  return existsSync(resolve(candidate, 'index.html')) ? resolve(candidate) : null;
}

function parseEnvMs(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim().length === 0) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function parseEnvNonNegativeMs(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim().length === 0) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

function parseEnvFlag(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim().length === 0) return fallback;
  const normalized = raw.trim().toLowerCase();
  return normalized !== 'false' && normalized !== '0';
}

function resolveDatabasePath(configPath: string | undefined): string {
  if (configPath !== undefined && configPath.trim().length > 0) return configPath;
  const envPath = process.env.MAHJONG_DB_PATH;
  if (envPath !== undefined && envPath.trim().length > 0) return envPath.trim();
  if (process.env.NODE_ENV === 'test') return ':memory:';
  return resolve(import.meta.dirname, '../../../data/mahjong.sqlite');
}

export function createMahjongServer(config: MahjongServerConfig = {}): Server {
  const allowedOrigins = parseAllowedOrigins(config.webOrigin);
  const webDist = resolveWebDistPath(config.webDistPath);
  const now = config.now ?? (() => Date.now());
  const accountsEnabled = config.accountsEnabled ?? parseEnvFlag('ACCOUNTS_ENABLED', true);
  let database: ReturnType<typeof openAccountDatabase> | null = null;
  let accountService: AccountService | null = null;
  let cloudRecordStore: SqliteCloudRecordStore | null = null;
  if (accountsEnabled) {
    database = openAccountDatabase({ path: resolveDatabasePath(config.dbPath), now });
    const accountStore = new SqliteAccountStore(database);
    const sessionStore = new SqliteSessionStore(database);
    cloudRecordStore = new SqliteCloudRecordStore(database);
    const sessionTtlMs =
      config.sessionTtlMs ?? parseEnvMs('SESSION_TTL_MS', DEFAULT_SESSION_TTL_MS);
    accountService = new AccountService({
      accountStore,
      sessionStore,
      cloudRecordStore,
      now,
      sessionTtlMs,
    });
  }
  const botDelayFallbackMin = process.env.NODE_ENV === 'test' ? 0 : DEFAULT_BOT_DELAY_MIN_MS;
  const botDelayFallbackMax = process.env.NODE_ENV === 'test' ? 0 : DEFAULT_BOT_DELAY_MAX_MS;
  let botDelayMinMs =
    config.botDelayMinMs ?? parseEnvNonNegativeMs('BOT_DELAY_MIN_MS', botDelayFallbackMin);
  let botDelayMaxMs =
    config.botDelayMaxMs ?? parseEnvNonNegativeMs('BOT_DELAY_MAX_MS', botDelayFallbackMax);
  if (botDelayMinMs > botDelayMaxMs) {
    botDelayMinMs = botDelayFallbackMin;
    botDelayMaxMs = botDelayFallbackMax;
  }
  const roomConfig: MahjongRoomConfig = {
    ...config,
    now,
    botDelayMinMs,
    botDelayMaxMs,
    turnTimeoutMs: config.turnTimeoutMs ?? parseEnvMs('TURN_TIMEOUT_MS', DEFAULT_TURN_TIMEOUT_MS),
    reconnectWindowMs:
      config.reconnectWindowMs ?? parseEnvMs('RECONNECT_WINDOW_MS', DEFAULT_RECONNECT_WINDOW_MS),
    emptyRoomCleanupMs:
      config.emptyRoomCleanupMs ?? parseEnvMs('ROOM_CLEANUP_MS', DEFAULT_EMPTY_ROOM_CLEANUP_MS),
    lobbyAutoDissolveMs:
      config.lobbyAutoDissolveMs ??
      parseEnvMs('LOBBY_AUTO_DISSOLVE_MS', DEFAULT_LOBBY_AUTO_DISSOLVE_MS),
    ...(accountService !== null && cloudRecordStore !== null
      ? {
          resolveAccountIdFromCookie: (cookieHeader: string | undefined) =>
            accountService.resolveAccountIdFromCookie(cookieHeader),
          cloudRecordStore,
        }
      : {}),
  };

  const server = defineServer({
    rooms: {
      [MAHJONG_ROOM_NAME]: defineRoom(createMahjongRoomClass(roomConfig)),
    },
    express: (app) => {
      const allowWildcard = allowedOrigins.has('*');
      app.use((request, response, next) => {
        const origin = request.headers.origin;
        if (origin !== undefined && (allowWildcard || allowedOrigins.has(origin))) {
          response.setHeader('Access-Control-Allow-Origin', allowWildcard ? '*' : origin);
          response.setHeader('Vary', 'Origin');
          response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
          response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
          if (!allowWildcard) {
            response.setHeader('Access-Control-Allow-Credentials', 'true');
          }
        }
        if (request.method === 'OPTIONS') {
          response.status(204).end();
          return;
        }
        next();
      });

      if (accountService !== null) {
        registerAccountRoutes(app, accountService, {
          allowedOrigins,
          ...(config.secureCookies === undefined ? {} : { secureCookies: config.secureCookies }),
        });
      }

      app.get('/health', (_request, response) => {
        response.json({ status: 'ok', version });
      });

      if (webDist !== null) {
        app.use(express.static(webDist));
        app.use((request, response, next) => {
          if (
            request.method === 'GET' &&
            !request.path.startsWith('/health') &&
            !request.path.startsWith('/matchmake') &&
            !request.path.startsWith('/api') &&
            !/\.[a-zA-Z0-9]+$/.test(request.path)
          ) {
            response.sendFile(resolve(webDist, 'index.html'));
            return;
          }
          next();
        });
      }
    },
  });
  server.onShutdown(() => {
    if (database === null) return;
    try {
      database.close();
    } catch {
      // 忽略关闭异常
    }
  });
  return server;
}
