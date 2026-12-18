import { expect, test, type Locator, type Page } from '@playwright/test';

const TARGET_PROJECTS = ['desktop-chromium', 'mobile-844x390'];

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

function parseCssTimeToMs(raw: string): number[] {
  return raw.split(',').map((value) => {
    const trimmed = value.trim();
    return trimmed.endsWith('ms') ? Number.parseFloat(trimmed) : Number.parseFloat(trimmed) * 1000;
  });
}

async function focusedInside(page: Page, testId: string): Promise<boolean> {
  return page.evaluate(
    (id) => document.activeElement?.closest(`[data-testid="${id}"]`) !== null,
    testId,
  );
}

test.describe('体验完善与无障碍（FR-12）', () => {
  test('规则说明：分节内容、滚动、Esc/遮罩关闭、焦点陷阱与恢复', async ({ page }, testInfo) => {
    if (!TARGET_PROJECTS.includes(testInfo.project.name)) {
      test.skip(true, '体验用例在桌面与 844×390 手机横屏工程运行');
    }
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const rulesButton = page.getByTestId('rules-button');
    await expect(rulesButton).toBeVisible();
    await expectMinTouchTarget(rulesButton, '规则说明按钮');
    await expectMinTouchTarget(page.getByTestId('sound-toggle'), '音效开关');
    await expectMinTouchTarget(page.getByTestId('onboarding-rules'), '引导查看规则按钮');
    await expectMinTouchTarget(page.getByTestId('onboarding-dismiss'), '引导知道了按钮');

    await rulesButton.focus();
    await rulesButton.click();
    const dialog = page.getByTestId('rules-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('role', 'dialog');
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByTestId('rules-close')).toBeFocused();

    const bodyText = await page.getByTestId('rules-body').innerText();
    for (const keyword of [
      '144 张',
      '8 张花牌',
      '82 番',
      '8 番起和',
      '底分为 8',
      '轮庄',
      '截胡',
      '暗杠',
      '抢杠和',
      '补牌',
      '15 秒',
      '4 张背面',
      '点“出牌”',
      '横屏',
      '音效开关',
      '房间码',
      '回放',
    ]) {
      expect(bodyText, `规则内容应包含：${keyword}`).toContain(keyword);
    }

    const scrollMetrics = await page.getByTestId('rules-body').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return {
        overflowY: getComputedStyle(element).overflowY,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        scrollTop: element.scrollTop,
      };
    });
    expect(scrollMetrics.overflowY).toBe('auto');
    expect(scrollMetrics.scrollHeight).toBeGreaterThanOrEqual(scrollMetrics.clientHeight);
    if (scrollMetrics.scrollHeight > scrollMetrics.clientHeight) {
      expect(scrollMetrics.scrollTop).toBeGreaterThan(0);
    }

    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(dialogBox!.x).toBeGreaterThanOrEqual(-0.5);
    expect(dialogBox!.y).toBeGreaterThanOrEqual(-0.5);
    expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(viewport!.width + 0.5);
    expect(dialogBox!.y + dialogBox!.height).toBeLessThanOrEqual(viewport!.height + 0.5);
    await expectNoHorizontalOverflow(page);
    await expectMinTouchTarget(page.getByTestId('rules-close'), '规则关闭按钮');

    // 焦点陷阱：Tab/Shift+Tab 均留在对话框内
    for (let index = 0; index < 3; index += 1) {
      await page.keyboard.press('Tab');
      expect(await focusedInside(page, 'rules-dialog'), 'Tab 应留在规则对话框内').toBe(true);
      await page.keyboard.press('Shift+Tab');
      expect(await focusedInside(page, 'rules-dialog'), 'Shift+Tab 应留在规则对话框内').toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(rulesButton).toBeFocused();

    // 遮罩点击关闭并恢复焦点
    await rulesButton.click();
    await expect(dialog).toBeVisible();
    await page.locator('.dialog-backdrop').click({ position: { x: 4, y: 4 } });
    await expect(dialog).toBeHidden();
    await expect(rulesButton).toBeFocused();
    expect(pageErrors).toEqual([]);
  });

  test('首次欢迎提示：本地显示、在线不重复、关闭持久化与手动查看规则', async ({
    page,
  }, testInfo) => {
    if (!TARGET_PROJECTS.includes(testInfo.project.name)) {
      test.skip(true, '体验用例在桌面与 844×390 手机横屏工程运行');
    }
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    const onboarding = page.getByTestId('onboarding-card');
    await expect(onboarding).toBeVisible();
    await expect(onboarding).toContainText('第一次来');

    // 在线入口不重复首次引导，但可查看规则说明
    await page.getByTestId('online-entry-button').click();
    await expect(page.getByTestId('online-entry-view')).toBeVisible();
    await expect(page.getByTestId('onboarding-card')).toHaveCount(0);
    await page.getByTestId('rules-button').click();
    await expect(page.getByTestId('rules-dialog')).toBeVisible();
    await page.getByTestId('rules-close').click();
    await expect(page.getByTestId('rules-dialog')).toBeHidden();
    await page.getByTestId('online-back-to-local').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();

    // 本地大厅仍显示，关闭后写入 localStorage
    await expect(onboarding).toBeVisible();
    await page.getByTestId('onboarding-dismiss').click();
    await expect(onboarding).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('mahjong.onboarding.dismissed'))).toBe(
      '1',
    );

    await page.reload();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('onboarding-card')).toHaveCount(0);
    const rulesButton = page.getByTestId('rules-button');
    await expect(rulesButton).toBeVisible();
    await rulesButton.click();
    await expect(page.getByTestId('rules-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('rules-dialog')).toBeHidden();
    await expect(rulesButton).toBeFocused();
    expect(pageErrors).toEqual([]);
  });

  test('音效开关：aria-pressed、localStorage 持久化、大厅与牌桌共用', async ({
    page,
  }, testInfo) => {
    if (!TARGET_PROJECTS.includes(testInfo.project.name)) {
      test.skip(true, '体验用例在桌面与 844×390 手机横屏工程运行');
    }
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    const toggle = page.getByTestId('sound-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toContainText('音效开');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toContainText('音效关');
    expect(await page.evaluate(() => localStorage.getItem('mahjong.settings.sound'))).toBe('off');

    await page.reload();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    const reloadedToggle = page.getByTestId('sound-toggle');
    await expect(reloadedToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(reloadedToggle).toContainText('音效关');

    await reloadedToggle.click();
    await expect(reloadedToggle).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => localStorage.getItem('mahjong.settings.sound'))).toBe('on');

    await page.getByTestId('difficulty-easy').click();
    await page.getByTestId('fill-bot-all').click();
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible();

    await page.getByTestId('table-menu-button').click();
    await expect(page.getByTestId('table-menu')).toBeVisible();
    const tableToggle = page.getByTestId('table-view').getByTestId('sound-toggle');
    await expect(tableToggle).toHaveAttribute('aria-pressed', 'true');
    await expectMinTouchTarget(tableToggle, '牌桌音效开关');
    await tableToggle.click();
    await expect(tableToggle).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('mahjong.settings.sound'))).toBe('off');

    const tableRulesButton = page.getByTestId('table-view').getByTestId('rules-button');
    await expect(tableRulesButton).toBeVisible();
    await expectMinTouchTarget(tableRulesButton, '牌桌规则按钮');
    await tableRulesButton.click();
    await expect(page.getByTestId('rules-dialog')).toBeVisible();
    await page.getByTestId('rules-close').click();
    await expect(page.getByTestId('rules-dialog')).toBeHidden();
    await expect(tableRulesButton).toBeFocused();
    await expectNoHorizontalOverflow(page);
    expect(pageErrors).toEqual([]);
  });

  test('记录与回放对话框焦点陷阱与关闭恢复；reduced-motion 缩短动效', async ({
    page,
  }, testInfo) => {
    if (!TARGET_PROJECTS.includes(testInfo.project.name)) {
      test.skip(true, '体验用例在桌面与 844×390 手机横屏工程运行');
    }
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();

    const onboardingAnimation = await page
      .getByTestId('onboarding-card')
      .evaluate((element) => getComputedStyle(element).animationDuration);
    expect(
      parseCssTimeToMs(onboardingAnimation).every((value) => Number.isFinite(value) && value < 1),
    ).toBe(true);
    const toggleTransition = await page
      .getByTestId('sound-toggle')
      .evaluate((element) => getComputedStyle(element).transitionDuration);
    expect(
      parseCssTimeToMs(toggleTransition).every((value) => Number.isFinite(value) && value < 1),
    ).toBe(true);

    const recordsButton = page.getByTestId('records-button');
    await recordsButton.focus();
    await recordsButton.click();
    const recordsDialog = page.getByTestId('records-dialog');
    await expect(recordsDialog).toBeVisible();
    await expect(page.getByTestId('records-close')).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await focusedInside(page, 'records-dialog')).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect(await focusedInside(page, 'records-dialog')).toBe(true);
    await page.keyboard.press('Escape');
    await expect(recordsDialog).toBeHidden();
    await expect(recordsButton).toBeFocused();

    const replaysButton = page.getByTestId('replays-button');
    await replaysButton.focus();
    await replaysButton.click();
    const replaysDialog = page.getByTestId('replays-dialog');
    await expect(replaysDialog).toBeVisible();
    await expect(page.getByTestId('replays-close')).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await focusedInside(page, 'replays-dialog')).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect(await focusedInside(page, 'replays-dialog')).toBe(true);
    const dialogAnimation = await replaysDialog.evaluate(
      (element) => getComputedStyle(element).animationDuration,
    );
    expect(
      parseCssTimeToMs(dialogAnimation).every((value) => Number.isFinite(value) && value < 1),
    ).toBe(true);
    await page.keyboard.press('Escape');
    await expect(replaysDialog).toBeHidden();
    await expect(replaysButton).toBeFocused();
    expect(pageErrors).toEqual([]);
  });

  test('联机大厅：解散确认焦点陷阱与 Esc 取消后焦点恢复', async ({ page }, testInfo) => {
    if (testInfo.project.name !== 'desktop-chromium') {
      test.skip(true, '联机焦点用例在桌面工程运行');
    }
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await page.getByTestId('online-entry-button').click();
    await expect(page.getByTestId('online-entry-view')).toBeVisible();
    await page.getByTestId('online-nickname-input').fill('焦点牌友');
    await page.getByTestId('online-create-room').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('online-room-code')).toBeVisible();

    const dissolveButton = page.getByTestId('dissolve-room');
    await dissolveButton.focus();
    await dissolveButton.click();
    const dialogue = page.getByTestId('dissolve-dialog');
    await expect(dialogue).toBeVisible();
    await expect(page.getByTestId('dissolve-cancel')).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await focusedInside(page, 'dissolve-dialog')).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect(await focusedInside(page, 'dissolve-dialog')).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialogue).toBeHidden();
    await expect(dissolveButton).toBeFocused();
    expect(pageErrors).toEqual([]);
  });
});
