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
      ) {
        continue;
      }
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

test.describe('在线好友房间', () => {
  test('双浏览器上下文：建房/链接加入/选座/补人机/2+2 整局/结算/回大厅/转让房主', async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', '在线多上下文用例在桌面工程运行一次');
    test.setTimeout(150_000);
    const hostContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await hostContext.grantPermissions(['clipboard-read', 'clipboard-write']);
    const guestContext = await browser.newContext({
      viewport: { width: 844, height: 390 },
      isMobile: true,
      hasTouch: true,
    });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const pageErrors: string[] = [];
    host.on('pageerror', (error) => pageErrors.push(`host: ${error.message}`));
    guest.on('pageerror', (error) => pageErrors.push(`guest: ${error.message}`));

    try {
      // 房主从本地大厅进入联机入口并创建房间
      await host.goto('/');
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      await host.getByTestId('online-entry-button').click();
      await expect(host.getByTestId('online-entry-view')).toBeVisible();
      await host.getByTestId('online-nickname-input').fill('房主甲');
      await host.getByTestId('online-create-room').click();
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      await expect(host.getByTestId('online-room-code')).toBeVisible();
      const roomCode = (await host.getByTestId('online-room-code').textContent())!.trim();
      expect(roomCode).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
      await expect(host.getByTestId('online-share-link')).toContainText(`?room=${roomCode}`);
      await expect(host.getByTestId('difficulty-hard')).toBeVisible();
      await expect(host.getByTestId('replays-button')).toHaveCount(0);
      await host.getByTestId('copy-room-code').click();
      await expect(host.getByTestId('copy-status')).toContainText('已复制');
      await expectNoHorizontalOverflow(host);

      // 好友通过分享链接进入：预填房间码，不自动加入
      await guest.goto(`/?room=${roomCode}`);
      await expect(guest.getByTestId('online-entry-view')).toBeVisible();
      await expect(guest.getByTestId('online-link-hint')).toContainText(roomCode);
      await expect(guest.getByTestId('online-room-code-input')).toHaveValue(roomCode);
      await expect(guest.getByTestId('lobby-view')).toHaveCount(0);
      await guest.getByTestId('online-nickname-input').fill('牌友乙');
      await guest.getByTestId('online-join-room').click();
      await expect(guest.getByTestId('lobby-view')).toBeVisible();
      await expect(guest.getByTestId('online-room-code')).toHaveText(roomCode);
      await expect(host.getByTestId('seat-1')).toContainText('牌友乙');
      await expect(host.getByTestId('seat-1')).toHaveAttribute('data-occupant', 'human');
      await expect(guest.getByTestId('seat-0')).toContainText('房主甲');
      await expect(guest.getByTestId('lobby-online-role')).toContainText('等待房主操作');

      // 好友换座；房主补满剩余人机并开始
      await guest.getByTestId('seat-take-2').click();
      await expect(guest.getByTestId('seat-2')).toHaveAttribute('data-occupant', 'human');
      await expect(host.getByTestId('seat-2')).toContainText('牌友乙');
      await expect(host.getByTestId('seat-1')).toHaveAttribute('data-occupant', 'empty');
      await expect(host.getByTestId('transfer-host-2')).toBeVisible();
      await expect(guest.getByTestId('fill-bot-all')).toHaveCount(0);
      await host.getByTestId('difficulty-easy').click();
      await host.getByTestId('fill-bot-all').click();
      await expect(host.getByTestId('start-game')).toBeEnabled();
      await expect(guest.getByTestId('start-game')).toBeDisabled();
      await expect(guest.getByTestId('start-hint')).toContainText('等待房主开始对局');
      await expect(host.getByTestId('seat-1')).toHaveAttribute('data-occupant', 'bot');
      await expect(host.getByTestId('seat-3')).toHaveAttribute('data-occupant', 'bot');
      await expectNoHorizontalOverflow(host);
      await expectNoHorizontalOverflow(guest);
      await expectMinTouchTarget(guest.getByTestId('online-leave-room'), '手机离开房间');

      // 房主开始；双端进入牌桌
      await host.getByTestId('start-game').click();
      await expect(host.getByTestId('table-view')).toBeVisible();
      await expect(guest.getByTestId('table-view')).toBeVisible();
      for (const page of [host, guest]) {
        await page.getByTestId('table-menu-button').click();
        await expect(page.getByTestId('table-menu')).toBeVisible();
        await expect(page.getByTestId('table-room-code')).toContainText(roomCode);
        await page.getByTestId('table-menu-close').click();
        await expect(page.getByTestId('table-menu')).toHaveCount(0);
      }
      await expect(guest.getByTestId('phase-status')).toBeVisible();
      await expectNoHorizontalOverflow(host);
      await expectNoHorizontalOverflow(guest);
      await expectMinTouchTarget(guest.getByTestId('table-menu-button'), '手机牌桌退出按钮');
      await guest.getByTestId('table-menu-button').click();
      await expectMinTouchTarget(guest.getByTestId('table-leave-room'), '手机牌桌离开房间');
      await guest.getByTestId('table-menu-close').click();
      await expect(guest.getByTestId('hand-row')).toBeVisible();

      // 双端各自只显示自己的手牌，对手区为隐藏占位
      for (const page of [host, guest]) {
        await expect(page.locator('[data-testid^="hidden-hand-"]')).toHaveCount(3);
        const opponentSeat = (await page
          .locator('[data-testid^="seat-panel-"]')
          .first()
          .getAttribute('data-seat')) as string;
        await expect(
          page.locator(`[data-testid="seat-panel-${opponentSeat}"] [data-testid^="hand-tile-"]`),
        ).toHaveCount(0);
      }
      await expect(guest.getByTestId('hand-row').locator('button').first()).toBeVisible();
      await expectMinTouchTarget(
        guest.getByTestId('hand-row').locator('button').first(),
        '手机手牌',
      );

      // 双端通过界面推进整局到结算
      await playOnlineToSettlement([host, guest]);
      const hostSettlement = host.getByTestId('settlement-panel');
      const guestSettlement = guest.getByTestId('settlement-panel');
      await expect(hostSettlement).toBeVisible();
      await expect(guestSettlement).toBeVisible();
      const hostTitle = (await host.getByTestId('settlement-title').textContent())!.trim();
      const guestTitle = (await guest.getByTestId('settlement-title').textContent())!.trim();
      expect(hostTitle).toBe(guestTitle);
      expect(hostTitle).toMatch(/和牌|点和|抢杠和|流局/);
      await expect(hostSettlement.locator('[data-testid^="settlement-score-"]')).toHaveCount(4);
      await expect(guestSettlement.locator('[data-testid^="settlement-score-"]')).toHaveCount(4);
      await expect(host.getByTestId('settlement-record-note')).toHaveCount(0);
      await expect(guest.getByTestId('settlement-record-note')).toHaveCount(0);
      await expect(host.getByTestId('return-lobby')).toBeEnabled();
      await expect(guest.getByTestId('return-lobby')).toBeDisabled();
      await expect(guest.getByTestId('settlement-host-hint')).toContainText('等待房主返回大厅');
      await expectNoHorizontalOverflow(host);
      await expectNoHorizontalOverflow(guest);
      expect(pageErrors, pageErrors.join('; ')).toEqual([]);

      // 房主回大厅；好友看到同步状态；再转让房主
      await host.getByTestId('return-lobby').click();
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      await expect(guest.getByTestId('lobby-view')).toBeVisible();
      await expect(host.getByText('已打 1 局')).toBeVisible();
      await expect(guest.getByTestId('seat-2')).toContainText('牌友乙');
      await expect(guest.getByTestId('seat-0')).toContainText('房主甲');
      await host.getByTestId('transfer-host-2').click();
      await expect(guest.getByTestId('lobby-online-role')).toContainText('我是房主');
      await expect(host.getByTestId('lobby-online-role')).toContainText('等待房主操作');
      await expect(guest.getByTestId('start-game')).toBeEnabled();
      await expect(host.getByTestId('start-game')).toBeDisabled();
      await expectNoHorizontalOverflow(host);
      await expectNoHorizontalOverflow(guest);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });

  test('联机入口错误提示与返回单机', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', '在线多上下文用例在桌面工程运行一次');
    test.setTimeout(60_000);
    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await page.getByTestId('online-entry-button').click();
    await expect(page.getByTestId('online-entry-view')).toBeVisible();

    const errorBanner = page.getByTestId('error-banner');
    await page.getByTestId('online-nickname-input').fill('');
    await page.getByTestId('online-create-room').click();
    await expect(errorBanner).toBeVisible();
    await expect(errorBanner).toContainText('昵称');
    await page.getByTestId('error-dismiss').click();
    await expect(errorBanner).toHaveCount(0);

    await page.getByTestId('online-nickname-input').fill('联机测试员');
    await page.getByTestId('online-room-code-input').fill('BAD');
    await page.getByTestId('online-join-room').click();
    await expect(errorBanner).toBeVisible();
    await expect(errorBanner).toContainText('房间码必须为 6 位');
    await page.getByTestId('error-dismiss').click();

    const missingCode = `ZZ${Date.now().toString(36).toUpperCase().slice(-4)}`.replace(
      /[IO01]/g,
      'X',
    );
    await page.getByTestId('online-room-code-input').fill(missingCode);
    await page.getByTestId('online-join-room').click();
    await expect(errorBanner).toBeVisible();
    await expect(errorBanner).toContainText(/房间不存在|已关闭|无法加入|连接/);
    await page.getByTestId('error-dismiss').click();

    // 创建房间后离开，再返回单机
    await page.getByTestId('online-create-room').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('online-room-code')).toBeVisible();
    await page.getByTestId('online-leave-room').click();
    await expect(page.getByTestId('online-entry-view')).toBeVisible();
    expect(new URL(page.url()).searchParams.get('room')).toBeNull();
    await page.getByTestId('online-back-to-local').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('online-entry-button')).toBeVisible();
    await expect(page.getByTestId('records-button')).toBeVisible();
  });

  test('链接加入遇重名显示中文错误，改名后可加入', async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', '在线多上下文用例在桌面工程运行一次');
    test.setTimeout(60_000);
    const hostContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const guestContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    try {
      await host.goto('/');
      await host.getByTestId('online-entry-button').click();
      await host.getByTestId('online-nickname-input').fill('重名测试');
      await host.getByTestId('online-create-room').click();
      await expect(host.getByTestId('online-room-code')).toBeVisible();
      const roomCode = (await host.getByTestId('online-room-code').textContent())!.trim();

      await guest.goto(`/?room=${roomCode}`);
      await expect(guest.getByTestId('online-room-code-input')).toHaveValue(roomCode);
      await guest.getByTestId('online-nickname-input').fill('重名测试');
      await guest.getByTestId('online-join-room').click();
      await expect(guest.getByTestId('error-banner')).toBeVisible();
      await expect(guest.getByTestId('error-banner')).toContainText(/同名|昵称|连接/);
      await expect(guest.getByTestId('lobby-view')).toHaveCount(0);
      await guest.getByTestId('error-dismiss').click();
      await guest.getByTestId('online-nickname-input').fill('另一个名字');
      await guest.getByTestId('online-join-room').click();
      await expect(guest.getByTestId('lobby-view')).toBeVisible();
      await expect(host.getByTestId('seat-1')).toContainText('另一个名字');
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});

