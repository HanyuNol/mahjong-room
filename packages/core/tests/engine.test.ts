import { describe, expect, it } from 'vitest';
import {
  applyAction,
  assertValidGameState,
  createGame,
  DEFAULT_RULE_CONFIG,
  GameRuleError,
  getLegalActions,
  getPlayerView,
  getShanten,
  getWaitingTiles,
  getWinningTiles,
  type Tile,
} from '../src/index';
import {
  createTestState,
  DEAD_HAND_B_INPUT,
  DEAD_HAND_INPUT,
  gangMeld,
  jsonClone,
  tiles,
} from './testUtils';

const JUNK_HAND_INPUT = 'm1 m4 m7 p1 p4 p7 s1 s4 s7 z2 z3 z4 z5';
const TENPAI_HAND_INPUT = 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1';

function junkHands(): [Tile[], Tile[], Tile[]] {
  return [tiles(JUNK_HAND_INPUT), tiles(JUNK_HAND_INPUT), tiles(JUNK_HAND_INPUT)];
}

function expectRuleError(fn: () => unknown, code: GameRuleError['code']): void {
  try {
    fn();
    expect.unreachable('应抛出 GameRuleError');
  } catch (error) {
    expect(error).toBeInstanceOf(GameRuleError);
    expect((error as GameRuleError).code).toBe(code);
  }
}

describe('牌局初始化与确定性', () => {
  it('相同种子生成完全一致的牌局且初始状态满足不变量', () => {
    const first = createGame(DEFAULT_RULE_CONFIG, 20261216);
    const second = createGame(DEFAULT_RULE_CONFIG, 20261216);

    expect(first).toEqual(second);
    expect(first.phase).toBe('discard');
    expect(first.currentSeat).toBe(0);
    expect(first.dealerSeat).toBe(0);
    const exposedFlowers = first.flowers.reduce((sum, flowers) => sum + flowers.length, 0);
    expect(first.wall).toHaveLength(91 - exposedFlowers);
    expect(first.wall.length + 52 + 1 + exposedFlowers).toBe(144);
    expect(first.drawnTiles[0]).not.toBeNull();
    expect(first.drawnTiles[1]).toBeNull();
    for (const seat of [0, 1, 2, 3] as const) {
      expect(first.hands[seat]).toHaveLength(13);
      expect(
        first.hands[seat].every((tile) => !tile.startsWith('f')),
        '手牌不应包含花牌',
      ).toBe(true);
    }
    expect(first.drawnTiles[0]?.startsWith('f'), '摸牌应为普通牌').toBe(false);
    expect(first.discards).toEqual([]);
    expect(first.scores).toEqual([0, 0, 0, 0]);
    expect(first.end).toBeNull();
    expect(() => assertValidGameState(first)).not.toThrow();
  });

  it('不同种子生成不同的手牌与牌墙', () => {
    const first = createGame(DEFAULT_RULE_CONFIG, 1);
    const second = createGame(DEFAULT_RULE_CONFIG, 2);

    expect(first.hands).not.toEqual(second.hands);
    expect(first.wall).not.toEqual(second.wall);
  });

  it('指定庄家座位时由该座位先摸牌，门风按庄家推导', () => {
    const game = createGame(DEFAULT_RULE_CONFIG, 7, 2);

    expect(game.currentSeat).toBe(2);
    expect(game.dealerSeat).toBe(2);
    expect(game.drawnTiles[2]).not.toBeNull();
    expect(game.drawnTiles[0]).toBeNull();
    expect(getPlayerView(game, 2).seatWind).toBe('east');
    expect(getPlayerView(game, 3).seatWind).toBe('south');
    expect(getPlayerView(game, 0).seatWind).toBe('west');
    expect(getPlayerView(game, 1).seatWind).toBe('north');
    expect(getLegalActions(game, 0)).toEqual([]);
    expect(getLegalActions(game, 2).length).toBeGreaterThan(0);
  });
});

