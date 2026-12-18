import { expect, test, type Page } from '@playwright/test';

const TARGET_PROJECTS = ['desktop-chromium', 'mobile-844x390', 'mobile-667x375'];

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    body: document.body.scrollWidth > document.body.clientWidth,
  }));
  expect(overflow.document, '页面不应出现横向滚动').toBe(false);
  expect(overflow.body, 'body 不应出现横向滚动').toBe(false);
}

async function clickIfReady(locator: ReturnType<Page['getByTestId']>): Promise<boolean> {
  try {
    if ((await locator.count()) === 0) return false;
    const first = locator.first();
    if (!(await first.isVisible()) || !(await first.isEnabled())) return false;
    await first.click({ timeout: 1200 });
    return true;
  } catch {
    return false;
  }
}

test.describe('手牌助手与桌面公开牌（FR-16）', () => {
  test('助手显示向听/推荐/花牌计数，打开番型表（82 种与分组计数），桌面公开牌放大且移动端不溢出', async ({
    page,
  }, testInfo) => {
    if (!TARGET_PROJECTS.includes(testInfo.project.name)) {
      test.skip(true, '助手与桌面尺寸用例在桌面与 844×390/667×375 手机横屏工程运行');
    }
    test.setTimeout(60_000);
    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await page.getByTestId('fill-bot-all').click();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible({ timeout: 15_000 });

    const assistant = page.getByTestId('hand-assistant');
    await expect(assistant).toBeVisible();
    await expect(page.getByTestId('assistant-status')).toContainText(/向听|听牌|可胡牌/);
    await expect(page.getByTestId('assistant-flowers')).toContainText('花牌');
    await expect(page.getByTestId('assistant-min-fan')).toContainText('8 番起和');
    await expect(page.getByTestId('assistant-recommend')).toBeVisible();
    const recommendedTiles = page.locator('[data-testid="hand-row"] [data-recommended="true"]');
    expect(await recommendedTiles.count()).toBeGreaterThan(0);
    await expectNoHorizontalOverflow(page);

    // 打开番型表：82 种、88 番 7 种、当前规则摘要、Esc 关闭并恢复焦点
    const fanTableButton = page.getByTestId('assistant-fan-table-button');
    await fanTableButton.focus();
    await fanTableButton.click();
    const dialog = page.getByTestId('fan-table-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('fan-table-total')).toContainText('82');
    await expect(page.getByTestId('fan-group-88')).toContainText('7 种');
    await expect(page.getByTestId('fan-table-summary')).toContainText('标准国标');
    await expect(page.getByTestId('fan-table-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(fanTableButton).toBeFocused();

    // 桌面公开牌/牌河/花牌尺寸明显放大；手机保持紧凑
    if (testInfo.project.name === 'desktop-chromium') {
      const tileVars = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return {
          river: Number.parseFloat(style.getPropertyValue('--tile-river')),
          meld: Number.parseFloat(style.getPropertyValue('--tile-meld')),
          flower: Number.parseFloat(style.getPropertyValue('--tile-flower')),
        };
      });
      expect(tileVars.river).toBeGreaterThanOrEqual(30);
      expect(tileVars.meld).toBeGreaterThanOrEqual(32);
      expect(tileVars.flower).toBeGreaterThanOrEqual(30);
    }

    // 打出一张牌，等牌河出现后检查实际渲染尺寸
    const selectable = page.locator(
      'button[data-testid^="hand-tile-"][data-selectable="true"]:not([disabled])',
    );
    await expect(selectable.first()).toBeVisible();
    await selectable.first().click();
    await clickIfReady(page.getByTestId('discard-button'));
    await expect(page.getByTestId('river-0').locator('[data-tile]').first()).toBeVisible({
      timeout: 10_000,
    });
    const riverBox = await page.getByTestId('river-0').locator('.river-tile').first().boundingBox();
    expect(riverBox).not.toBeNull();
    if (testInfo.project.name === 'desktop-chromium') {
      expect(riverBox!.width).toBeGreaterThanOrEqual(30);
    } else {
      expect(riverBox!.width).toBeGreaterThanOrEqual(14);
      expect(riverBox!.width).toBeLessThanOrEqual(32);
    }
    await expectNoHorizontalOverflow(page);
  });

  test('外部入口：退出菜单内也可打开番型表', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', '菜单入口用例在桌面工程运行一次');
    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await page.getByTestId('fill-bot-all').click();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible();
    await page.getByTestId('table-menu-button').click();
    await page.getByTestId('fan-table-button').click();
    await expect(page.getByTestId('fan-table-dialog')).toBeVisible();
    await expect(page.getByTestId('fan-table-summary')).toContainText('底分 8');
    await page.getByTestId('fan-table-close').click();
    await expect(page.getByTestId('fan-table-dialog')).toHaveCount(0);
  });
});
