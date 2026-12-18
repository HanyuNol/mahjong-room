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

async function playOnlineToSettlement(pages: Page[]): Promise<void> {
  const deadline = Date.now() + 100_000;
  while (Date.now() < deadline) {
    let allSettled = true;
    for (const page of pages) {
      if (
        !(await page
          .getByTestId('settlement-panel')
          .isVisible()
          .catch(() => false))
      ) {
        allSettled = false;
        break;
      }
    }
    if (allSettled) return;
    for (const page of pages) {
      if (
        await page
          .getByTestId('settlement-panel')
          .isVisible()
          .catch(() => false)
      )
        continue;
      if (await clickIfReady(page.getByTestId('action-hu'))) {
        await page.waitForTimeout(30);
        continue;
      }
      if (await clickIfReady(page.getByTestId('action-pass'))) {
        await page.waitForTimeout(30);
        continue;
      }
      if (await clickIfReady(page.getByTestId('discard-button'))) {
        await page.waitForTimeout(30);
        continue;
      }
      await clickIfReady(
        page.locator('button[data-testid^="hand-tile-"][data-selectable="true"]:not([disabled])'),
      );
    }
    await pages[0]!.waitForTimeout(50);
  }
  throw new Error('在线牌局未在限定时间内到达结算');
}

function uniqueSuffix(): string {
  const time = Date.now().toString(36);
  const random = Math.floor(Math.random() * 100_000)
    .toString(36)
    .padStart(4, '0');
  return `${time}${random}`.slice(-10);
}

