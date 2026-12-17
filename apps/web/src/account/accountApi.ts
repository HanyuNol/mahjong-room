import { resolveServerUrl } from '../online/session';
import type {
  AccountErrorCode,
  AccountInfo,
  AccountServerErrorCode,
  CloudHandRecord,
  CloudRecordPage,
} from './types';

export class AccountApiError extends Error {
  readonly code: AccountErrorCode;
  readonly status: number;

  constructor(code: AccountErrorCode, message: string, status: number) {
    super(message);
    this.name = 'AccountApiError';
    this.code = code;
    this.status = status;
  }
}

const SERVER_ERROR_CODES: ReadonlySet<string> = new Set<AccountServerErrorCode>([
  'INVALID_REQUEST',
  'INVALID_USERNAME',
  'WEAK_PASSWORD',
  'USERNAME_TAKEN',
  'INVALID_CREDENTIALS',
  'UNAUTHENTICATED',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
  'NOT_FOUND',
]);

export interface AccountApiOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface AccountApi {
  register(input: { username: string; password: string; nickname?: string }): Promise<AccountInfo>;
  login(input: { username: string; password: string }): Promise<AccountInfo>;
  logout(): Promise<void>;
  me(): Promise<AccountInfo | null>;
  updateNickname(nickname: string): Promise<AccountInfo>;
  changePassword(input: { currentPassword: string; newPassword: string }): Promise<void>;
  deleteAccount(password: string): Promise<void>;
  listRecords(options?: { limit?: number; cursor?: string | null }): Promise<CloudRecordPage>;
  getRecord(id: number): Promise<CloudHandRecord>;
  clearRecords(): Promise<void>;
}

function parseAccount(value: unknown): AccountInfo {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { username?: unknown }).username !== 'string' ||
    typeof (value as { nickname?: unknown }).nickname !== 'string' ||
    typeof (value as { createdAt?: unknown }).createdAt !== 'string'
  ) {
    throw new AccountApiError('SERVICE_UNAVAILABLE', '服务器响应格式不合法', 0);
  }
  return {
    username: (value as { username: string }).username,
    nickname: (value as { nickname: string }).nickname,
    createdAt: (value as { createdAt: string }).createdAt,
  };
}

function asRecordPage(value: unknown): CloudRecordPage {
  if (typeof value !== 'object' || value === null) {
    throw new AccountApiError('SERVICE_UNAVAILABLE', '战绩响应格式不合法', 0);
  }
  const page = value as {
    records?: unknown;
    nextCursor?: unknown;
    summary?: unknown;
  };
  if (!Array.isArray(page.records) || typeof page.summary !== 'object' || page.summary === null) {
    throw new AccountApiError('SERVICE_UNAVAILABLE', '战绩响应格式不合法', 0);
  }
  const summary = page.summary as Record<string, unknown>;
  if (
    typeof summary.totalHands !== 'number' ||
    typeof summary.wins !== 'number' ||
    typeof summary.highestFan !== 'number' ||
    typeof summary.netScore !== 'number'
  ) {
    throw new AccountApiError('SERVICE_UNAVAILABLE', '战绩响应格式不合法', 0);
  }
  return {
    records: page.records as CloudHandRecord[],
    nextCursor:
      typeof page.nextCursor === 'string' && page.nextCursor.length > 0 ? page.nextCursor : null,
    summary: {
      totalHands: summary.totalHands,
      wins: summary.wins,
      highestFan: summary.highestFan,
      netScore: summary.netScore,
    },
  };
}

export function createAccountApi(options: AccountApiOptions = {}): AccountApi {
  const baseUrl = (options.baseUrl ?? resolveServerUrl()).replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  async function requestRaw(
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<{ ok: boolean; status: number; data: unknown }> {
    if (typeof fetchImpl !== 'function') {
      throw new AccountApiError('NETWORK_ERROR', '当前环境不支持网络请求', 0);
    }
    const method = init.method ?? 'GET';
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
    } catch {
      throw new AccountApiError('NETWORK_ERROR', '无法连接服务器，请检查网络后重试', 0);
    }
    const text = await response.text();
    let data: unknown = null;
    if (text.length > 0) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!response.ok) {
      const errorData =
        typeof data === 'object' && data !== null
          ? (data as { error?: { code?: unknown; message?: unknown } }).error
          : undefined;
      const code: AccountErrorCode =
        typeof errorData?.code === 'string' && SERVER_ERROR_CODES.has(errorData.code)
          ? (errorData.code as AccountServerErrorCode)
          : 'SERVICE_UNAVAILABLE';
      const message =
        typeof errorData?.message === 'string' && errorData.message.trim().length > 0
          ? errorData.message
          : `请求失败（${response.status}）`;
      throw new AccountApiError(code, message, response.status);
    }
    return { ok: true, status: response.status, data };
  }

  async function request<T>(
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<T> {
    const { data } = await requestRaw(path, init);
    return data as T;
  }

  return {
    async register(input) {
      const data = await request<{ account: unknown }>('/api/auth/register', {
        method: 'POST',
        body: {
          username: input.username,
          password: input.password,
          ...(input.nickname === undefined || input.nickname.length === 0
            ? {}
            : { nickname: input.nickname }),
        },
      });
      return parseAccount(data?.account);
    },
    async login(input) {
      const data = await request<{ account: unknown }>('/api/auth/login', {
        method: 'POST',
        body: input,
      });
      return parseAccount(data?.account);
    },
    async logout() {
      await requestRaw('/api/auth/logout', { method: 'POST', body: {} });
    },
    async me() {
      try {
        const data = await request<{ account: unknown }>('/api/auth/me');
        return parseAccount(data?.account);
      } catch (error) {
        if (error instanceof AccountApiError && error.code === 'UNAUTHENTICATED') {
          return null;
        }
        throw error;
      }
    },
    async updateNickname(nickname) {
      const data = await request<{ account: unknown }>('/api/auth/me', {
        method: 'PATCH',
        body: { nickname },
      });
      return parseAccount(data?.account);
    },
    async changePassword(input) {
      await requestRaw('/api/auth/password', { method: 'POST', body: input });
    },
    async deleteAccount(password) {
      await requestRaw('/api/auth/delete', { method: 'POST', body: { password } });
    },
    async listRecords(options = {}) {
      const params = new URLSearchParams();
      if (options.limit !== undefined) params.set('limit', String(options.limit));
      if (options.cursor !== undefined && options.cursor !== null && options.cursor.length > 0) {
        params.set('cursor', options.cursor);
      }
      const query = params.toString();
      const data = await request<unknown>(`/api/records${query.length > 0 ? `?${query}` : ''}`);
      return asRecordPage(data);
    },
    async getRecord(id) {
      const data = await request<{ record?: unknown }>(`/api/records/${id}`);
      if (typeof data?.record !== 'object' || data.record === null) {
        throw new AccountApiError('SERVICE_UNAVAILABLE', '战绩响应格式不合法', 0);
      }
      return data.record as CloudHandRecord;
    },
    async clearRecords() {
      await requestRaw('/api/records', { method: 'DELETE', body: {} });
    },
  };
}

const defaultAccountApi = createAccountApi();

export function getDefaultAccountApi(): AccountApi {
  return defaultAccountApi;
}
