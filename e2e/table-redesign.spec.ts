import { expect, test, type Locator, type Page } from '@playwright/test';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    body: document.body.scrollWidth > document.body.clientWidth,
  }));
  expect(overflow.document, '页面不应出现横向滚动').toBe(false);
  expect(overflow.body, 'body 不应出现横向滚动').toBe(false);
}

async function expectMinTouchTarget(locator: Locator, label: string): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, `${label} 应有可见布局盒`).not.toBeNull();
  expect(box!.width, `${label} 宽度应 ≥ 44px`).toBeGreaterThanOrEqual(43.5);
  expect(box!.height, `${label} 高度应 ≥ 44px`).toBeGreaterThanOrEqual(43.5);
}

async function expectWithinViewport(locator: Locator, page: Page, label: string): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, `${label} 应可见`).not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  expect(box!.x, `${label} 左边不应超出视口`).toBeGreaterThanOrEqual(-0.5);
  expect(box!.y, `${label} 上边不应超出视口`).toBeGreaterThanOrEqual(-0.5);
  expect(box!.x + box!.width, `${label} 右边不应超出视口`).toBeLessThanOrEqual(
    viewport!.width + 0.5,
  );
  expect(box!.y + box!.height, `${label} 下边不应超出视口`).toBeLessThanOrEqual(
    viewport!.height + 0.5,
  );
}

test.describe('牌桌体验重做（FR-15）', () => {
  test('在线牌桌：关闭页面后重开链接恢复、20 秒倒计时自动打出摸到的牌、悬浮菜单', async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', '在线计时/重连用例在桌面工程运行一次');
    test.setTimeout(90_000);
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    try {
      const page = await context.newPage();
      await page.goto('/');
      await page.getByTestId('online-entry-button').click();
      await page.getByTestId('online-nickname-input').fill('计时房主');
      await page.getByTestId('online-create-room').click();
      await expect(page.getByTestId('lobby-view')).toBeVisible({ timeout: 15_000 });
      const roomCode = (await page.getByTestId('online-room-code').textContent())!.trim();
      await page.getByTestId('fill-bot-all').click();
      await expect(page.getByTestId('start-game')).toBeEnabled();
      await page.getByTestId('start-game').click();
      await expect(page.getByTestId('table-view')).toBeVisible({ timeout: 15_000 });

      // 进入对局不再有整条顶部导航；只有悬浮菜单按钮
      await expect(page.getByTestId('table-topbar')).toHaveCount(0);
      await expect(page.getByTestId('table-menu-button')).toBeVisible();
      await expectNoHorizontalOverflow(page);

      const wallBefore = (await page.getByTestId('wall-remaining').textContent())!.trim();
      const roundBefore = (await page.getByTestId('round-label').textContent())!.trim();
      const drawnTile = await page
        .locator('[data-testid="hand-row"] button[data-source="drawn"]')
        .getAttribute('data-tile');
      expect(drawnTile).not.toBeNull();

      // 关闭页面后重新打开链接：localStorage 令牌 + 房间存活，恢复原座位与手牌
      await page.close();
      const reopened = await context.newPage();
      await reopened.goto(`/?room=${roomCode}`);
      await expect(reopened.getByTestId('table-view')).toBeVisible({ timeout: 25_000 });
      await expect(reopened.getByTestId('wall-remaining')).toHaveText(wallBefore);
      await expect(reopened.getByTestId('round-label')).toHaveText(roundBefore);
      await expect(reopened.getByTestId('table-menu-button')).toBeVisible();
      await expect(reopened.getByTestId('turn-timer')).toBeVisible({ timeout: 10_000 });
      expect(
        await reopened.evaluate(() => localStorage.getItem('mahjong.online.resume')),
      ).not.toBeNull();

      // 20 秒倒计时到期自动打出摸到的牌（river-0 是房主自己的牌河）
      const riverBefore = Number(
        (await reopened.getByTestId('river-0').getAttribute('data-discard-count')) ?? '0',
      );
      await expect
        .poll(
          async () =>
            Number(
              (await reopened.getByTestId('river-0').getAttribute('data-discard-count')) ?? '0',
            ),
          { timeout: 28_000, intervals: [200, 400, 500] },
        )
        .toBeGreaterThan(riverBefore);
      const firstDiscard = await reopened
        .getByTestId('river-0')
        .locator('[data-tile]')
        .first()
        .getAttribute('data-tile');
      expect(firstDiscard).toBe(drawnTile);

      // 悬浮退出菜单包含房间码、离开与解散（房主）
      await reopened.getByTestId('table-menu-button').click();
      await expect(reopened.getByTestId('table-menu')).toBeVisible();
      await expect(reopened.getByTestId('table-room-code')).toContainText(roomCode);
      await expect(reopened.getByTestId('table-leave-room')).toBeVisible();
      await expect(reopened.getByTestId('dissolve-room')).toBeVisible();
      await reopened.getByTestId('dissolve-room').click();
      await expect(reopened.getByTestId('dissolve-dialog')).toBeVisible();
      await reopened.getByTestId('dissolve-confirm').click();
      await expect(reopened.getByTestId('online-room-closed')).toBeVisible({ timeout: 10_000 });
    } finally {
      await context.close();
    }
  });

  test('牌桌布局：无顶栏、悬浮菜单与横屏移动端无溢出/触控目标', async ({ page }, testInfo) => {
    if (!['desktop-chromium', 'mobile-844x390', 'mobile-667x375'].includes(testInfo.project.name)) {
      test.skip(true, '牌桌布局用例在桌面与 844×390/667×375 手机横屏工程运行');
    }
    test.setTimeout(60_000);
    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await page.getByTestId('fill-bot-all').click();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible({ timeout: 15_000 });

    await expect(page.getByTestId('table-topbar')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    const menuButton = page.getByTestId('table-menu-button');
    await expect(menuButton).toBeVisible();
    await expectWithinViewport(menuButton, page, '悬浮菜单按钮');
    await expectMinTouchTarget(menuButton, '悬浮菜单按钮');
    await expectWithinViewport(page.getByTestId('hand-row'), page, '手牌区');
    await expectWithinViewport(page.getByTestId('action-bar'), page, '操作栏');
    const handTiles = page.locator('[data-testid="hand-row"] button');
    await expect(handTiles.first()).toBeVisible();
    const lastTileBox = await handTiles.last().boundingBox();
    const viewport = page.viewportSize()!;
    expect(lastTileBox).not.toBeNull();
    expect(lastTileBox!.x + lastTileBox!.width).toBeLessThanOrEqual(viewport.width + 0.5);
    await expectMinTouchTarget(handTiles.first(), '手牌');

    await menuButton.click();
    await expect(page.getByTestId('table-menu')).toBeVisible();
    const rulesButton = page.getByTestId('rules-button');
    const soundButton = page.getByTestId('sound-toggle');
    await expect(rulesButton).toBeVisible();
    await expect(soundButton).toBeVisible();
    await expectMinTouchTarget(rulesButton, '菜单规则按钮');
    await expectMinTouchTarget(soundButton, '菜单音效按钮');
    await expect(page.getByTestId('table-menu-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('table-menu')).toHaveCount(0);
    await expect(menuButton).toBeFocused();
    await expectNoHorizontalOverflow(page);
  });
});
