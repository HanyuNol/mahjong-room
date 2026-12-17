import { describe, expect, it } from 'vitest';
import {
  FLOWER_TILES,
  TILE_KINDS,
  createRuleConfig,
  type Action,
  type Discard,
  type MeldView,
  type PlayerView,
  type SettlementResult,
} from '@mahjong/core';
import type { LocalMatchRecord, LocalPublicSeats, LocalRoomSnapshot } from '../src/local';
import {
  DIFFICULTY_LABELS,
  describeSeatOccupant,
  formatFanItem,
  formatFanItems,
  formatMatchRecord,
  formatPlayedAt,
  formatRuleConfigLabel,
  formatRuleConfigShort,
  formatRuleSummary,
  formatSettlement,
  formatSignedScore,
  getDiscardableTiles,
  getHandSlots,
  getLegalActionButtons,
  getMeldLabel,
  getMeldTileSlots,
  getRelativePosition,
  getRoundWindLabel,
  getSeatPositions,
  getSeatRecordViews,
  getSeatWindLabel,
  getTableStatus,
  tileAssetFileName,
  tileAssetUrl,
  tileName,
} from '../src/ui/viewModel';

const SEATS: LocalPublicSeats = [
  { kind: 'human', name: '本地玩家' },
  { kind: 'bot', botId: 'bot-1', name: '电脑一号', difficulty: 'easy' },
  { kind: 'bot', botId: 'bot-2', name: '电脑二号', difficulty: 'normal' },
  { kind: 'empty' },
];

function discard(tile: Discard['tile'], seat: Discard['seat'], turn: number): Discard {
  return { tile, seat, turn, fromLastTileDraw: false };
}