test.describe('账号与云端战绩（FR-14）', () => {
  test('账号：注册隐私说明/刷新保持/改昵称/登出/错误登录/删除账号与移动端对话框', async ({
    page,
  }, testInfo) => {
    if (!TARGET_PROJECTS.includes(testInfo.project.name)) {
      test.skip(true, '账号用例在桌面与 844×390 手机横屏工程运行');
    }
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const suffix = uniqueSuffix();
    const username = `e2e_${suffix}`;
    const password = 'password123';
    const nickname = `牌友${suffix.slice(-4)}`;
    const nextNickname = `新${suffix.slice(-4)}`;

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('account-panel')).toBeVisible();
    await expect(page.getByTestId('account-button')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectMinTouchTarget(page.getByTestId('account-button'), '账号入口');

    // 打开登录/注册对话框（Esc 关闭、焦点恢复）
    await page.getByTestId('account-button').click();
    const authDialog = page.getByTestId('auth-dialog');
    await expect(authDialog).toBeVisible();
    await expect(authDialog).toHaveAttribute('role', 'dialog');
    await expect(authDialog).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByTestId('auth-privacy')).toContainText('隐私说明');
    await expect(page.getByTestId('auth-privacy')).toContainText('不收集邮箱');
    await expect(page.getByTestId('auth-privacy')).toContainText('不会展示给其他玩家');
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press('Escape');
    await expect(authDialog).toBeHidden();
    await expect(page.getByTestId('account-button')).toBeFocused();

    // 注册（隐私最小化：仅用户名/密码/昵称）
    await page.getByTestId('account-button').click();
    await expect(authDialog).toBeVisible();
    await expectMinTouchTarget(page.getByTestId('auth-close'), '登录弹窗关闭按钮');
    await expectMinTouchTarget(page.getByTestId('auth-submit'), '登录弹窗提交按钮');
    await page.getByTestId('auth-mode-register').click();
    await page.getByTestId('auth-username').fill(username);
    await page.getByTestId('auth-password').fill(password);
    await page.getByTestId('auth-confirm-password').fill(password);
    await page.getByTestId('auth-nickname').fill(nickname);
    await page.getByTestId('auth-submit').click();
    await expect(authDialog).toBeHidden();
    await expect(page.getByTestId('account-status')).toContainText(nickname);
    await expect(page.getByTestId('cloud-records-button')).toBeVisible();
    await expect(page.getByTestId('account-settings-button')).toBeVisible();
    // 登录用户名不出现在大厅公开区域
    await expect(page.getByTestId('lobby-view')).not.toContainText(username);

    // 刷新后 Cookie 保持登录态
    await page.reload();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('account-status')).toContainText(nickname);
    await expect(page.getByTestId('lobby-view')).not.toContainText(username);

    // 我的战绩初始为空
    await page.getByTestId('cloud-records-button').click();
    const cloudDialog = page.getByTestId('cloud-records-dialog');
    await expect(cloudDialog).toBeVisible();
    await expect(page.getByTestId('cloud-summary-hands')).toHaveText('0');
    await expect(page.getByTestId('cloud-records-empty')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByTestId('cloud-records-close').click();
    await expect(cloudDialog).toBeHidden();

    // 账号设置：用户名仅本人可见、修改展示昵称
    await page.getByTestId('account-settings-button').click();
    const accountDialog = page.getByTestId('account-dialog');
    await expect(accountDialog).toBeVisible();
    await expect(page.getByTestId('account-username')).toHaveText(username);
    await expectNoHorizontalOverflow(page);
    await expectMinTouchTarget(page.getByTestId('account-close'), '账号设置关闭按钮');
    await page.getByTestId('account-nickname').fill(nextNickname);
    await page.getByTestId('account-nickname-save').click();
    await expect(page.getByTestId('account-nickname-status')).toContainText('昵称已保存');
    await page.getByTestId('account-close').click();
    await expect(accountDialog).toBeHidden();
    await expect(page.getByTestId('account-status')).toContainText(nextNickname);

    // 退出登录后回到访客
    await page.getByTestId('logout-button').click();
    await expect(page.getByTestId('account-button')).toBeVisible();
    await expect(page.getByTestId('cloud-records-button')).toHaveCount(0);

    // 错误密码中文错误，正确密码重新登录
    await page.getByTestId('account-button').click();
    await expect(authDialog).toBeVisible();
    await page.getByTestId('auth-username').fill(username);
    await page.getByTestId('auth-password').fill('wrongpassword');
    await page.getByTestId('auth-submit').click();
    await expect(page.getByTestId('auth-error')).toContainText('用户名或密码错误');
    await page.getByTestId('auth-password').fill(password);
    await page.getByTestId('auth-submit').click();
    await expect(authDialog).toBeHidden();
    await expect(page.getByTestId('account-status')).toContainText(nextNickname);

    // 删除账号（密码确认）后回到访客，旧账号无法登录
    await page.getByTestId('account-settings-button').click();
    await expect(accountDialog).toBeVisible();
    await page.getByTestId('account-delete').click();
    await page.getByTestId('account-delete-password').fill(password);
    await page.getByTestId('account-delete-confirm').click();
    await expect(accountDialog).toBeHidden();
    await expect(page.getByTestId('account-button')).toBeVisible();
    await page.getByTestId('account-button').click();
    await page.getByTestId('auth-username').fill(username);
    await page.getByTestId('auth-password').fill(password);
    await page.getByTestId('auth-submit').click();
    await expect(page.getByTestId('auth-error')).toContainText('用户名或密码错误');
    await page.getByTestId('auth-close').click();
    await expectNoHorizontalOverflow(page);
    expect(pageErrors).toEqual([]);
  });

  test('在线好友房：登录与访客混合完成一局，本房对局与我的战绩展示每局牌型与点数', async ({
    browser,
  }, testInfo) => {
    if (testInfo.project.name !== 'desktop-chromium') {
      test.skip(true, '联机多上下文战绩用例在桌面工程运行');
    }
    test.setTimeout(180_000);
    const suffix = uniqueSuffix();
    const username = `game_${suffix}`;
    const password = 'password123';
    const nickname = `甲${suffix.slice(-4)}`;
    const hostContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const guestContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const pageErrors: string[] = [];
    host.on('pageerror', (error) => pageErrors.push(`host: ${error.message}`));
    guest.on('pageerror', (error) => pageErrors.push(`guest: ${error.message}`));

    try {
      // 房主注册并登录
      await host.goto('/');
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      await host.getByTestId('account-button').click();
      await host.getByTestId('auth-mode-register').click();
      await host.getByTestId('auth-username').fill(username);
      await host.getByTestId('auth-password').fill(password);
      await host.getByTestId('auth-confirm-password').fill(password);
      await host.getByTestId('auth-nickname').fill(nickname);
      await host.getByTestId('auth-submit').click();
      await expect(host.getByTestId('account-status')).toContainText(nickname);

      // 房主进入联机入口：默认使用账号昵称；创建房间
      await host.getByTestId('online-entry-button').click();
      await expect(host.getByTestId('online-entry-view')).toBeVisible();
      await expect(host.getByTestId('online-nickname-input')).toHaveValue(nickname);
      await expect(host.getByTestId('online-account-nickname-hint')).toBeVisible();
      await expect(host.locator('.lobby-rules-note')).toContainText('10 分钟');
      await host.getByTestId('online-create-room').click();
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      await expect(host.getByTestId('online-room-code')).toBeVisible();
      const roomCode = (await host.getByTestId('online-room-code').textContent())!.trim();
      await expect(host.getByTestId('lobby-auto-dissolve-hint')).toContainText('10 分钟');
      await expect(host.getByTestId('room-history-button')).toContainText('0');

      // 访客通过分享链接加入（未登录）
      await guest.goto(`/?room=${roomCode}`);
      await expect(guest.getByTestId('online-entry-view')).toBeVisible();
      await guest.getByTestId('online-nickname-input').fill('访客乙');
      await guest.getByTestId('online-join-room').click();
      await expect(guest.getByTestId('lobby-view')).toBeVisible();
      await expect(guest.getByTestId('online-room-code')).toHaveText(roomCode);
      await expect(guest.getByTestId('account-button')).toBeVisible();

      await host.getByTestId('fill-bot-all').click();
      await expect(host.getByTestId('start-game')).toBeEnabled();
      await host.getByTestId('start-game').click();
      await expect(host.getByTestId('table-view')).toBeVisible();
      await expect(guest.getByTestId('table-view')).toBeVisible();
      for (const page of [host, guest]) {
        await page.getByTestId('table-menu-button').click();
        await expect(page.getByTestId('table-menu')).toBeVisible();
        await expect(page.getByTestId('room-history-button')).toBeVisible();
        await page.getByTestId('table-menu-close').click();
      }
      await expect(host.getByTestId('table-rule-label')).toContainText('标准 8 番');

      await playOnlineToSettlement([host, guest]);
      await expect(host.getByTestId('settlement-panel')).toBeVisible();
      await expect(guest.getByTestId('settlement-panel')).toBeVisible();

      // 房主回大厅后，所有参与者查看本房每局详情
      await host.getByTestId('return-lobby').click();
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      await expect(guest.getByTestId('lobby-view')).toBeVisible();
      await expect(host.getByTestId('room-history-button')).toContainText('1');
      await expect(guest.getByTestId('room-history-button')).toContainText('1');

      for (const page of [host, guest]) {
        await page.getByTestId('room-history-button').click();
        const dialog = page.getByTestId('room-history-dialog');
        await expect(dialog).toBeVisible();
        await expect(dialog).toHaveAttribute('role', 'dialog');
        await expect(page.getByTestId('room-history-item')).toHaveCount(1);
        const item = page.getByTestId('room-history-item').first();
        await expect(item).toContainText(/流局|和牌者/);
        await expect(item.getByTestId('hand-detail-rule').first()).toContainText('标准国标');
        const text = await item.innerText();
        if (!text.includes('流局')) {
          await expect(item.getByTestId('hand-detail-fans').first()).toBeVisible();
        }
        await expect(item.getByTestId('hand-detail-scores').first().locator('li')).toHaveCount(4);
        await page.getByTestId('room-history-close').click();
        await expect(dialog).toBeHidden();
      }

      // 登录房主“我的战绩”出现该局；访客不产生云端战绩入口
      await expect(guest.getByTestId('cloud-records-button')).toHaveCount(0);
      await expect(host.getByTestId('cloud-records-button')).toBeVisible();
      await host.getByTestId('cloud-records-button').click();
      const cloudDialog = host.getByTestId('cloud-records-dialog');
      await expect(cloudDialog).toBeVisible();
      await expect(host.getByTestId('cloud-summary-hands')).toHaveText('1');
      await expect(host.getByTestId('cloud-record-item')).toHaveCount(1);
      const cloudItem = host.getByTestId('cloud-record-item').first();
      await expect(cloudItem).toContainText(`房间 ${roomCode}`);
      await expect(cloudItem).toContainText(/流局|和牌者/);
      await expect(cloudItem.getByTestId('hand-detail-rule').first()).toContainText('标准国标');
      await expect(cloudItem.getByTestId('hand-detail-scores').first().locator('li')).toHaveCount(
        4,
      );
      await host.getByTestId('cloud-records-close').click();
      await expect(cloudDialog).toBeHidden();
      expect(pageErrors).toEqual([]);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