describe('基本行牌、合法动作与轮转', () => {
  it('出牌阶段为每种不同牌提供出牌动作，非当前座位无合法动作', () => {
    const hand = tiles(TENPAI_HAND_INPUT);
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: hand, ...mapJunk() },
      drawn: { 0: 'z2' },
    });

    const actions = getLegalActions(state, 0);
    expect(actions.every((action) => action.type === 'discard')).toBe(true);
    expect(actions).toHaveLength(14);
    expect(
      new Set(actions.map((action) => (action.type === 'discard' ? action.tile : ''))).size,
    ).toBe(14);
    expect(getLegalActions(state, 1)).toEqual([]);
    expectRuleError(() => applyAction(state, 1, { type: 'discard', tile: 'm1' }), 'NOT_YOUR_TURN');
  });

  it('无人响应的出牌会进入下一家自动摸牌并产生带可见性事件', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles(TENPAI_HAND_INPUT), ...mapJunk() },
      drawn: { 0: 'z2' },
      wall: ['m9', 'p9'],
    });
    const before = JSON.stringify(state);
    const wallBefore = state.wall.length;

    const result = applyAction(state, 0, { type: 'discard', tile: 'z2' });

    expect(JSON.stringify(state)).toBe(before);
    expect(result.state.phase).toBe('discard');
    expect(result.state.currentSeat).toBe(1);
    expect(result.state.drawnTiles[1]).toBe('m9');
    expect(result.state.drawnTiles[0]).toBeNull();
    expect(result.state.hands[0]).toHaveLength(13);
    expect(result.state.wall).toHaveLength(wallBefore - 1);
    expect(result.state.discards).toHaveLength(1);
    expect(result.state.discards[0]).toMatchObject({ tile: 'z2', seat: 0 });
    expect(result.state.actionSeq).toBe(1);

    const discarded = result.events.find((event) => event.type === 'discarded');
    const drawn = result.events.find((event) => event.type === 'drawn');
    expect(discarded).toBeDefined();
    expect(drawn).toMatchObject({
      type: 'drawn',
      seat: 1,
      tile: 'm9',
      source: 'wall',
      visibleTo: [1],
    });
    expect(() => assertValidGameState(result.state)).not.toThrow();
  });

  it('摸到和牌张时提供自摸胡动作，胡牌后进入结束状态并公开手牌', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles(TENPAI_HAND_INPUT), ...mapJunk() },
      drawn: { 0: 'z1' },
    });

    const legal = getLegalActions(state, 0);
    expect(legal).toContainEqual({ type: 'selfHu' });

    const result = applyAction(state, 0, { type: 'selfHu' });
    const ended = result.state;
    expect(ended.phase).toBe('ended');
    expect(ended.end).toEqual({
      type: 'win',
      winner: {
        seat: 0,
        winType: 'self_draw',
        winningTile: 'z1',
        fromSeat: null,
      },
    });
    expect(ended.drawnTiles[0]).toBeNull();
    expect(ended.hands[0]).toHaveLength(14);
    expect(ended.hands[0].filter((tile) => tile === 'z1')).toHaveLength(2);
    expect(getLegalActions(ended, 0)).toEqual([]);
    expect(result.events.some((event) => event.type === 'handEnded')).toBe(true);
    expect(() => assertValidGameState(ended)).not.toThrow();

    const view = getPlayerView(ended, 1);
    expect(view.revealedHands).not.toBeNull();
    expect(view.revealedHands?.[0]).toEqual(ended.hands[0]);
    expectRuleError(() => applyAction(ended, 0, { type: 'discard', tile: 'm1' }), 'INVALID_STATE');
  });

  it('摸到最后一张牌时仍可自摸胡，但牌墙为空不能再杠', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles(TENPAI_HAND_INPUT), ...mapJunk() },
      drawn: { 0: 'z1' },
      wall: [],
      exactWall: true,
    });

    const legal = getLegalActions(state, 0);
    expect(legal).toContainEqual({ type: 'selfHu' });
    expect(legal.some((action) => action.type === 'selfGang')).toBe(false);

    const ended = applyAction(state, 0, { type: 'selfHu' }).state;
    expect(ended.phase).toBe('ended');
    expect(ended.end).toEqual({
      type: 'win',
      winner: {
        seat: 0,
        winType: 'self_draw',
        winningTile: 'z1',
        fromSeat: null,
      },
    });
  });

  it('牌墙耗尽后下一家无法摸牌时自动流局', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles(TENPAI_HAND_INPUT), ...mapJunk() },
      drawn: { 0: 'z2' },
      wall: ['m9'],
      exactWall: true,
    });

    const afterDiscard = applyAction(state, 0, { type: 'discard', tile: 'z2' });
    expect(afterDiscard.state.phase).toBe('discard');
    expect(afterDiscard.state.currentSeat).toBe(1);
    expect(afterDiscard.state.drawnTiles[1]).toBe('m9');
    expect(afterDiscard.state.wall).toEqual([]);

    // 座位 1 打出最后摸到的 m9；其他座位无法响应或和牌，下一家摸牌时牌墙为空。
    const result = applyAction(afterDiscard.state, 1, { type: 'discard', tile: 'm9' });
    expect(result.state.phase).toBe('ended');
    expect(result.state.end).toEqual({ type: 'draw', reason: 'wall_exhausted' });
    expect(result.events.some((event) => event.type === 'handEnded')).toBe(true);
    expect(getLegalActions(result.state, 2)).toEqual([]);
  });
});

describe('状态不变量与错误码', () => {
  it('破坏牌张总数或手牌张数时内部校验会报错', () => {
    const game = createGame(DEFAULT_RULE_CONFIG, 3);
    const missingTile = jsonClone(game);
    missingTile.wall.pop();
    expect(() => assertValidGameState(missingTile)).toThrow(/144|牌张/);

    const wrongHand = jsonClone(game);
    wrongHand.hands[1]!.pop();
    expect(() => assertValidGameState(wrongHand)).toThrow(/手牌|张/);
  });

  it('对非法动作、阶段不匹配与错误座位返回对应错误码', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles(TENPAI_HAND_INPUT), ...mapJunk() },
      drawn: { 0: 'z2' },
    });

    expectRuleError(() => applyAction(state, 1, { type: 'discard', tile: 'm1' }), 'NOT_YOUR_TURN');
    expectRuleError(() => applyAction(state, 0, { type: 'discard', tile: 'z7' }), 'ILLEGAL_ACTION');
    expectRuleError(
      () => applyAction(state, 0, { type: 'claim', claim: { kind: 'pass' } }),
      'INVALID_STATE',
    );

    const ended = createTestState({
      phase: 'ended',
      end: { type: 'draw', reason: 'wall_exhausted' },
    });
    expectRuleError(() => applyAction(ended, 0, { type: 'discard', tile: 'm1' }), 'INVALID_STATE');
  });
});

