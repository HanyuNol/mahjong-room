import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { readLocalReplays, waitForLocalReplays } from './replayHelpers';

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

test.describe('本地对局回放（FR-11）', () => {
  test('本地完成一局后逐步/自动回放、刷新持久化、导出 JSON 与清空', async ({ page }, testInfo) => {
    if (!['desktop-chromium', 'mobile-844x390'].includes(testInfo.project.name)) {
      test.skip(true, '本地回放用例在桌面与 844×390 手机横屏工程运行');
    }
    test.setTimeout(180_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expect(page.getByTestId('replays-button')).toBeVisible();
    await page.getByTestId('difficulty-easy').click();
    await page.getByTestId('fill-bot-all').click();
    await expect(page.getByTestId('start-game')).toBeEnabled();
    await page.getByTestId('start-game').click();
    await expect(page.getByTestId('table-view')).toBeVisible();
    await playHandByClicks(page);
    await expect(page.getByTestId('settlement-panel')).toBeVisible();
    await page.getByTestId('return-lobby').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();

    const savedReplays = await waitForLocalReplays(page, 1);
    const savedRecord = savedReplays[0] as {
      replayVersion: number;
      id: string;
      round: number;
      seed: number;
      actions: unknown[];
      playedAt: string;
    };
    expect(savedRecord.replayVersion).toBe(1);
    expect(savedRecord.round).toBe(1);
    expect(Number.isInteger(savedRecord.seed)).toBe(true);
    expect(savedRecord.actions.length).toBeGreaterThan(0);
    const totalSteps = savedRecord.actions.length;

    // 打开回放列表
    await page.getByTestId('replays-button').click();
    await expect(page.getByTestId('replays-dialog')).toBeVisible();
    await expect(page.getByTestId('replay-item')).toHaveCount(1);
    const item = page.getByTestId('replay-item').first();
    await expect(item).toContainText('第 1 局');
    await expect(item).toContainText(/自摸和牌|点和|抢杠和|流局/);
    await expect(item).toContainText(`动作步数：${totalSteps} 步`);
    await expect(item).toContainText('座位 1');
    await expectNoHorizontalOverflow(page);

    // 打开只读回放播放器
    await page.getByTestId('replay-open').click();
    await expect(page.getByTestId('replay-player')).toBeVisible();
    await expect(page.getByTestId('replay-hand-row')).toBeVisible();
    await expect(page.getByTestId('replay-step-label')).toContainText(`第 0 / ${totalSteps} 步`);
    await expect(page.getByTestId('replay-slider')).toHaveValue('0');
    await expect(page.getByTestId('action-hu')).toHaveCount(0);
    await expect(page.getByTestId('action-pass')).toHaveCount(0);
    await expect(page.getByTestId('discard-button')).toHaveCount(0);
    await expect(page.getByTestId('table-leave-room')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    const nextBox = await page.getByTestId('replay-next').boundingBox();
    expect(nextBox).not.toBeNull();
    expect(nextBox!.height, '回放下一步按钮高度应 ≥ 44px').toBeGreaterThanOrEqual(43.5);

    // 步进与滑块
    await page.getByTestId('replay-next').click();
    await expect(page.getByTestId('replay-step-label')).toContainText(`第 1 / ${totalSteps} 步`);
    await page.getByTestId('replay-prev').click();
    await expect(page.getByTestId('replay-step-label')).toContainText(`第 0 / ${totalSteps} 步`);
    const slider = page.getByTestId('replay-slider');
    await slider.focus();
    await page.keyboard.press('End');
    await expect(page.getByTestId('replay-step-label')).toContainText(
      `第 ${totalSteps} / ${totalSteps} 步`,
    );
    await expect(page.getByTestId('replay-player').getByTestId('settlement-panel')).toBeVisible();
    await expect(page.getByTestId('replay-player').getByTestId('return-lobby')).toHaveCount(0);
    await expect(page.getByTestId('settlement-title')).toContainText(/和牌|点和|抢杠和|流局/);

    // 回到开头并自动播放/暂停
    await slider.focus();
    await page.keyboard.press('Home');
    await expect(page.getByTestId('replay-step-label')).toContainText(`第 0 / ${totalSteps} 步`);
    await page.getByTestId('replay-play').click();
    await expect(page.getByTestId('replay-pause')).toBeVisible();
    await expect
      .poll(async () => page.getByTestId('replay-step-label').textContent(), { timeout: 5000 })
      .toContain(`第 1 / ${totalSteps} 步`);
    await page.getByTestId('replay-pause').click();
    await expect(page.getByTestId('replay-play')).toBeVisible();

    // 导出 JSON 下载
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('replay-export').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`mahjong-replay-1-${savedRecord.id}.json`);
    const downloadPath = await download.path();
    expect(downloadPath).not.toBeNull();
    const exported = JSON.parse(readFileSync(downloadPath!, 'utf8')) as {
      replayVersion: number;
      id: string;
      seed: number;
      actions: unknown[];
      playedAt: string;
    };
    expect(exported.replayVersion).toBe(1);
    expect(exported.id).toBe(savedRecord.id);
    expect(exported.seed).toBe(savedRecord.seed);
    expect(exported.actions).toHaveLength(totalSteps);

    // 返回列表并刷新页面：回放仍持久化
    await page.getByTestId('replay-close').click();
    await expect(page.getByTestId('replays-dialog')).toBeVisible();
    await page.getByTestId('replays-close').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    expect(await readLocalReplays(page)).toHaveLength(1);
    await page.reload();
    await expect(page.getByTestId('lobby-view')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('replays-button').click();
    await expect(page.getByTestId('replay-item')).toHaveCount(1);
    await page.getByTestId('replay-open').click();
    await expect(page.getByTestId('replay-player')).toBeVisible();
    await page.getByTestId('replay-close').click();
    await expect(page.getByTestId('replays-dialog')).toBeVisible();

    // 清空二次确认
    await page.getByTestId('replays-clear').click();
    await expect(page.getByTestId('replays-confirm-clear')).toBeVisible();
    await page.getByTestId('replays-cancel-clear').click();
    await expect(page.getByTestId('replay-item')).toHaveCount(1);
    await page.getByTestId('replays-clear').click();
    await page.getByTestId('replays-confirm-clear').click();
    await expect(page.getByTestId('replays-empty')).toBeVisible();
    expect(await readLocalReplays(page)).toHaveLength(0);
    await page.getByTestId('replays-close').click();
    await expect(page.getByTestId('lobby-view')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(pageErrors, `页面不应抛错：${pageErrors.join('; ')}`).toEqual([]);
  });
});
