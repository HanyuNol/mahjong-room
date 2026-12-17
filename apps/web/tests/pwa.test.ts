import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  ONBOARDING_STORAGE_KEY,
  SOUND_STORAGE_KEY,
  dismissOnboarding,
  isOnboardingDismissed,
  type UiStorageLike,
} from '../src/ui/preferences';
import { isSoundEnabled, playSound, setSoundEnabled } from '../src/ui/sound';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const publicDir = resolve(webRoot, 'public');

function createMemoryStorage(): UiStorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe('音效偏好（mahjong.settings.sound）', () => {
  it('默认开启，关闭/开启写入 off/on 并能读回', () => {
    const storage = createMemoryStorage();
    expect(isSoundEnabled(storage)).toBe(true);
    setSoundEnabled(false, storage);
    expect(storage.data.get(SOUND_STORAGE_KEY)).toBe('off');
    expect(isSoundEnabled(storage)).toBe(false);
    setSoundEnabled(true, storage);
    expect(storage.data.get(SOUND_STORAGE_KEY)).toBe('on');
    expect(isSoundEnabled(storage)).toBe(true);
  });

  it('损坏值或抛出异常的存储安全降级为默认开启且不抛错', () => {
    const storage = createMemoryStorage();
    storage.data.set(SOUND_STORAGE_KEY, 'broken');
    expect(isSoundEnabled(storage)).toBe(true);
    storage.data.set(SOUND_STORAGE_KEY, 'OFF');
    expect(isSoundEnabled(storage)).toBe(true);

    const broken: UiStorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(isSoundEnabled(broken)).toBe(true);
    expect(() => setSoundEnabled(false, broken)).not.toThrow();
    expect(() => setSoundEnabled(false, null)).not.toThrow();
    expect(isSoundEnabled(null)).toBe(true);
  });

  it('无 AudioContext 或静音时不抛错', () => {
    expect(() => playSound('click')).not.toThrow();
    expect(() => playSound('win', false)).not.toThrow();
    expect(() => playSound('settle')).not.toThrow();
  });
});

describe('新手引导偏好（mahjong.onboarding.dismissed）', () => {
  it('默认未关闭，关闭后写入 "1" 并记住', () => {
    const storage = createMemoryStorage();
    expect(isOnboardingDismissed(storage)).toBe(false);
    dismissOnboarding(storage);
    expect(storage.data.get(ONBOARDING_STORAGE_KEY)).toBe('1');
    expect(isOnboardingDismissed(storage)).toBe(true);
  });

  it('损坏值或异常存储安全降级，不阻塞游戏', () => {
    const storage = createMemoryStorage();
    for (const raw of ['0', 'true', 'yes', '']) {
      storage.data.set(ONBOARDING_STORAGE_KEY, raw);
      expect(isOnboardingDismissed(storage)).toBe(false);
    }
    const broken: UiStorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(isOnboardingDismissed(broken)).toBe(false);
    expect(() => dismissOnboarding(broken)).not.toThrow();
    expect(() => dismissOnboarding(null)).not.toThrow();
    expect(isOnboardingDismissed(null)).toBe(false);
  });
});

