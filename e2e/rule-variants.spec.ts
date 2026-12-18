import { expect, test, type Locator, type Page } from '@playwright/test';
import { waitForLocalSave } from './localSaveHelpers';
import { waitForLocalReplays } from './replayHelpers';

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

async function clickIfReady(locator: Locator): Promise<boolean> {
  try {
    if ((await locator.count()) === 0) return false;
    const first = locator.first();
    if (!(await first.isVisible()) || !(await first.isEnabled())) return false;
    await first.click({ timeout: 1500 });
    return true;
  } catch {
    return false;
  }
}

async function playHandByClicks(page: Page): Promise<void> {
  const settlement = page.getByTestId('settlement-panel');
  const hu = page.getByTestId('action-hu');
  const pass = page.getByTestId('action-pass');
  const discard = page.getByTestId('discard-button');
  const selectable = page.locator(
    'button[data-testid^="hand-tile-"][data-selectable="true"]:not([disabled])',
  );
  const deadline = Date.now() + 100_000;
  while (!(await settlement.isVisible())) {
    if (Date.now() > deadline) throw new Error('本地整局未在限定时间内到达结算');
    if (await clickIfReady(hu)) {
      await page.waitForTimeout(30);
      continue;
    }
    if (await clickIfReady(pass)) {
      await page.waitForTimeout(30);
      continue;
    }
    if (await clickIfReady(discard)) {
      await page.waitForTimeout(30);
      continue;
    }
    if (await clickIfReady(selectable)) {
      continue;
    }
    await page.waitForTimeout(40);
  }
}

