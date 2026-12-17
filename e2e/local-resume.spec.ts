import { expect, test, type Page } from '@playwright/test';
import { readLocalSave, waitForLocalSave, type LocalSaveSnapshot } from './localSaveHelpers';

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
    if (Date.now() > deadline) throw new Error('续局后整局未在限定时间内到达结算');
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

interface TableSnapshot {
  round: number;
  wallRemaining: number;
  discardCount: number;
  hand: string[];
}

async function captureTable(page: Page): Promise<TableSnapshot> {
  const roundText = (await page.getByTestId('round-label').textContent())!.trim();
  const roundMatch = roundText.match(/\d+/);
  const wallText = (await page.getByTestId('wall-remaining').textContent())!.trim();
  const discardCount = await page
    .locator('[data-testid^="river-"]')
    .evaluateAll((elements) =>
      elements.reduce(
        (sum, element) => sum + Number(element.getAttribute('data-discard-count') ?? '0'),
        0,
      ),
    );
  const hand = await page
    .locator('[data-testid="hand-row"] button')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-tile') ?? ''));
  return {
    round: roundMatch === null ? 0 : Number(roundMatch[0]),
    wallRemaining: Number(wallText),
    discardCount,
    hand: hand.sort(),
  };
}

function saveMatchesTable(save: LocalSaveSnapshot, table: TableSnapshot): boolean {
  if (save.room.status !== 'playing' || save.room.game === null) return false;
  const seat = save.room.seats.findIndex((item) => item.kind === 'human');
  if (seat < 0) return false;
  const game = save.room.game;
  const drawn = game.drawnTiles[seat];
  const savedPool = [...(game.hands[seat] ?? []), ...(drawn === null ? [] : [drawn])].sort();
  return (
    save.room.round === table.round &&
    game.wall.length === table.wallRemaining &&
    game.discards.length === table.discardCount &&
    JSON.stringify(savedPool) === JSON.stringify(table.hand)
  );
}

test.describe('本地存档与续局（FR-09）', () => {
  test('大厅刷新恢复、开局出牌刷新续局、结算不重复记录与回大厅再开下一局', async ({
    page,
  }, testInfo) => {
    if (!['desktop-chromium', 'mobile-844x390'].includes(testInfo.project.name)) {
      test.skip(true, '本地续局用例在桌面与 844×390 手机横屏工程运行');
    }
    test.setTimeout(180_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();

    // 大厅改动后刷新：恢复昵称/选座/人机/难度
    await page.getByTestId('nickname-input').fill('续局玩家');
    await page.getByTestId('nickname-save').click();
    await expect(page.getByTestId('nickname-input')).toHaveValue('续局玩家');
    await page.getByTestId('seat-take-2').click();
    await expect(page.getByTestId('seat-2')).toHaveAttribute('data-occupant', 'human');
    await page.getByTestId('difficulty-normal').click();
    await page.getByTestId('fill-bot-all').click();
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await waitForLocalSave(
      page,
      (save) =>
        save.saveVersion === 1 &&
        save.room.status === 'lobby' &&
        save.room.round === 0 &&
        save.room.seats[2]?.kind === 'human' &&
        save.room.seats[2]?.name === '续局玩家' &&
        save.room.seats[0]?.kind === 'bot' &&
        save.room.seats[0]?.difficulty === 'normal',
    );
    await page.reload();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('nickname-input')).toHaveValue('续局玩家');
    await expect(page.getByTestId('seat-2')).toHaveAttribute('data-occupant', 'human');
    await expect(page.getByTestId('bot-difficulty-0')).toHaveValue('normal');
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await expectNoHorizontalOverflow(page);

    // 开局后等到真人有合法操作，记录界面可见状态并等待存档匹配
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible();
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
    const beforeReload = await captureTable(page);
    expect(beforeReload.hand.length).toBeGreaterThan(0);
    await waitForLocalSave(page, (save) => saveMatchesTable(save, beforeReload));

    // 刷新恢复同一座位/手牌/牌墙/牌河
    await page.reload();
    await expect(page.getByTestId('table-view')).toBeVisible();
    const afterReload = await captureTable(page);
    expect(afterReload.round).toBe(beforeReload.round);
    expect(afterReload.wallRemaining).toBe(beforeReload.wallRemaining);
    expect(afterReload.discardCount).toBe(beforeReload.discardCount);
    expect(afterReload.hand).toEqual(beforeReload.hand);
    await expect(page.getByTestId('seat-panel-2')).toHaveAttribute('data-position', 'bottom');
    await expectNoHorizontalOverflow(page);

    // 续局后继续完成整局到结算
    await playHandByClicks(page);
    await expect(page.getByTestId('settlement-panel')).toBeVisible();
    const recordsBeforeReload = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('mahjong.local.matchRecords') ?? '[]'),
    );
    expect(recordsBeforeReload).toHaveLength(1);
    await waitForLocalSave(
      page,
      (save) => save.room.status === 'settled' && save.recordedRounds.includes(1),
    );

    // 结算状态刷新：仍为结算，本地记录不重复
    await page.reload();
    await expect(page.getByTestId('settlement-panel')).toBeVisible({ timeout: 15_000 });
    const recordsAfterReload = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('mahjong.local.matchRecords') ?? '[]'),
    );
    expect(recordsAfterReload).toHaveLength(1);
    const settledSave = await readLocalSave(page);
    expect(settledSave?.room.status).toBe('settled');
    expect(settledSave?.recordedRounds).toEqual([1]);

    // 回大厅：恢复保留状态，切换联机入口再返回单机仍恢复本地大厅
    await page.getByTestId('return-lobby').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('nickname-input')).toHaveValue('续局玩家');
    await expect(page.getByTestId('lobby-round')).toContainText('已进行 1 局');
    await waitForLocalSave(page, (save) => save.room.status === 'lobby' && save.room.round === 1);
    await page.getByTestId('online-entry-button').click();
    await expect(page.getByTestId('online-entry-view')).toBeVisible();
    await page.getByTestId('online-back-to-local').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('lobby-round')).toContainText('已进行 1 局');
    await expect(page.getByTestId('nickname-input')).toHaveValue('续局玩家');

    // 开第二局并刷新：恢复第 2 局与轮庄状态
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible();
    await expect(page.getByTestId('round-label')).toContainText('第 2 局');
    await expect(page.getByTestId('table-center')).toContainText('庄家 座位 2');
    await expect(page.getByTestId('seat-panel-1')).toContainText('庄');
    await waitForLocalSave(page, (save) => save.room.status === 'playing' && save.room.round === 2);
    await page.reload();
    await expect(page.getByTestId('table-view')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('round-label')).toContainText('第 2 局');
    await expect(page.getByTestId('table-center')).toContainText('庄家 座位 2');
    await expect(page.getByTestId('seat-panel-1')).toContainText('庄');
    await expectNoHorizontalOverflow(page);
    expect(pageErrors, `页面不应抛错：${pageErrors.join('; ')}`).toEqual([]);
  });
});
