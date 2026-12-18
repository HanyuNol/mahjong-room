import { expect, test, type Locator, type Page } from '@playwright/test';
import { waitForLocalSave } from './localSaveHelpers';

const NICKNAME = '测试牌友';
const RECORDS_KEY = 'mahjong.local.matchRecords';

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

async function clickIfReady(locator: Locator): Promise<boolean> {
  try {
    if ((await locator.count()) === 0) return false;
    const first = locator.first();
    if (!(await first.isVisible()) || !(await first.isEnabled())) return false;
    await first.click({ timeout: 2000 });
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
    if (Date.now() > deadline) {
      throw new Error('整局未在限定时间内到达结算');
    }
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

test.describe('本地 1 真人 + 3 人机完整流程', () => {
  test('昵称/选座/整局/结算/轮庄/记录与刷新持久化', async ({ page }, testInfo) => {
    test.setTimeout(140_000);
    const workerUrls: string[] = [];
    const pageErrors: string[] = [];
    page.on('worker', (worker) => workerUrls.push(worker.url()));
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('app-root')).toBeVisible();
    await expect(page.getByRole('heading', { name: '大众麻将' })).toBeVisible();
    await expect(page.getByTestId('difficulty-easy')).toBeVisible();
    await expect(page.getByTestId('difficulty-hard')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 昵称：错误校验 + 保存
    const nicknameInput = page.getByTestId('nickname-input');
    await nicknameInput.fill('');
    await page.getByTestId('nickname-save').click();
    const errorBanner = page.getByTestId('error-banner');
    await expect(errorBanner).toBeVisible();
    await expect(errorBanner).toHaveAttribute('role', 'alert');
    await page.getByTestId('error-dismiss').click();
    await expect(errorBanner).toHaveCount(0);
    await nicknameInput.fill(NICKNAME);
    await page.getByTestId('nickname-save').click();
    await expect(nicknameInput).toHaveValue(NICKNAME);
    await expect(page.getByTestId('seat-0')).toContainText(NICKNAME);

    // 大厅关键按钮尺寸
    await expectMinTouchTarget(page.getByTestId('nickname-save'), '保存昵称');
    await expectMinTouchTarget(page.getByTestId('records-button'), '对局记录入口');
    await expectMinTouchTarget(page.getByTestId('fill-bot-all'), '补满剩余人机');

    // 选座、人机难度、补满与开始条件
    await page.getByTestId('seat-take-2').click();
    await expect(page.getByTestId('seat-2')).toHaveAttribute('data-occupant', 'human');
    await expect(page.getByTestId('seat-0')).toHaveAttribute('data-occupant', 'empty');
    await expect(page.getByTestId('start-game')).toBeDisabled();
    await expect(page.getByTestId('start-hint')).toContainText('还差 3 个座位');
    await page.getByTestId('difficulty-easy').click();
    await expect(page.getByTestId('difficulty-easy')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('fill-bot-all').click();
    await expect(page.getByTestId('start-game')).toBeEnabled();
    for (const seat of [0, 1, 3]) {
      await expect(page.getByTestId(`seat-${seat}`)).toHaveAttribute('data-occupant', 'bot');
      await expect(page.getByTestId(`seat-${seat}`)).toContainText('人机');
    }
    // 已补人机后可改难度、清空再补入
    await page.getByTestId('bot-difficulty-0').selectOption('hard');
    await expect(page.getByTestId('bot-difficulty-0')).toHaveValue('hard');
    await expect(page.getByTestId('seat-0')).toContainText('困难');
    await page.getByTestId('clear-bot-0').click();
    await expect(page.getByTestId('seat-0')).toHaveAttribute('data-occupant', 'empty');
    await expect(page.getByTestId('start-game')).toBeDisabled();
    await expect(page.getByTestId('start-hint')).toContainText('还差 1 个座位');
    await page.getByTestId('fill-bot-0').click();
    await expect(page.getByTestId('seat-0')).toHaveAttribute('data-occupant', 'bot');
    await expect(page.getByTestId('bot-difficulty-0')).toHaveValue('easy');
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await expectNoHorizontalOverflow(page);

    // 开局进入牌桌
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible();
    await expect(page.getByTestId('wall-remaining')).toBeVisible();
    await expect(page.getByTestId('round-label')).toContainText('第 1 局');
    await expect(page.getByTestId('seat-panel-2')).toHaveAttribute('data-position', 'bottom');
    await expect(page.getByTestId('seat-panel-0')).toHaveAttribute('data-position', 'top');
    await expect(page.getByTestId('seat-panel-3')).toHaveAttribute('data-position', 'right');
    await expect(page.getByTestId('seat-panel-1')).toHaveAttribute('data-position', 'left');
    for (const seat of [0, 1, 2, 3]) {
      await expect(page.getByTestId(`flowers-${seat}`)).toBeVisible();
      await expect(page.getByTestId(`flowers-${seat}`)).toContainText('1番/张');
    }
    // 对手区不出现牌面手牌按钮/明牌
    for (const seat of [0, 1, 3]) {
      const panel = page.getByTestId(`seat-panel-${seat}`);
      await expect(panel.getByTestId('hidden-hand-' + seat)).toBeVisible();
      await expect(panel.locator('[data-testid^="hand-tile-"]')).toHaveCount(0);
    }
    await expectNoHorizontalOverflow(page);
    await expect
      .poll(() => workerUrls.length, { timeout: 15_000, message: '应创建真实 Web Worker' })
      .toBeGreaterThan(0);

    // 等真人出现可操作状态后检查关键布局与触控目标
    await expect
      .poll(
        async () => {
          if (await page.getByTestId('settlement-panel').isVisible()) return 'settled';
          if (await page.getByTestId('action-pass').isVisible()) return 'claim';
          if (await page.getByTestId('action-hu').isVisible()) return 'hu';
          const count = await page
            .locator('button[data-testid^="hand-tile-"][data-selectable="true"]:not([disabled])')
            .count();
          return count > 0 ? 'discard' : 'wait';
        },
        { timeout: 15_000 },
      )
      .not.toBe('wait');

    const handRow = page.getByTestId('hand-row');
    await expect(handRow).toBeVisible();
    await expectWithinViewport(handRow, page, '手牌区');
    await expectWithinViewport(page.getByTestId('table-menu-button'), page, '牌桌悬浮菜单');
    const actionBar = page.getByTestId('action-bar');
    await expect(actionBar).toBeVisible();
    await expectWithinViewport(actionBar, page, '操作栏');
    const discardButton = page.getByTestId('discard-button');
    if (await discardButton.isVisible()) {
      await expectMinTouchTarget(discardButton, '出牌');
    }
    const passButton = page.getByTestId('action-pass');
    if (await passButton.isVisible()) {
      await expectMinTouchTarget(passButton, '过');
    }
    const huButton = page.getByTestId('action-hu');
    if (await huButton.isVisible()) {
      await expectMinTouchTarget(huButton, '胡');
    }
    const handTiles = handRow.locator('button');
    const handTileCount = await handTiles.count();
    expect(handTileCount).toBeGreaterThanOrEqual(13);
    await expectMinTouchTarget(handTiles.first(), '第一张手牌');
    await expectMinTouchTarget(handTiles.last(), '最后一张手牌');
    await expectNoHorizontalOverflow(page);

    await playHandByClicks(page);
    const settlementPanel = page.getByTestId('settlement-panel');
    await expect(settlementPanel).toBeVisible();
    await expect(settlementPanel).toHaveAttribute('role', 'dialog');
    await expect(settlementPanel).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByTestId('settlement-title')).toContainText(/和牌|点和|抢杠和|流局/);
    await expect(page.getByTestId('settlement-scores').locator('li')).toHaveCount(4);
    await expect(
      page.getByTestId('settlement-revealed').locator('[data-testid^="revealed-hand-"]'),
    ).toHaveCount(4);
    await expect(page.getByTestId('settlement-record-note')).toContainText(
      '本局已记入本地对局记录',
    );
    const returnButton = page.getByTestId('return-lobby');
    await expect(returnButton).toBeVisible();
    await expectMinTouchTarget(returnButton, '回大厅');
    await expectNoHorizontalOverflow(page);
    expect(pageErrors, `页面不应抛错：${pageErrors.join('; ')}`).toEqual([]);
    expect(workerUrls.length, '整局应使用真实 Web Worker').toBeGreaterThan(0);

    // 回大厅并检查保留状态与轮庄
    await returnButton.click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('nickname-input')).toHaveValue(NICKNAME);
    await expect(page.getByTestId('seat-2')).toHaveAttribute('data-occupant', 'human');
    await expect(page.getByTestId('lobby-round')).toContainText('已进行 1 局');
    await expect(page.getByTestId('seat-1')).toContainText('下一局庄家');
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await waitForLocalSave(page, (save) => save.room.status === 'lobby' && save.room.round === 1);

    // 刷新恢复大厅（FR-09），昵称与已保存对局记录仍在本机
    await page.reload();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('lobby-round')).toContainText('已进行 1 局');
    await expect(page.getByTestId('nickname-input')).toHaveValue(NICKNAME);
    await expect(page.getByTestId('seat-2')).toHaveAttribute('data-occupant', 'human');

    await page.getByTestId('records-button').click();
    const dialog = page.getByTestId('records-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('role', 'dialog');
    await expect(page.getByTestId('record-item')).toHaveCount(1);
    const item = page.getByTestId('record-item').first();
    await expect(item).toContainText('第 1 局');
    await expect(item).toContainText(/和牌|点和|抢杠和|流局/);
    await expect(item).toContainText(NICKNAME);
    await expect(item).toContainText('简单');
    await expect(item).toContainText('累计');

    const stored = await page.evaluate((key) => localStorage.getItem(key), RECORDS_KEY);
    expect(stored).not.toBeNull();
    const parsed = JSON.parse(stored!) as Record<string, unknown>[];
    expect(parsed).toHaveLength(1);
    expect(Object.keys(parsed[0]!).sort()).toEqual([
      'humanSeat',
      'playedAt',
      'round',
      'ruleConfig',
      'scores',
      'seats',
      'settlement',
    ]);
    expect(parsed[0]!.ruleConfig).toEqual({
      minFan: 8,
      allowMultipleWinners: false,
      allowRobbingKong: true,
    });
    for (const forbidden of ['seed', 'wall', 'revealedHands', 'pendingClaims', 'rngState']) {
      expect(stored!).not.toContain(`"${forbidden}"`);
    }

    // 清空二次确认：取消保留，确认后清空
    await page.getByTestId('records-clear').click();
    await expect(page.getByTestId('records-confirm-clear')).toBeVisible();
    await page.getByTestId('records-cancel-clear').click();
    await expect(page.getByTestId('record-item')).toHaveCount(1);
    await page.getByTestId('records-clear').click();
    await expectMinTouchTarget(page.getByTestId('records-confirm-clear'), '确认清空');
    await page.getByTestId('records-confirm-clear').click();
    await expect(page.getByTestId('records-empty')).toBeVisible();
    await expect(page.getByTestId('record-item')).toHaveCount(0);
    const cleared = await page.evaluate((key) => localStorage.getItem(key), RECORDS_KEY);
    expect(JSON.parse(cleared!)).toEqual([]);

    // Esc 关闭记录面板，再次打开确认空状态仍存在
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.getByTestId('records-button').click();
    await expect(page.getByTestId('records-empty')).toBeVisible();
    await page.getByTestId('records-close').click();
    await expect(dialog).toBeHidden();

    await page.reload();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('nickname-input')).toHaveValue(NICKNAME);
    await page.getByTestId('records-button').click();
    await expect(page.getByTestId('records-empty')).toBeVisible();
    await page.getByTestId('records-close').click();
    await expectNoHorizontalOverflow(page);

    // 立即再开第二局：局数累加且庄家轮换到座位 1（显示为座位 2）；刷新恢复同一进行中牌局
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible();
    await expect(page.getByTestId('round-label')).toContainText('第 2 局');
    await expect(page.getByTestId('table-center')).toContainText('庄家 座位 2');
    await expect(page.getByTestId('seat-panel-1')).toContainText('庄');
    await waitForLocalSave(page, (save) => save.room.status === 'playing' && save.room.round === 2);
    await page.reload();
    await expect(page.getByTestId('table-view')).toBeVisible();
    await expect(page.getByTestId('round-label')).toContainText('第 2 局');
    await expect(page.getByTestId('table-center')).toContainText('庄家 座位 2');
    await expect(page.getByTestId('seat-panel-1')).toContainText('庄');
    await expect(page.getByTestId('hand-row')).toBeVisible();

    // 项目名仅用于失败定位，不改变测试行为
    testInfo.annotations.push({ type: 'viewport', description: `${testInfo.project.name}` });
  });
});