test.describe('在线断线重连与解散（FR-08）', () => {
  test('对局中刷新恢复原座位/手牌、断网自动重连并继续结算；房主可在结算解散', async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', '在线多上下文用例在桌面工程运行一次');
    test.setTimeout(180_000);
    const hostContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await hostContext.grantPermissions(['clipboard-read', 'clipboard-write']);
    const guestContext = await browser.newContext({
      viewport: { width: 844, height: 390 },
      isMobile: true,
      hasTouch: true,
    });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const pageErrors: string[] = [];
    host.on('pageerror', (error) => pageErrors.push(`host: ${error.message}`));
    guest.on('pageerror', (error) => pageErrors.push(`guest: ${error.message}`));

    try {
      await host.goto('/');
      await host.getByTestId('online-entry-button').click();
      await host.getByTestId('online-nickname-input').fill('房主甲');
      await host.getByTestId('online-create-room').click();
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      const roomCode = (await host.getByTestId('online-room-code').textContent())!.trim();

      await guest.goto(`/?room=${roomCode}`);
      await guest.getByTestId('online-nickname-input').fill('牌友乙');
      await guest.getByTestId('online-join-room').click();
      await expect(guest.getByTestId('lobby-view')).toBeVisible();
      await host.getByTestId('difficulty-easy').click();
      await host.getByTestId('fill-bot-all').click();
      await host.getByTestId('start-game').click();
      await expect(host.getByTestId('table-view')).toBeVisible();
      await expect(guest.getByTestId('table-view')).toBeVisible();
      await expect(guest.getByTestId('hand-row').locator('button').first()).toBeVisible();

      const readGuestHand = () =>
        guest
          .locator('[data-testid="hand-row"] button')
          .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-tile')));
      const guestHandBefore = await readGuestHand();
      expect(guestHandBefore.length).toBeGreaterThan(0);
      const wallBefore = (await guest.getByTestId('wall-remaining').textContent())!.trim();
      const roundBefore = (await guest.getByTestId('round-label').textContent())!.trim();
      expect(wallBefore.length).toBeGreaterThan(0);

      const resumeRaw = await guest.evaluate(() => localStorage.getItem('mahjong.online.resume'));
      expect(resumeRaw).not.toBeNull();
      const resumeBefore = JSON.parse(resumeRaw!) as {
        roomCode: string;
        reconnectToken: string;
      };
      expect(resumeBefore.roomCode).toBe(roomCode);
      expect(resumeBefore.reconnectToken.length).toBeGreaterThanOrEqual(32);
      const bodyText = await guest.locator('body').innerText();
      expect(bodyText).not.toContain(resumeBefore.reconnectToken);

      // 牌桌：仅房主有解散入口（位于悬浮退出菜单内）
      await host.getByTestId('table-menu-button').click();
      await expect(host.getByTestId('dissolve-room')).toBeVisible();
      await host.getByTestId('table-menu-close').click();
      await guest.getByTestId('table-menu-button').click();
      await expect(guest.getByTestId('dissolve-room')).toHaveCount(0);
      await guest.getByTestId('table-menu-close').click();

      // 刷新页面：通过 localStorage 令牌自动恢复同一座位与手牌
      await guest.reload();
      await expect(guest.getByTestId('table-view')).toBeVisible({ timeout: 20_000 });
      await expect(guest.getByTestId('wall-remaining')).toHaveText(wallBefore);
      await expect(guest.getByTestId('round-label')).toHaveText(roundBefore);
      expect(await readGuestHand()).toEqual(guestHandBefore);
      await expect(host.getByTestId('seat-panel-1').locator('.seat-tag--offline')).toHaveCount(0, {
        timeout: 10_000,
      });
      const resumeAfterReloadRaw = await guest.evaluate(() =>
        localStorage.getItem('mahjong.online.resume'),
      );
      const resumeAfterReload = JSON.parse(resumeAfterReloadRaw!) as {
        roomCode: string;
        reconnectToken: string;
      };
      expect(resumeAfterReload.roomCode).toBe(roomCode);
      expect(resumeAfterReload.reconnectToken).not.toBe(resumeBefore.reconnectToken);

      // 页面内断网：显示重连覆盖层，其他玩家看到离线；恢复网络后自动重连
      await guestContext.setOffline(true);
      await expect(guest.getByTestId('online-reconnect-overlay')).toBeVisible({
        timeout: 10_000,
      });
      await expect(host.getByTestId('seat-panel-1').locator('.seat-tag--offline')).toBeVisible({
        timeout: 10_000,
      });
      await guestContext.setOffline(false);
      await expect(guest.getByTestId('table-view')).toBeVisible({ timeout: 20_000 });
      await expect(guest.getByTestId('online-reconnect-overlay')).toHaveCount(0);
      await expect(host.getByTestId('seat-panel-1').locator('.seat-tag--offline')).toHaveCount(0, {
        timeout: 10_000,
      });
      expect(await readGuestHand()).toEqual(guestHandBefore);

      // 重连后仍可继续操作直至结算
      await playOnlineToSettlement([host, guest]);
      await expect(host.getByTestId('settlement-panel')).toBeVisible();
      await expect(guest.getByTestId('settlement-panel')).toBeVisible();

      // 结算界面：仅房主可解散；页面内二次确认（取消不生效）
      await expect(host.getByTestId('dissolve-room')).toBeVisible();
      await expect(guest.getByTestId('dissolve-room')).toHaveCount(0);
      await host.getByTestId('dissolve-room').click();
      await expect(host.getByTestId('dissolve-dialog')).toBeVisible();
      await host.getByTestId('dissolve-cancel').click();
      await expect(host.getByTestId('dissolve-dialog')).toHaveCount(0);
      await expect(host.getByTestId('settlement-panel')).toBeVisible();
      await host.getByTestId('dissolve-room').click();
      await host.getByTestId('dissolve-confirm').click();

      await expect(host.getByTestId('online-room-closed')).toBeVisible({ timeout: 10_000 });
      await expect(guest.getByTestId('online-room-closed')).toBeVisible({ timeout: 10_000 });
      await expect(guest.getByTestId('online-room-closed')).toContainText('房间已解散');
      expect(await host.evaluate(() => localStorage.getItem('mahjong.online.resume'))).toBeNull();
      expect(await guest.evaluate(() => localStorage.getItem('mahjong.online.resume'))).toBeNull();
      await host.getByTestId('online-back-entry').click();
      await guest.getByTestId('online-back-entry').click();
      await expect(host.getByTestId('online-entry-view')).toBeVisible();
      await expect(guest.getByTestId('online-entry-view')).toBeVisible();
      await expect(host.getByTestId('online-room-code-input')).toHaveValue(roomCode);
      await expect(guest.getByTestId('online-room-code-input')).toHaveValue(roomCode);
      expect(pageErrors, pageErrors.join('; ')).toEqual([]);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });

  test('大厅房主刷新自动恢复但房主已转交不拿回；新房东解散并回到预填入口', async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', '在线多上下文用例在桌面工程运行一次');
    test.setTimeout(120_000);
    const hostContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const guestContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const pageErrors: string[] = [];
    host.on('pageerror', (error) => pageErrors.push(`host: ${error.message}`));
    guest.on('pageerror', (error) => pageErrors.push(`guest: ${error.message}`));

    try {
      await host.goto('/');
      await host.getByTestId('online-entry-button').click();
      await host.getByTestId('online-nickname-input').fill('房主甲');
      await host.getByTestId('online-create-room').click();
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      const roomCode = (await host.getByTestId('online-room-code').textContent())!.trim();

      await guest.goto(`/?room=${roomCode}`);
      await guest.getByTestId('online-nickname-input').fill('牌友乙');
      await guest.getByTestId('online-join-room').click();
      await expect(guest.getByTestId('lobby-view')).toBeVisible();
      await expect(host.getByTestId('dissolve-room')).toBeVisible();
      await expect(guest.getByTestId('dissolve-room')).toHaveCount(0);

      // 房主刷新：自动重连回座位 0，但房主已自动转交给在线的好友
      await host.reload();
      await expect(host.getByTestId('lobby-view')).toBeVisible({ timeout: 20_000 });
      await expect(guest.getByTestId('lobby-online-role')).toContainText('我是房主', {
        timeout: 10_000,
      });
      await expect(host.getByTestId('lobby-online-role')).toContainText('等待房主操作');
      await expect(host.getByTestId('seat-0')).toContainText('房主甲');
      await expect(host.getByTestId('dissolve-room')).toHaveCount(0);
      await expect(guest.getByTestId('dissolve-room')).toBeVisible();

      // 新房东在大厅解散：取消不生效，确认后双方看到房间已解散
      await guest.getByTestId('dissolve-room').click();
      await expect(guest.getByTestId('dissolve-dialog')).toBeVisible();
      await guest.getByTestId('dissolve-cancel').click();
      await expect(guest.getByTestId('dissolve-dialog')).toHaveCount(0);
      await expect(host.getByTestId('lobby-view')).toBeVisible();
      await guest.getByTestId('dissolve-room').click();
      await guest.getByTestId('dissolve-confirm').click();

      await expect(host.getByTestId('online-room-closed')).toBeVisible({ timeout: 10_000 });
      await expect(guest.getByTestId('online-room-closed')).toBeVisible({ timeout: 10_000 });
      await expect(host.getByTestId('online-room-closed')).toContainText('房间已解散');
      expect(await host.evaluate(() => localStorage.getItem('mahjong.online.resume'))).toBeNull();
      expect(await guest.evaluate(() => localStorage.getItem('mahjong.online.resume'))).toBeNull();
      await host.getByTestId('online-back-entry').click();
      await guest.getByTestId('online-back-entry').click();
      await expect(host.getByTestId('online-entry-view')).toBeVisible();
      await expect(guest.getByTestId('online-entry-view')).toBeVisible();
      await expect(host.getByTestId('online-room-code-input')).toHaveValue(roomCode);
      await expect(guest.getByTestId('online-room-code-input')).toHaveValue(roomCode);
      expect(pageErrors, pageErrors.join('; ')).toEqual([]);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });

  test('刷新时重连令牌无效：清除本地记录并在联机入口提示重连过期、预填房间码', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', '在线多上下文用例在桌面工程运行一次');
    test.setTimeout(60_000);
    await page.goto('/');
    await page.getByTestId('online-entry-button').click();
    await page.getByTestId('online-nickname-input').fill('过期测试');
    await page.getByTestId('online-create-room').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    const roomCode = (await page.getByTestId('online-room-code').textContent())!.trim();
    await page.addInitScript((code) => {
      localStorage.setItem(
        'mahjong.online.resume',
        JSON.stringify({
          roomCode: code,
          reconnectToken: 'invalid-token-for-e2e-xxxxxxxxxxxxxxxx',
        }),
      );
    }, roomCode);
    await page.reload();
    await expect(page.getByTestId('online-entry-view')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('error-banner')).toContainText('重连已过期或令牌无效');
    await expect(page.getByTestId('online-room-code-input')).toHaveValue(roomCode);
    expect(await page.evaluate(() => localStorage.getItem('mahjong.online.resume'))).toBeNull();
  });
});
