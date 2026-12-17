import express, {
  type Application,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { AccountError, type AccountService } from './accountService';
import {
  parseCookieValue,
  serializeClearedSessionCookie,
  serializeSessionCookie,
} from './sessionToken';

export interface AccountRoutesOptions {
  allowedOrigins: Set<string>;
  secureCookies?: boolean;
}

function requestIp(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
}

function isAllowedOrigin(request: Request, allowedOrigins: Set<string>): boolean {
  const origin = request.headers.origin;
  if (origin === undefined || origin.length === 0) return true;
  if (allowedOrigins.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    const host = request.headers.host;
    return host !== undefined && parsed.host === host;
  } catch {
    return false;
  }
}

function shouldUseSecureCookie(request: Request, override?: boolean): boolean {
  if (override !== undefined) return override;
  if (request.secure) return true;
  const forwarded = request.headers['x-forwarded-proto'];
  if (typeof forwarded === 'string' && forwarded.split(',')[0]?.trim() === 'https') {
    return true;
  }
  return process.env.COOKIE_SECURE === 'true';
}

function sessionTokenFromRequest(request: Request): string | null {
  return parseCookieValue(request.headers.cookie);
}

function setSessionCookie(
  request: Request,
  response: Response,
  token: string,
  expiresAt: string,
  options: AccountRoutesOptions,
): void {
  const ttlMs = Math.max(1000, Date.parse(expiresAt) - Date.now());
  response.setHeader(
    'Set-Cookie',
    serializeSessionCookie(token, {
      ttlMs,
      secure: shouldUseSecureCookie(request, options.secureCookies),
    }),
  );
}

function clearSessionCookie(
  request: Request,
  response: Response,
  options: AccountRoutesOptions,
): void {
  response.setHeader(
    'Set-Cookie',
    serializeClearedSessionCookie(shouldUseSecureCookie(request, options.secureCookies)),
  );
}

function bodyObject(request: Request): Record<string, unknown> {
  const body = request.body as unknown;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AccountError('INVALID_REQUEST', '请求格式不合法');
  }
  return body as Record<string, unknown>;
}

function queryString(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new AccountError('INVALID_REQUEST', '查询参数不合法');
  }
  return value;
}

function asyncRoute(
  handler: (request: Request, response: Response) => Promise<void> | void,
): RequestHandler {
  return (request, response, next) => {
    void Promise.resolve()
      .then(() => handler(request, response))
      .catch(next);
  };
}

export function registerAccountRoutes(
  app: Application,
  service: AccountService,
  options: AccountRoutesOptions,
): void {
  const jsonParser = express.json({ limit: '16kb', type: 'application/json' });

  app.use('/api', (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      if (!isAllowedOrigin(request, options.allowedOrigins)) {
        response.status(403).json({
          error: { code: 'INVALID_REQUEST', message: '请求来源不被允许' },
        });
        return;
      }
      const contentType = request.headers['content-type'];
      if (
        typeof contentType !== 'string' ||
        !contentType.toLowerCase().startsWith('application/json')
      ) {
        response.status(400).json({
          error: { code: 'INVALID_REQUEST', message: '请求必须使用 application/json' },
        });
        return;
      }
    }
    next();
  });

  app.post(
    '/api/auth/register',
    jsonParser,
    asyncRoute(async (request, response) => {
      const body = bodyObject(request);
      const result = await service.register(
        { username: body.username, password: body.password, nickname: body.nickname },
        { ip: requestIp(request) },
      );
      setSessionCookie(request, response, result.token, result.expiresAt, options);
      response.status(201).json({ account: result.account });
    }),
  );

  app.post(
    '/api/auth/login',
    jsonParser,
    asyncRoute(async (request, response) => {
      const body = bodyObject(request);
      const result = await service.login(
        { username: body.username, password: body.password },
        { ip: requestIp(request) },
      );
      setSessionCookie(request, response, result.token, result.expiresAt, options);
      response.status(200).json({ account: result.account });
    }),
  );

  app.post(
    '/api/auth/logout',
    jsonParser,
    asyncRoute((request, response) => {
      service.logout(sessionTokenFromRequest(request));
      clearSessionCookie(request, response, options);
      response.status(204).end();
    }),
  );

  app.get(
    '/api/auth/me',
    asyncRoute((request, response) => {
      const account = service.getMe(sessionTokenFromRequest(request));
      response.status(200).json({ account });
    }),
  );

  app.patch(
    '/api/auth/me',
    jsonParser,
    asyncRoute((request, response) => {
      const body = bodyObject(request);
      const account = service.updateNickname(sessionTokenFromRequest(request), body.nickname);
      response.status(200).json({ account });
    }),
  );

  app.post(
    '/api/auth/password',
    jsonParser,
    asyncRoute(async (request, response) => {
      const body = bodyObject(request);
      await service.changePassword(sessionTokenFromRequest(request), {
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
      });
      response.status(204).end();
    }),
  );

  app.post(
    '/api/auth/delete',
    jsonParser,
    asyncRoute(async (request, response) => {
      const body = bodyObject(request);
      await service.deleteAccount(sessionTokenFromRequest(request), { password: body.password });
      clearSessionCookie(request, response, options);
      response.status(204).end();
    }),
  );

  app.get(
    '/api/records',
    asyncRoute((request, response) => {
      const page = service.listRecords(sessionTokenFromRequest(request), {
        limit: queryString(request.query.limit),
        cursor: queryString(request.query.cursor) ?? null,
      });
      response.status(200).json(page);
    }),
  );

  app.get(
    '/api/records/:id',
    asyncRoute((request, response) => {
      const rawId = request.params.id;
      const record = service.getRecord(
        sessionTokenFromRequest(request),
        typeof rawId === 'string' ? rawId : '',
      );
      response.status(200).json({ record });
    }),
  );

  app.delete(
    '/api/records',
    asyncRoute((request, response) => {
      service.clearRecords(sessionTokenFromRequest(request));
      response.status(204).end();
    }),
  );

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction): void => {
    void _next;
    if (error instanceof AccountError) {
      response.status(error.status).json({
        error: { code: error.code, message: error.message },
      });
      return;
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      ((error as { type?: unknown }).type === 'entity.parse.failed' ||
        (error as { type?: unknown }).type === 'entity.too.large')
    ) {
      response.status(400).json({
        error: { code: 'INVALID_REQUEST', message: '请求格式不合法或内容过大' },
      });
      return;
    }
    console.error(`[account] 未预期错误：${error instanceof Error ? error.name : 'unknown'}`);
    response.status(503).json({
      error: { code: 'SERVICE_UNAVAILABLE', message: '账号服务暂时不可用，请稍后重试' },
    });
  });
}