test.describe('规则变体（FR-13）', () => {
  test('本地：大厅切换/禁用抢杠和、存档恢复、结算/记录/回放标签与跨局切换', async ({
    page,
  }, testInfo) => {
    if (!TARGET_PROJECTS.includes(testInfo.project.name)) {
      test.skip(true, '规则变体用例在桌面与 844×390 手机横屏工程运行');
    }
    test.setTimeout(180_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    const rulesPanel = page.getByTestId('lobby-rules-panel');
    await expect(rulesPanel).toBeVisible();
    await expect(page.getByTestId('rule-preset-standard')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('rule-robbing-kong')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('rule-current-label')).toContainText('标准国标 · 8 番起和');
    await expect(page.getByTestId('lobby-rules-note')).toContainText('8 番起和');
    await expectNoHorizontalOverflow(page);
    await expectMinTouchTarget(page.getByTestId('rule-preset-casual'), '休闲规则按钮');
    await expectMinTouchTarget(page.getByTestId('rule-robbing-kong'), '抢杠和开关');

    // 切换为休闲 4 番 + 关闭抢杠和
    await page.getByTestId('rule-preset-casual').click();
    await expect(page.getByTestId('rule-preset-casual')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('rule-preset-standard')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('rule-current-label')).toContainText('休闲 4 番 · 4 番起和');
    await page.getByTestId('rule-robbing-kong').click();
    await expect(page.getByTestId('rule-robbing-kong')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('rule-robbing-kong')).toContainText('不允许');
    await expect(page.getByTestId('rule-current-label')).toContainText('不可抢杠和');
    await expect(page.getByTestId('lobby-rules-note')).toContainText('不可抢杠和');

    await page.getByTestId('difficulty-easy').click();
    await page.getByTestId('fill-bot-all').click();
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible();
    const tableRule = page.getByTestId('table-rule-label');
    await expect(tableRule).toContainText('休闲 4 番');
    await expect(tableRule).toHaveAttribute('title', /不可抢杠和/);
    await expectNoHorizontalOverflow(page);

    const saved = await waitForLocalSave(
      page,
      (record) =>
        record.room.status === 'playing' &&
        record.room.ruleConfig?.minFan === 4 &&
        record.room.ruleConfig?.allowRobbingKong === false,
    );
    expect(saved.room.ruleConfig?.allowMultipleWinners).toBe(false);

    // 刷新恢复仍保持变体规则
    await page.reload();
    await expect(page.getByTestId('table-view')).toBeVisible();
    await expect(page.getByTestId('table-rule-label')).toContainText('休闲 4 番');
    await expect(page.getByTestId('table-rule-label')).toHaveAttribute('title', /不可抢杠和/);
    await page.getByTestId('table-menu-button').click();
    await expect(page.getByTestId('table-menu')).toBeVisible();
    await page.getByTestId('rules-button').click();
    await expect(page.getByTestId('rules-dialog')).toBeVisible();
    await expect(page.getByTestId('rules-body')).toContainText('规则变体');
    await expect(page.getByTestId('rules-body')).toContainText('休闲 4 番');
    await page.getByTestId('rules-close').click();
    await expect(page.getByTestId('rules-dialog')).toBeHidden();
    await page.getByTestId('table-menu-close').click();
    await expect(page.getByTestId('table-menu')).toHaveCount(0);

    // 完成一局：结算/记录/回放展示当手规则
    await playHandByClicks(page);
    await expect(page.getByTestId('settlement-panel')).toBeVisible();
    await expect(page.getByTestId('settlement-rule-label')).toContainText('休闲 4 番');
    await expect(page.getByTestId('settlement-rule-label')).toContainText('不可抢杠和');
    await page.getByTestId('return-lobby').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('rule-preset-casual')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('rule-robbing-kong')).toHaveAttribute('aria-pressed', 'false');

    await page.getByTestId('records-button').click();
    await expect(page.getByTestId('records-dialog')).toBeVisible();
    await expect(page.getByTestId('record-rule-label').first()).toContainText('休闲 4 番');
    await page.getByTestId('records-close').click();
    await expect(page.getByTestId('records-dialog')).toBeHidden();

    const replays = await waitForLocalReplays(page, 1);
    expect((replays[0] as { ruleConfig?: unknown }).ruleConfig).toEqual({
      minFan: 4,
      allowMultipleWinners: false,
      allowRobbingKong: false,
    });
    await page.getByTestId('replays-button').click();
    await expect(page.getByTestId('replays-dialog')).toBeVisible();
    await expect(page.getByTestId('replay-item')).toHaveCount(1);
    await expect(page.getByTestId('replay-rule-label')).toContainText('休闲 4 番');
    await expect(page.getByTestId('replay-rule-label')).toContainText('不可抢杠和');
    await page.getByTestId('replay-open').click();
    await expect(page.getByTestId('replay-player')).toBeVisible();
    await expect(page.getByTestId('replay-rule-label')).toContainText('休闲 4 番');
    await expect(page.getByTestId('replay-rule-label')).toHaveAttribute('title', /不可抢杠和/);
    await page.getByTestId('replay-close').click();
    await expect(page.getByTestId('replays-dialog')).toBeVisible();
    await page.getByTestId('replays-close').click();
    await expect(page.getByTestId('replays-dialog')).toBeHidden();

    // 返回大厅后跨局切换为无门槛，下一局生效并随存档恢复
    await page.getByTestId('rule-preset-open').click();
    await expect(page.getByTestId('rule-preset-open')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('rule-current-label')).toContainText('无门槛 · 0 番起和');
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible();
    await expect(page.getByTestId('table-rule-label')).toContainText('无门槛');
    await waitForLocalSave(
      page,
      (record) =>
        record.room.status === 'playing' &&
        record.room.ruleConfig?.minFan === 0 &&
        record.room.ruleConfig?.allowRobbingKong === false,
    );
    await page.reload();
    await expect(page.getByTestId('table-view')).toBeVisible();
    await expect(page.getByTestId('table-rule-label')).toContainText('无门槛');
    expect(pageErrors).toEqual([]);
  });

  test('联机：仅房主可改规则，非房主只读同步，开局后牌桌展示当前规则', async ({
    browser,
  }, testInfo) => {
    if (testInfo.project.name !== 'desktop-chromium') {
      test.skip(true, '联机双上下文规则用例在桌面工程运行');
    }
    test.setTimeout(90_000);
    const hostContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const guestContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const pageErrors: string[] = [];
    host.on('pageerror', (error) => pageErrors.push(`host: ${error.message}`));
    guest.on('pageerror', (error) => pageErrors.push(`guest: ${error.message}`));

    try {
      await host.goto('/');
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      await host.getByTestId('online-entry-button').click();
      await host.getByTestId('online-nickname-input').fill('房主甲');
      await host.getByTestId('online-create-room').click();
      await expect(host.getByTestId('online-room-code')).toBeVisible();
      const roomCode = (await host.getByTestId('online-room-code').textContent())!.trim();

      await guest.goto(`/?room=${roomCode}`);
      await expect(guest.getByTestId('online-entry-view')).toBeVisible();
      await guest.getByTestId('online-nickname-input').fill('牌友乙');
      await guest.getByTestId('online-join-room').click();
      await expect(guest.getByTestId('lobby-view')).toBeVisible();
      await expect(guest.getByTestId('online-room-code')).toHaveText(roomCode);
      await expect(host.getByTestId('seat-1')).toContainText('牌友乙');

      await expect(host.getByTestId('rule-preset-standard')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(guest.getByTestId('rule-readonly-label')).toContainText('标准国标');
      await expect(guest.getByTestId('rule-preset-standard')).toHaveCount(0);
      await expect(guest.getByTestId('rule-robbing-kong')).toHaveCount(0);

      await host.getByTestId('rule-preset-casual').click();
      await host.getByTestId('rule-robbing-kong').click();
      await expect(host.getByTestId('rule-current-label')).toContainText('休闲 4 番');
      await expect(host.getByTestId('rule-current-label')).toContainText('不可抢杠和');
      await expect(guest.getByTestId('rule-readonly-label')).toContainText('休闲 4 番');
      await expect(guest.getByTestId('rule-readonly-label')).toContainText('不可抢杠和');

      await host.getByTestId('fill-bot-all').click();
      await expect(host.getByTestId('start-game')).toBeEnabled();
      await host.getByTestId('start-game').click();
      await expect(host.getByTestId('table-view')).toBeVisible();
      await expect(guest.getByTestId('table-view')).toBeVisible();
      await expect(host.getByTestId('table-rule-label')).toContainText('休闲 4 番');
      await expect(host.getByTestId('table-rule-label')).toHaveAttribute('title', /不可抢杠和/);
      await expect(guest.getByTestId('table-rule-label')).toContainText('休闲 4 番');
      await expect(guest.getByTestId('table-rule-label')).toHaveAttribute('title', /不可抢杠和/);

      await host.getByTestId('table-menu-button').click();
      await expect(host.getByTestId('table-menu')).toBeVisible();
      await host.getByTestId('dissolve-room').click();
      await expect(host.getByTestId('dissolve-dialog')).toBeVisible();
      await host.getByTestId('dissolve-confirm').click();
      await expect(host.getByTestId('online-room-closed')).toBeVisible({ timeout: 10_000 });
      expect(pageErrors).toEqual([]);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
