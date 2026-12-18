import { defineConfig, devices } from '@playwright/test';

// E2E 使用短人机延迟保持全量回归耗时可控；生产默认 1–10 秒（FR-16）。
const E2E_BOT_DELAY_ENV = {
  BOT_DELAY_MIN_MS: '20',
  BOT_DELAY_MAX_MS: '60',
  VITE_BOT_DELAY_MIN_MS: '20',
  VITE_BOT_DELAY_MAX_MS: '60',
};

const MOBILE_LANDSCAPE_VIEWPORTS = [
  { name: 'mobile-667x375', width: 667, height: 375 },
  { name: 'mobile-844x390', width: 844, height: 390 },
  { name: 'mobile-915x412', width: 915, height: 412 },
] as const;

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: 'pnpm --filter @mahjong/server run start',
      url: 'http://127.0.0.1:2567/health',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: E2E_BOT_DELAY_ENV,
    },
    {
      command: 'pnpm --filter @mahjong/web run dev',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: E2E_BOT_DELAY_ENV,
    },
    {
      command: 'pnpm --filter @mahjong/web run build && pnpm --filter @mahjong/web run preview',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: E2E_BOT_DELAY_ENV,
    },
  ],
  projects: [
    {
      name: 'desktop-chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
      },
    },
    ...MOBILE_LANDSCAPE_VIEWPORTS.map(({ name, width, height }) => ({
      name,
      use: {
        browserName: 'chromium' as const,
        viewport: { width, height },
        isMobile: true,
        hasTouch: true,
      },
    })),
  ],
});
