import { expect, test } from '@playwright/test';

test('首页在桌面与手机横屏视口可加载且无横向溢出', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByTestId('app-root')).toBeVisible();
  await expect(page.getByRole('heading', { name: '大众麻将' })).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow, '页面不应出现横向滚动').toBe(false);
});
