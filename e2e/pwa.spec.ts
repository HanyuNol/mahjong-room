import { expect, test, type Page } from '@playwright/test';

const PREVIEW_URL = 'http://127.0.0.1:4173';
const TARGET_PROJECTS = ['desktop-chromium', 'mobile-844x390'];

test.use({ baseURL: PREVIEW_URL });

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    body: document.body.scrollWidth > document.body.clientWidth,
  }));
  expect(overflow.document, '页面不应出现横向滚动').toBe(false);
  expect(overflow.body, 'body 不应出现横向滚动').toBe(false);
}

async function waitForServiceWorkerReady(page: Page): Promise<void> {
  await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) {
      throw new Error('浏览器不支持 Service Worker');
    }
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(async () => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 20_000,
    })
    .toBe(true);
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const cache = await caches.open('mahjong-shell-v1');
          const paths = (await cache.keys()).map((request) => new URL(request.url).pathname);
          return (
            paths.includes('/index.html') &&
            paths.includes('/tiles/1m.png') &&
            paths.includes('/tiles/f8.png') &&
            paths.some((path) => /^\/assets\/index-.*\.js$/.test(path)) &&
            paths.some((path) => /^\/assets\/index-.*\.css$/.test(path)) &&
            paths.some((path) => /^\/assets\/bot\.worker-.*\.js$/.test(path))
          );
        }),
      { timeout: 20_000, message: '等待 Service Worker 预缓存完成' },
    )
    .toBe(true);
}

test.describe('PWA 离线壳与生产预览（FR-12）', () => {
  test('生产预览注册 SW、manifest/图标可访问、断网刷新可游玩本地单机', async ({
    page,
    context,
  }, testInfo) => {
    if (!TARGET_PROJECTS.includes(testInfo.project.name)) {
      test.skip(true, 'PWA 用例在桌面与 844×390 手机横屏工程运行');
    }
    test.setTimeout(90_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );

    const manifestResponse = await page.request.get(`${PREVIEW_URL}/manifest.webmanifest`);
    expect(manifestResponse.status()).toBe(200);
    const manifest = (await manifestResponse.json()) as {
      name: string;
      display: string;
      start_url: string;
      icons: Array<{ src: string }>;
    };
    expect(manifest.name).toBe('大众麻将');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    for (const icon of manifest.icons) {
      const iconResponse = await page.request.get(`${PREVIEW_URL}${icon.src}`);
      expect(iconResponse.status(), `图标 ${icon.src} 应可访问`).toBe(200);
    }

    await waitForServiceWorkerReady(page);
    const cachedPaths = await page.evaluate(async () => {
      const cache = await caches.open('mahjong-shell-v1');
      return (await cache.keys()).map((request) => new URL(request.url).pathname);
    });
    expect(cachedPaths).toContain('/index.html');
    expect(cachedPaths).toContain('/tiles/1m.png');
    expect(cachedPaths).toContain('/tiles/z7.png');
    expect(cachedPaths).toContain('/tiles/f8.png');
    expect(
      cachedPaths.filter((path) => /^\/(matchmake|health|api)(\/|$)/.test(path)),
      'SW 不应缓存联机/健康检查/API 路径',
    ).toEqual([]);

    // 断网刷新：导航回退到缓存 index.html，本地大厅可用
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('lobby-view')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    await expect(page.getByTestId('offline-banner')).toContainText('离线');
    await expect(page.getByTestId('onboarding-card')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 断网下补人机、开局并完成出牌，等待人机（Worker）行动
    await page.getByTestId('difficulty-easy').click();
    await page.getByTestId('fill-bot-all').click();
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible({ timeout: 15_000 });

    const selectable = page.locator(
      'button[data-testid^="hand-tile-"][data-selectable="true"]:not([disabled])',
    );
    await expect(selectable.first()).toBeVisible({ timeout: 15_000 });
    await selectable.first().click();
    await page.getByTestId('discard-button').click();
    await expect(page.getByTestId('river-0')).toHaveAttribute('data-discard-count', '1');

    await page.waitForFunction(
      () => {
        const total = Array.from(
          document.querySelectorAll('[data-testid^="river-"][data-discard-count]'),
        ).reduce(
          (sum, element) => sum + Number(element.getAttribute('data-discard-count') ?? '0'),
          0,
        );
        return total > 1 || document.querySelector('[data-testid="settlement-panel"]') !== null;
      },
      null,
      { timeout: 20_000 },
    );

    await context.setOffline(false);
    expect(pageErrors).toEqual([]);
  });

  test('在线入口离线提示与中文错误、恢复网络后提示消失', async ({ page, context }, testInfo) => {
    if (!TARGET_PROJECTS.includes(testInfo.project.name)) {
      test.skip(true, 'PWA 用例在桌面与 844×390 手机横屏工程运行');
    }
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await page.getByTestId('online-entry-button').click();
    await expect(page.getByTestId('online-entry-view')).toBeVisible();
    await expect(page.getByTestId('offline-banner')).toHaveCount(0);

    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('offline-banner')).toContainText('离线');

    await page.getByTestId('online-nickname-input').fill('离线牌友');
    await page.getByTestId('online-create-room').click();
    const errorBanner = page.getByTestId('error-banner');
    await expect(errorBanner).toBeVisible({ timeout: 15_000 });
    await expect(errorBanner).toContainText(/离线|网络|无法连接服务器/);
    await expect(page.getByTestId('online-entry-view')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await context.setOffline(false);
    await expect(page.getByTestId('offline-banner')).toBeHidden({ timeout: 5000 });
    await expect(page.getByTestId('online-entry-view')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