function readPngSize(buffer: Buffer): { width: number; height: number } {
  const signature = buffer.subarray(0, 8).toString('hex');
  expect(signature).toBe('89504e470d0a1a0a');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

describe('PWA manifest、图标与页面链接', () => {
  it('manifest 字段符合规格且图标文件真实有效', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(publicDir, 'manifest.webmanifest'), 'utf8'),
    ) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      name: '大众麻将',
      short_name: '大众麻将',
      lang: 'zh-CN',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'landscape',
      background_color: '#08251f',
      theme_color: '#08251f',
    });
    expect(typeof manifest.description).toBe('string');
    const icons = manifest.icons as Array<Record<string, unknown>>;
    expect(icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          src: '/icons/icon-192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        }),
        expect.objectContaining({
          src: '/icons/icon-512.png',
          sizes: '512x512',
          type: 'image/png',
        }),
      ]),
    );
    expect(icons.some((icon) => icon.purpose === 'maskable')).toBe(true);

    const icon192 = readFileSync(resolve(publicDir, 'icons/icon-192.png'));
    const icon512 = readFileSync(resolve(publicDir, 'icons/icon-512.png'));
    expect(readPngSize(icon192)).toEqual({ width: 192, height: 192 });
    expect(readPngSize(icon512)).toEqual({ width: 512, height: 512 });
    expect(statSync(resolve(publicDir, 'icons/icon-512.png')).size).toBeGreaterThan(1000);
  });

  it('index.html 引入 manifest、图标与主题信息', () => {
    const html = readFileSync(resolve(webRoot, 'index.html'), 'utf8');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain('name="theme-color"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('/icons/icon-192.png');
    expect(html).toContain('name="description"');
  });

  it('public/tiles 包含全部 42 张牌面', () => {
    const tiles = readdirSync(resolve(publicDir, 'tiles')).filter((name) => name.endsWith('.png'));
    expect(tiles).toHaveLength(42);
    for (const suit of ['m', 'p', 's']) {
      for (let index = 1; index <= 9; index += 1) {
        expect(tiles).toContain(`${index}${suit}.png`);
      }
    }
    for (let index = 1; index <= 7; index += 1) {
      expect(tiles).toContain(`z${index}.png`);
    }
    for (let index = 1; index <= 8; index += 1) {
      expect(tiles).toContain(`f${index}.png`);
    }
  });
});

interface SwCache {
  addAll: ReturnType<typeof vi.fn>;
  match: ReturnType<typeof vi.fn>;
  put: ReturnType<typeof vi.fn>;
}

interface SwHarness {
  listeners: Map<string, (event: Record<string, unknown>) => void>;
  cache: SwCache;
  caches: {
    open: ReturnType<typeof vi.fn>;
    keys: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  fetchStub: ReturnType<typeof vi.fn>;
  skipWaiting: ReturnType<typeof vi.fn>;
  claim: ReturnType<typeof vi.fn>;
}

function createSwHarness(source: string): SwHarness {
  const listeners = new Map<string, (event: Record<string, unknown>) => void>();
  const cache: SwCache = {
    addAll: vi.fn(async () => {}),
    match: vi.fn(async () => undefined),
    put: vi.fn(async () => {}),
  };
  const caches = {
    open: vi.fn(async () => cache),
    keys: vi.fn(async () => ['mahjong-shell-v0', 'mahjong-shell-v1', 'other-cache']),
    delete: vi.fn(async () => true),
  };
  const basicResponse = () => ({
    ok: true,
    type: 'basic',
    clone: () => basicResponse(),
    text: async () => 'ok',
  });
  const fetchStub = vi.fn(async () => basicResponse());
  const skipWaiting = vi.fn(async () => {});
  const claim = vi.fn(async () => {});
  const selfObj = {
    location: { origin: 'http://localhost' },
    addEventListener: (type: string, handler: (event: Record<string, unknown>) => void) => {
      listeners.set(type, handler);
    },
    skipWaiting,
    clients: { claim },
  };
  const context = {
    self: selfObj,
    caches,
    fetch: fetchStub,
    URL,
    Response,
  };
  runInNewContext(source, context, { filename: 'sw.js' });
  return { listeners, cache, caches, fetchStub, skipWaiting, claim };
}

function swRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    method: 'GET',
    url: 'http://localhost/tiles/1m.png',
    mode: 'cors',
    headers: { has: (name: string) => name.toLowerCase() === 'authorization' && false },
    ...overrides,
  };
}