function makeView(overrides: Partial<PlayerView> = {}): PlayerView {
  return {
    seat: 0,
    dealerSeat: 0,
    roundWind: 'east',
    seatWind: 'east',
    hand: ['m1', 'm2', 'm3', 'p1', 'p2', 'p3', 's1', 's2', 's3', 'z1', 'z1', 'z2', 'z3'],
    drawnTile: 'm4',
    flowers: [[], [], [], []],
    melds: [[], [], [], []],
    discards: [],
    wallRemaining: 70,
    scores: [0, 0, 0, 0],
    currentSeat: 0,
    phase: 'discard',
    legalActions: [
      { type: 'discard', tile: 'm1' },
      { type: 'discard', tile: 'm4' },
    ],
    end: null,
    settlement: null,
    revealedHands: null,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<LocalRoomSnapshot> = {}): LocalRoomSnapshot {
  return {
    status: 'playing',
    hostSeat: 0,
    humanSeat: 0,
    seats: SEATS,
    round: 1,
    nextDealerSeat: 0,
    ruleConfig: { minFan: 8, allowMultipleWinners: false, allowRobbingKong: true },
    playerView: makeView(),
    awaitingHuman: true,
    ...overrides,
  };
}

describe('牌面映射与名称', () => {
  it('42 张牌映射到唯一 PNG 文件名，牌名中文正确', () => {
    const files = [...TILE_KINDS, ...FLOWER_TILES].map(tileAssetFileName);
    expect(files).toHaveLength(42);
    expect(new Set(files).size).toBe(42);
    expect(tileAssetFileName('m1')).toBe('1m.png');
    expect(tileAssetFileName('p9')).toBe('9p.png');
    expect(tileAssetFileName('s5')).toBe('5s.png');
    expect(tileAssetFileName('z1')).toBe('z1.png');
    expect(tileAssetFileName('f1')).toBe('f1.png');
    expect(tileAssetUrl('m3')).toBe('/tiles/3m.png');
    expect(tileName('m1')).toBe('一万');
    expect(tileName('p2')).toBe('二筒');
    expect(tileName('s9')).toBe('九条');
    expect(tileName('z1')).toBe('东');
    expect(tileName('z5')).toBe('中');
    expect(tileName('z6')).toBe('发');
    expect(tileName('z7')).toBe('白');
    expect(tileName('f1')).toBe('春');
    expect(tileName('f8')).toBe('菊');
  });
});

describe('座位相对位置与门风', () => {
  it('以真人座位为下方基准旋转映射下/右/上/左', () => {
    expect(getSeatPositions(0)).toEqual({ 0: 'bottom', 1: 'right', 2: 'top', 3: 'left' });
    expect(getSeatPositions(2)).toEqual({ 0: 'top', 1: 'left', 2: 'bottom', 3: 'right' });
    expect(getRelativePosition(3, 0)).toBe('right');
    expect(getRelativePosition(1, 0)).toBe('left');
  });

  it('按庄家计算门风与圈风标签', () => {
    expect(getSeatWindLabel(0, 0)).toBe('东风');
    expect(getSeatWindLabel(0, 1)).toBe('南风');
    expect(getSeatWindLabel(0, 2)).toBe('西风');
    expect(getSeatWindLabel(0, 3)).toBe('北风');
    expect(getSeatWindLabel(2, 2)).toBe('东风');
    expect(getSeatWindLabel(2, 0)).toBe('西风');
    expect(getRoundWindLabel('east')).toBe('东风圈');
  });
});

describe('手牌与操作按钮派生', () => {
  it('手牌排序、摸牌独立槽位与可出牌集合', () => {
    const view = makeView({
      hand: ['m3', 'm1', 'm2'],
      drawnTile: 'p5',
      legalActions: [
        { type: 'discard', tile: 'm3' },
        { type: 'discard', tile: 'm1' },
        { type: 'discard', tile: 'm1' },
        { type: 'discard', tile: 'p5' },
      ],
    });
    expect(getHandSlots(view).map((slot) => [slot.tile, slot.source])).toEqual([
      ['m1', 'hand'],
      ['m2', 'hand'],
      ['m3', 'hand'],
      ['p5', 'drawn'],
    ]);
    expect(getDiscardableTiles(view)).toEqual(['m1', 'm3', 'p5']);
  });

  it('自摸/暗杠/补杠派生按钮，出牌不进操作栏', () => {
    const actions: Action[] = [
      { type: 'selfHu' },
      { type: 'selfGang', gangKind: 'concealed', tile: 'm5' },
      { type: 'selfGang', gangKind: 'added', tile: 'p2' },
      { type: 'discard', tile: 'm1' },
    ];
    const buttons = getLegalActionButtons(makeView({ legalActions: actions }));
    expect(buttons.map((button) => [button.testId, button.label, button.detail])).toEqual([
      ['action-hu', '胡', '自摸'],
      ['action-gang-concealed-m5', '暗杠', '五万'],
      ['action-gang-added-p2', '补杠', '二筒'],
    ]);
    expect(buttons[0]?.isHu).toBe(true);
    expect(buttons[0]?.action).toEqual({ type: 'selfHu' });
    expect(buttons[1]?.action).toEqual({
      type: 'selfGang',
      gangKind: 'concealed',
      tile: 'm5',
    });
    expect(buttons[2]?.action).toEqual({
      type: 'selfGang',
      gangKind: 'added',
      tile: 'p2',
    });
  });

  it('响应窗口展开全部吃法并把“过”放在最后', () => {
    const actions: Action[] = [
      { type: 'claim', claim: { kind: 'hu' } },
      { type: 'claim', claim: { kind: 'gang' } },
      { type: 'claim', claim: { kind: 'peng' } },
      { type: 'claim', claim: { kind: 'chi', tiles: ['m3', 'm4'] } },
      { type: 'claim', claim: { kind: 'chi', tiles: ['m4', 'm6'] } },
      { type: 'claim', claim: { kind: 'pass' } },
    ];
    const view = makeView({
      phase: 'claim',
      discards: [discard('m5', 1, 7)],
      legalActions: actions,
    });
    const buttons = getLegalActionButtons(view);
    expect(buttons.map((button) => button.testId)).toEqual([
      'action-hu',
      'action-gang',
      'action-peng',
      'action-chi-0',
      'action-chi-1',
      'action-pass',
    ]);
    expect(buttons[3]?.label).toBe('吃 3-4 万');
    expect(buttons[3]?.ariaLabel).toBe('吃 三万 四万（吃 五万）');
    expect(buttons[3]?.detail).toBe('五万');
    expect(buttons[4]?.label).toBe('吃 4-6 万');
    expect(buttons[4]?.action).toEqual({
      type: 'claim',
      claim: { kind: 'chi', tiles: ['m4', 'm6'] },
    });
    expect(buttons[5]?.action).toEqual({ type: 'claim', claim: { kind: 'pass' } });
    expect(getDiscardableTiles(view)).toEqual([]);
  });

  it('副露展示：他人暗杠返回 4 张牌背，牌型标签正确', () => {
    const concealed: MeldView = {
      kind: 'gang',
      gangKind: 'concealed',
      tiles: null,
      fromSeat: null,
    };
    const exposed: MeldView = {
      kind: 'gang',
      gangKind: 'exposed',
      tiles: ['m1', 'm1', 'm1', 'm1'],
      fromSeat: 1,
    };
    expect(getMeldTileSlots(concealed)).toEqual([null, null, null, null]);
    expect(getMeldTileSlots(exposed)).toEqual(['m1', 'm1', 'm1', 'm1']);
    expect(getMeldLabel(concealed)).toBe('暗杠');
    expect(getMeldLabel(exposed)).toBe('明杠');
    expect(
      getMeldLabel({ kind: 'gang', gangKind: 'added', tiles: exposed.tiles, fromSeat: 1 }),
    ).toBe('补杠');
    expect(getMeldLabel({ kind: 'peng', tiles: ['z1', 'z1', 'z1'], fromSeat: 1 })).toBe('碰');
    expect(
      getMeldLabel({ kind: 'chi', tiles: ['m1', 'm2', 'm3'], claimedTile: 'm3', fromSeat: 1 }),
    ).toBe('吃');
  });
});

describe('牌桌阶段与结算/记录格式化', () => {
  it('阶段提示覆盖出牌、响应、人机行动与结算', () => {
    expect(getTableStatus(makeSnapshot())).toEqual({ text: '轮到你出牌', tone: 'human' });
    expect(
      getTableStatus(
        makeSnapshot({
          playerView: makeView({ phase: 'claim' }),
        }),
      ),
    ).toEqual({ text: '等待你的响应', tone: 'human' });
    expect(
      getTableStatus(
        makeSnapshot({
          awaitingHuman: false,
          playerView: makeView({ phase: 'claim', legalActions: [] }),
        }),
      ),
    ).toEqual({ text: '等待响应', tone: 'waiting' });
    expect(
      getTableStatus(
        makeSnapshot({
          awaitingHuman: false,
          playerView: makeView({ currentSeat: 1, legalActions: [] }),
        }),
      ),
    ).toEqual({ text: '人机行动中…', tone: 'bot' });
    expect(
      getTableStatus(
        makeSnapshot({
          status: 'settled',
          awaitingHuman: false,
          playerView: makeView({ phase: 'ended', legalActions: [] }),
        }),
      ),
    ).toEqual({ text: '本局结束', tone: 'ended' });
  });

  it('和牌结算展示自摸、番种（含花牌分项）、分数与下一庄', () => {
    const settlement: SettlementResult = {
      type: 'win',
      winner: {
        seat: 0,
        winType: 'self_draw',
        winningTile: 'm5',
        fromSeat: null,
        fanItems: [
          { id: 'mcr-1', name: '花牌', fan: 2 },
          { id: 'mcr-2', name: '门前清', fan: 8 },
        ],
        totalFan: 10,
        basePoints: 8,
        scoreChanges: [54, -18, -18, -18],
      },
      scoreChanges: [54, -18, -18, -18],
      nextDealerSeat: 1,
    };
    const view = formatSettlement(settlement, SEATS, [54, -18, -18, -18]);
    expect(view.kind).toBe('win');
    expect(view.title).toBe('自摸和牌');
    expect(view.resultLabel).toBe('和牌');
    expect(view.methodLabel).toBe('自摸');
    expect(view.winnerSeat).toBe(0);
    expect(view.winnerName).toBe('本地玩家');
    expect(view.winningTileName).toBe('五万');
    expect(view.fanItems.map((item) => [item.name, item.fan, item.isFlower])).toEqual([
      ['花牌', 2, true],
      ['门前清', 8, false],
    ]);
    expect(view.fanItemsText).toBe('花牌 2 番、门前清 8 番');
    expect(view.totalFan).toBe(10);
    expect(view.basePoints).toBe(8);
    expect(view.nextDealerLabel).toBe('座位 2 · 电脑一号');
    expect(view.scoreRows.map((row) => [row.changeText, row.cumulativeText, row.isWinner])).toEqual(
      [
        ['+54', '54', true],
        ['-18', '-18', false],
        ['-18', '-18', false],
        ['-18', '-18', false],
      ],
    );
  });

  it('点和/抢杠和带放炮者，流局无番种且分数不变', () => {
    const discardWin: SettlementResult = {
      type: 'win',
      winner: {
        seat: 2,
        winType: 'discard',
        winningTile: 'p9',
        fromSeat: 1,
        fanItems: [{ id: 'x', name: '平和', fan: 8 }],
        totalFan: 8,
        basePoints: 8,
        scoreChanges: [-8, -16, 32, -8],
      },
      scoreChanges: [-8, -16, 32, -8],
      nextDealerSeat: 3,
    };
    const discardView = formatSettlement(discardWin, SEATS, [-8, -16, 32, -8]);
    expect(discardView.title).toBe('点和');
    expect(discardView.methodLabel).toBe('点和');
    expect(discardView.fromSeat).toBe(1);
    expect(discardView.fromName).toBe('电脑一号');

    const robbing: SettlementResult = {
      type: 'win',
      winner: {
        seat: 3,
        winType: 'robbing_kong',
        winningTile: 'z5',
        fromSeat: 0,
        fanItems: [],
        totalFan: 8,
        basePoints: 8,
        scoreChanges: [-16, -8, -8, 32],
      },
      scoreChanges: [-16, -8, -8, 32],
      nextDealerSeat: 0,
    };
    expect(formatSettlement(robbing, SEATS, [-16, -8, -8, 32]).title).toBe('抢杠和');

    const draw: SettlementResult = {
      type: 'draw',
      winner: null,
      scoreChanges: [0, 0, 0, 0],
      nextDealerSeat: 2,
    };
    const drawView = formatSettlement(draw, SEATS, [10, -4, -3, -3]);
    expect(drawView.isDraw).toBe(true);
    expect(drawView.title).toBe('流局');
    expect(drawView.fanItems).toEqual([]);
    expect(drawView.fanItemsText).toBe('无番种');
    expect(drawView.scoreRows.map((row) => row.changeText)).toEqual(['0', '0', '0', '0']);
    expect(drawView.scoreRows.map((row) => row.cumulativeText)).toEqual(['10', '-4', '-3', '-3']);
    expect(drawView.nextDealerLabel).toBe('座位 3 · 电脑二号');
  });

  it('记录格式化输出时间、局数、结果与座位角色', () => {
    const record: LocalMatchRecord = {
      playedAt: '2026-12-17T08:05:00.000Z',
      round: 2,
      humanSeat: 0,
      seats: SEATS,
      settlement: {
        type: 'draw',
        winner: null,
        scoreChanges: [0, 0, 0, 0],
        nextDealerSeat: 1,
      },
      scores: [12, 8, -10, -10],
    };
    const view = formatMatchRecord(record);
    expect(view.roundLabel).toBe('第 2 局');
    expect(view.ruleLabel).toBe('标准国标 · 8 番起和 · 可抢杠和');
    expect(view.resultLabel).toBe('流局');
    expect(view.methodLabel).toBe('流局');
    expect(view.playedAtText).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(view.seatViews.map((seat) => seat.roleLabel)).toEqual([
      '真人 · 我',
      '人机 · 简单',
      '人机 · 普通',
      '空位',
    ]);
    expect(getSeatRecordViews(SEATS, 0).map((seat) => seat.name)).toEqual([
      '本地玩家',
      '电脑一号',
      '电脑二号',
      '空座',
    ]);
    expect(describeSeatOccupant(SEATS[1]!)).toBe('电脑一号（简单）');
  });

  it('格式化边界：非法时间原样返回，分数带符号，番项文本', () => {
    expect(formatPlayedAt('not-a-date')).toBe('not-a-date');
    expect(formatSignedScore(0)).toBe('0');
    expect(formatSignedScore(12)).toBe('+12');
    expect(formatSignedScore(-8)).toBe('-8');
    expect(formatFanItem({ id: 'a', name: '花牌', fan: 1 })).toBe('花牌 1 番');
    expect(formatFanItems([])).toBe('无番种');
  });

  it('困难难度标签与座位/记录展示使用“困难”', () => {
    const seats: LocalPublicSeats = [
      { kind: 'human', name: '本地玩家' },
      { kind: 'bot', botId: 'bot-1', name: '电脑一号', difficulty: 'hard' },
      { kind: 'bot', botId: 'bot-2', name: '电脑二号', difficulty: 'normal' },
      { kind: 'bot', botId: 'bot-3', name: '电脑三号', difficulty: 'easy' },
    ];
    expect(DIFFICULTY_LABELS.hard).toBe('困难');
    expect(describeSeatOccupant(seats[1]!)).toBe('电脑一号（困难）');
    expect(getSeatRecordViews(seats, 0).map((seat) => seat.roleLabel)).toEqual([
      '真人 · 我',
      '人机 · 困难',
      '人机 · 普通',
      '人机 · 简单',
    ]);
  });

  it('规则变体标签与旧记录默认展示标准国标', () => {
    const standard = createRuleConfig('standard');
    const casualNoRobbing = createRuleConfig('casual', { allowRobbingKong: false });
    const open = createRuleConfig('open');
    expect(formatRuleConfigLabel(standard)).toBe('标准国标 · 8 番起和 · 可抢杠和');
    expect(formatRuleConfigLabel(casualNoRobbing)).toBe('休闲 4 番 · 4 番起和 · 不可抢杠和');
    expect(formatRuleConfigShort(standard)).toBe('标准 8 番');
    expect(formatRuleConfigShort(casualNoRobbing)).toBe('休闲 4 番 · 禁抢杠');
    expect(formatRuleConfigShort(open)).toBe('无门槛');
    expect(formatRuleSummary(casualNoRobbing)).toBe(
      '休闲 4 番 · 4 番起和 · 不可抢杠和 · MCR 底分 8 · 144 张含 8 花牌 · 每局轮庄 · 暗杠隐藏',
    );

    const baseRecord: LocalMatchRecord = {
      playedAt: '2026-12-18T08:05:00.000Z',
      round: 1,
      humanSeat: 0,
      seats: SEATS,
      settlement: {
        type: 'draw',
        winner: null,
        scoreChanges: [0, 0, 0, 0],
        nextDealerSeat: 1,
      },
      scores: [0, 0, 0, 0],
    };
    expect(formatMatchRecord(baseRecord).ruleLabel).toBe('标准国标 · 8 番起和 · 可抢杠和');
    expect(formatMatchRecord({ ...baseRecord, ruleConfig: open }).ruleLabel).toBe(
      '无门槛 · 0 番起和 · 可抢杠和',
    );
  });
});