test.describe('竖屏与键盘可用性', () => {
  test.describe('竖屏', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('大厅竖屏可滚动，对局中显示请横屏游玩并暂停牌桌呈现', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByTestId('lobby-view')).toBeVisible();
      await expectNoHorizontalOverflow(page);
      const scrollState = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
      }));
      expect(scrollState.scrollHeight).toBeGreaterThan(scrollState.innerHeight);
      await page.evaluate(() => window.scrollTo(0, 200));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

      await page.getByTestId('difficulty-easy').click();
      await page.getByTestId('fill-bot-all').click();
      await page.getByTestId('start-game').click();
      await expect(page.getByTestId('table-view')).toBeVisible();
      const rotateHint = page.getByTestId('rotate-hint');
      await expect(rotateHint).toBeVisible();
      await expect(rotateHint).toContainText('请横屏游玩');
      await expect(page.getByTestId('hand-row')).toBeHidden();
      await expect(page.getByTestId('table-center')).toBeHidden();
      await expectNoHorizontalOverflow(page);
    });
  });

  test('Tab/Enter/Space 键盘可完成昵称保存、选座、补人机、开始与出牌', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();

    const input = page.getByTestId('nickname-input');
    await input.focus();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('键盘玩家');
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('nickname-save')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('键盘玩家');

    await page.getByTestId('seat-take-1').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('seat-1')).toHaveAttribute('data-occupant', 'human');

    await page.getByTestId('difficulty-easy').focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('fill-bot-all').focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('start-game').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('table-view')).toBeVisible();

    // 用键盘完成一次出牌（响应窗口用“过”）
    let discarded = false;
    const deadline = Date.now() + 25_000;
    while (!discarded && Date.now() < deadline) {
      if (await page.getByTestId('settlement-panel').isVisible()) break;
      const pass = page.getByTestId('action-pass');
      if (await pass.isVisible()) {
        await pass.focus();
        await page.keyboard.press('Enter');
        await page.waitForTimeout(40);
        continue;
      }
      const selectable = page.locator(
        'button[data-testid^="hand-tile-"][data-selectable="true"]:not([disabled])',
      );
      if ((await selectable.count()) > 0) {
        const first = selectable.first();
        await first.focus();
        await page.keyboard.press('Enter');
        await expect(first).toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press('Enter');
        await expect(first).toHaveAttribute('aria-pressed', 'false');
        await page.keyboard.press('Enter');
        await expect(first).toHaveAttribute('aria-pressed', 'true');
        const discard = page.getByTestId('discard-button');
        await expect(discard).toBeEnabled();
        await discard.focus();
        await page.keyboard.press('Space');
        await expect
          .poll(async () => {
            if ((await discard.count()) === 0) return true;
            return discard.isDisabled();
          })
          .toBe(true);
        discarded = true;
        break;
      }
      await page.waitForTimeout(40);
    }
    expect(discarded, '键盘应能完成选牌与出牌').toBe(true);
  });

  test('记录与结算面板语义角色、按钮尺寸和无障碍属性', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await page.getByTestId('records-button').click();
    const dialog = page.getByTestId('records-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByTestId('records-empty')).toBeVisible();
    await expect(page.getByTestId('records-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('difficulty-easy')).toHaveAttribute('aria-pressed', 'false');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const durations = await page.getByTestId('difficulty-easy').evaluate((element) =>
      getComputedStyle(element)
        .transitionDuration.split(',')
        .map((value) => {
          const trimmed = value.trim();
          return trimmed.endsWith('ms')
            ? Number.parseFloat(trimmed)
            : Number.parseFloat(trimmed) * 1000;
        }),
    );
    expect(durations.every((value) => Number.isFinite(value) && value < 1)).toBe(true);
    await page.getByTestId('difficulty-easy').click();
    await expect(page.getByTestId('difficulty-easy')).toHaveAttribute('aria-pressed', 'true');
  });
});