describe('Service Worker 预缓存、清理与请求边界', () => {
  const source = readFileSync(resolve(publicDir, 'sw.js'), 'utf8');

  it('源码包含生产构建资源注入占位与版本缓存名', () => {
    expect(source).toContain('const PRECACHE_BUILD_ASSETS = [];');
    expect(source).toContain('mahjong-shell-v1');
  });

  it('install 预缓存应用壳和 42 张牌面并 skipWaiting', async () => {
    const harness = createSwHarness(source);
    let installPromise: Promise<unknown> | null = null;
    harness.listeners.get('install')?.({
      waitUntil: (promise: Promise<unknown>) => {
        installPromise = promise;
      },
    });
    await installPromise;
    expect(harness.caches.open).toHaveBeenCalledWith('mahjong-shell-v1');
    const urls = harness.cache.addAll.mock.calls[0]?.[0] as string[];
    expect(urls).toContain('/');
    expect(urls).toContain('/index.html');
    expect(urls).toContain('/manifest.webmanifest');
    expect(urls).toContain('/icons/icon-192.png');
    expect(urls).toContain('/icons/icon-512.png');
    expect(urls).toContain('/tiles/1m.png');
    expect(urls).toContain('/tiles/9s.png');
    expect(urls).toContain('/tiles/z7.png');
    expect(urls).toContain('/tiles/f1.png');
    expect(urls).toContain('/tiles/f8.png');
    expect(urls.filter((url) => url.startsWith('/tiles/'))).toHaveLength(42);
    expect(urls.every((url) => !url.includes('matchmake'))).toBe(true);
    expect(urls.every((url) => !url.includes('/health'))).toBe(true);
    expect(urls.every((url) => !url.includes('/api'))).toBe(true);
    expect(harness.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('activate 只清理旧版本 mahjong-shell-* 缓存并 clients.claim', async () => {
    const harness = createSwHarness(source);
    let activatePromise: Promise<unknown> | null = null;
    harness.listeners.get('activate')?.({
      waitUntil: (promise: Promise<unknown>) => {
        activatePromise = promise;
      },
    });
    await activatePromise;
    expect(harness.caches.delete).toHaveBeenCalledTimes(1);
    expect(harness.caches.delete).toHaveBeenCalledWith('mahjong-shell-v0');
    expect(harness.claim).toHaveBeenCalledTimes(1);
  });

  it('不拦截/缓存 matchmake、health、api、非 GET、跨域与带 Authorization 的请求', () => {
    const bypassCases: Array<Record<string, unknown>> = [
      swRequest({ url: 'http://localhost/matchmake/ABC234' }),
      swRequest({ url: 'http://localhost/health' }),
      swRequest({ url: 'http://localhost/api/records' }),
      swRequest({ method: 'POST' }),
      swRequest({ url: 'http://localhost/tiles/1m.png', method: 'PUT' }),
      swRequest({ url: 'https://cdn.example.com/tiles/1m.png' }),
      swRequest({
        headers: { has: (name: string) => name.toLowerCase() === 'authorization' },
      }),
    ];
    for (const request of bypassCases) {
      const harness = createSwHarness(source);
      const respondWith = vi.fn();
      harness.listeners.get('fetch')?.({ request, respondWith });
      expect(respondWith).not.toHaveBeenCalled();
    }
  });

  it('同源 GET 导航走 network-first 并在离线时回退缓存 index.html', async () => {
    const harness = createSwHarness(source);
    harness.fetchStub.mockRejectedValueOnce(new Error('offline'));
    harness.cache.match.mockImplementation(async (key: string) =>
      key === '/index.html' ? new Response('cached shell', { status: 200 }) : undefined,
    );
    let responsePromise: Promise<Response> | null = null;
    harness.listeners.get('fetch')?.({
      request: swRequest({ url: 'http://localhost/', mode: 'navigate' }),
      respondWith: (promise: Promise<Response>) => {
        responsePromise = promise;
      },
    });
    expect(responsePromise).not.toBeNull();
    const response = await responsePromise!;
    expect(await response.text()).toBe('cached shell');
    expect(harness.cache.match).toHaveBeenCalledWith('/index.html', { ignoreVary: true });
  });

  it('同源 GET 静态资源走 cache-first，缺失时请求网络并写入缓存', async () => {
    const harness = createSwHarness(source);
    const request = swRequest({ url: 'http://localhost/assets/index-abc.js' });
    let responsePromise: Promise<Response> | null = null;
    harness.listeners.get('fetch')?.({
      request,
      respondWith: (promise: Promise<Response>) => {
        responsePromise = promise;
      },
    });
    expect(responsePromise).not.toBeNull();
    const response = await responsePromise!;
    expect(await response.text()).toBe('ok');
    expect(harness.fetchStub).toHaveBeenCalledTimes(1);
    expect(harness.cache.put).toHaveBeenCalledWith(request, expect.anything());
  });
});