describe('PlayerView 信息隔离', () => {
  it('其他座位看不到暗杠牌种、他人手牌、牌墙与随机状态', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles('m1 m2 m3 m4 m6 m7 p1 p2 p3 s1') },
      drawn: { 0: 'm9' },
      melds: { 0: [gangMeld('m5', 'concealed', null)] },
      wall: ['p9'],
    });
    expect(() => assertValidGameState(state)).not.toThrow();

    const view0 = getPlayerView(state, 0);
    const view1 = getPlayerView(state, 1);

    expect(view0.hand).toEqual(state.hands[0]);
    expect(view0.drawnTile).toBe('m9');
    expect(view0.melds[0]?.[0]).toEqual({
      kind: 'gang',
      gangKind: 'concealed',
      tiles: ['m5', 'm5', 'm5', 'm5'],
      fromSeat: null,
    });
    expect(view0.legalActions.length).toBeGreaterThan(0);

    expect(view1.hand).toEqual(state.hands[1]);
    expect(view1.drawnTile).toBeNull();
    expect(view1.melds[0]?.[0]).toEqual({
      kind: 'gang',
      gangKind: 'concealed',
      tiles: null,
      fromSeat: null,
    });
    expect(view1.revealedHands).toBeNull();
    expect(view1.legalActions).toEqual([]);

    const serialized = JSON.stringify(view1);
    expect(serialized).not.toContain('m5');
    expect('wall' in view1).toBe(false);
    expect('seed' in view1).toBe(false);
    expect('rngState' in view1).toBe(false);
    expect('hands' in view1).toBe(false);
    expect('pendingClaims' in view1).toBe(false);
  });

  it('其他座位应能看到明杠与补杠牌种，仅暗杠牌种隐藏', () => {
    const state = createTestState({
      melds: {
        0: [gangMeld('m5', 'exposed', 2)],
        1: [gangMeld('p5', 'added', 2)],
      },
    });

    const view2 = getPlayerView(state, 2);
    expect(view2.melds[0]?.[0], '明杠牌种应对其他座位公开').toEqual({
      kind: 'gang',
      gangKind: 'exposed',
      tiles: ['m5', 'm5', 'm5', 'm5'],
      fromSeat: 2,
    });
    expect(view2.melds[1]?.[0], '补杠牌种应对其他座位公开').toEqual({
      kind: 'gang',
      gangKind: 'added',
      tiles: ['p5', 'p5', 'p5', 'p5'],
      fromSeat: 2,
    });
  });

  it('牌局结束后公开所有手牌与暗杠牌种', () => {
    const state = createTestState({
      phase: 'ended',
      end: { type: 'draw', reason: 'wall_exhausted' },
      hands: {
        0: tiles('m1 m2 m3 m4 m6 m7 p1 p2 p3 s1'),
        1: tiles('z1 z1 z2 z2 z3 z3 z4 z4 z5 z5 z6 z6 z7'),
        2: tiles(DEAD_HAND_INPUT),
        3: tiles(DEAD_HAND_B_INPUT),
      },
      melds: { 0: [gangMeld('m5', 'concealed', null)] },
    });

    const view1 = getPlayerView(state, 1);
    expect(view1.melds[0]?.[0]).toEqual({
      kind: 'gang',
      gangKind: 'concealed',
      tiles: ['m5', 'm5', 'm5', 'm5'],
      fromSeat: null,
    });
    expect(view1.revealedHands).toEqual(state.hands);
    expect(view1.legalActions).toEqual([]);
  });
});

describe('向听与听牌查询', () => {
  it('查询 13 张听牌手牌的向听与听牌张，并识别已和牌手牌为 -1', () => {
    const state = createTestState({
      phase: 'ended',
      end: { type: 'draw', reason: 'wall_exhausted' },
      hands: { 1: tiles(TENPAI_HAND_INPUT) },
    });

    expect(getShanten(state, 1)).toBe(0);
    expect(getWinningTiles(state, 1)).toEqual(['z1']);
    expect(getWaitingTiles(state, 1)).toEqual(['z1']);

    const winningState = createTestState({
      phase: 'ended',
      end: { type: 'draw', reason: 'wall_exhausted' },
      hands: { 1: tiles(TENPAI_HAND_INPUT) },
      drawn: { 1: 'z1' },
    });
    expect(getShanten(winningState, 1)).toBe(-1);
  });
});

function mapJunk(): { 1: Tile[]; 2: Tile[]; 3: Tile[] } {
  const [one, two, three] = junkHands();
  return { 1: one, 2: two, 3: three };
}
