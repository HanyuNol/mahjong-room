import { describe, expect, it } from 'vitest';
import {
  applyAction,
  assertValidGameState,
  GameRuleError,
  getLegalActions,
  type GameState,
  type Tile,
} from '../src/index';
import {
  createTestState,
  DEAD_HAND_B_INPUT,
  DEAD_HAND_INPUT,
  pengMeld,
  tiles,
  type TestStateOptions,
} from './testUtils';

const S0_M5_HAND = tiles('m1 m2 m3 m4 m6 m7 m8 p1 p2 p3 s1 s2 s3');
const PENG_ONLY = tiles('m5 m5 p1 p1 p2 p2 p3 p3 s1 s1 s2 s2 z2');
const HU_M5 = tiles('m1 m2 m3 m6 m7 m8 p1 p2 p3 s1 s2 s3 m5');
const HU_M5_NEAR = tiles('p1 p2 p3 p4 p5 p6 s1 s2 s3 s7 s8 s9 m5');
const DEAD = tiles(DEAD_HAND_INPUT);
const DEAD_B = tiles(DEAD_HAND_B_INPUT);
const CHI_S0_HAND = tiles('m4 m5 m6 m7 m8 m9 p1 p2 p3 s1 s2 s3 z5');
const CHI_READY = tiles('m1 m2 m4 m5 p1 p1 p2 p2 s1 s1 z1 z2 z3');
const GANG_READY = tiles('m5 m5 m5 p1 p1 p2 p2 p3 p3 s1 s1 s2 z2');
const ROBBER = tiles('m3 m4 p1 p2 p3 p4 p5 p6 s1 s2 s3 z1 z1');
const NOT_ROBBER = tiles('p1 p2 p3 p4 p5 p6 s1 s2 s3 s7 s8 s9 z2');

function expectRuleError(fn: () => unknown, code: GameRuleError['code']): void {
  try {
    fn();
    expect.unreachable('应抛出 GameRuleError');
  } catch (error) {
    expect(error).toBeInstanceOf(GameRuleError);
    expect((error as GameRuleError).code).toBe(code);
  }
}

function startDiscard(
  discardTile: Tile,
  hand0: Tile[],
  drawn0: Tile,
  opponents: [Tile[], Tile[], Tile[]],
  extra: Partial<TestStateOptions> = {},
): GameState {
  const state = createTestState({
    currentSeat: 0,
    hands: { 0: hand0, 1: opponents[0], 2: opponents[1], 3: opponents[2] },
    drawn: { 0: drawn0 },
    wall: ['p9', 's9'],
    ...extra,
  });
  return applyAction(state, 0, { type: 'discard', tile: discardTile }).state;
}

describe('弃牌响应：优先级与截胡', () => {
  it('胡的优先级高于碰，且出牌被认领后从弃牌区移除', () => {
    const claim = startDiscard('m5', S0_M5_HAND, 'm5', [PENG_ONLY, HU_M5, DEAD_B]);
    expect(claim.phase).toBe('claim');
    expect(claim.pendingClaims).toMatchObject({
      kind: 'discard',
      tile: 'm5',
      fromSeat: 0,
      eligibleSeats: [1, 2],
    });
    expect(() => assertValidGameState(claim)).not.toThrow();

    expect(getLegalActions(claim, 0)).toEqual([]);
    expect(getLegalActions(claim, 3)).toEqual([]);
    expect(getLegalActions(claim, 1)).toContainEqual({
      type: 'claim',
      claim: { kind: 'peng' },
    });
    expect(getLegalActions(claim, 2)).toContainEqual({
      type: 'claim',
      claim: { kind: 'hu' },
    });

    const afterPeng = applyAction(claim, 1, {
      type: 'claim',
      claim: { kind: 'peng' },
    }).state;
    expect(afterPeng.phase).toBe('claim');

    const resolved = applyAction(afterPeng, 2, {
      type: 'claim',
      claim: { kind: 'pass' },
    }).state;
    expect(resolved.phase).toBe('discard');
    expect(resolved.currentSeat).toBe(1);
    expect(resolved.melds[1]).toEqual([{ kind: 'peng', tiles: ['m5', 'm5', 'm5'], fromSeat: 0 }]);
    expect(resolved.hands[1]).toHaveLength(11);
    expect(resolved.hands[1].filter((tile) => tile === 'm5')).toHaveLength(0);
    expect(resolved.drawnTiles[1]).toBeNull();
    expect(resolved.discards).toEqual([]);
    expect(resolved.pendingClaims).toBeNull();
    expect(getLegalActions(resolved, 1).every((action) => action.type === 'discard')).toBe(true);
    expect(() => assertValidGameState(resolved)).not.toThrow();
  });

  it('同时有碰与胡的响应时胡胜出并结束牌局', () => {
    const claim = startDiscard('m5', S0_M5_HAND, 'm5', [PENG_ONLY, HU_M5, DEAD_B]);
    const afterPeng = applyAction(claim, 1, {
      type: 'claim',
      claim: { kind: 'peng' },
    }).state;
    const ended = applyAction(afterPeng, 2, {
      type: 'claim',
      claim: { kind: 'hu' },
    }).state;

    expect(ended.phase).toBe('ended');
    expect(ended.end).toEqual({
      type: 'win',
      winner: {
        seat: 2,
        winType: 'discard',
        winningTile: 'm5',
        fromSeat: 0,
      },
    });
    expect(ended.hands[2]).toHaveLength(14);
    expect(ended.melds[1]).toEqual([]);
    expect(ended.discards).toEqual([]);
    expect(ended.pendingClaims).toBeNull();
    expect(() => assertValidGameState(ended)).not.toThrow();
  });

  it('多个座位同时可胡时按离出牌者最近者截胡，与响应提交顺序无关', () => {
    const claim = startDiscard('m5', S0_M5_HAND, 'm5', [HU_M5_NEAR, HU_M5, DEAD]);
    expect(claim.pendingClaims?.eligibleSeats).toEqual([1, 2]);

    const afterSeat2 = applyAction(claim, 2, {
      type: 'claim',
      claim: { kind: 'hu' },
    }).state;
    expect(afterSeat2.phase).toBe('claim');

    const ended = applyAction(afterSeat2, 1, {
      type: 'claim',
      claim: { kind: 'hu' },
    }).state;
    expect(ended.phase).toBe('ended');
    expect(ended.end).toEqual({
      type: 'win',
      winner: {
        seat: 1,
        winType: 'discard',
        winningTile: 'm5',
        fromSeat: 0,
      },
    });
    expect(ended.hands[1]).toHaveLength(14);
    expect(ended.hands[2]).toHaveLength(13);
    expect(ended.discards).toEqual([]);
    expect(() => assertValidGameState(ended)).not.toThrow();
  });

  it('最近者选择过时，更远的和牌者可以胜出', () => {
    const claim = startDiscard('m5', S0_M5_HAND, 'm5', [HU_M5_NEAR, HU_M5, DEAD]);
    const afterPass = applyAction(claim, 1, {
      type: 'claim',
      claim: { kind: 'pass' },
    }).state;
    expect(afterPass.phase).toBe('claim');

    const ended = applyAction(afterPass, 2, {
      type: 'claim',
      claim: { kind: 'hu' },
    }).state;
    expect(ended.phase).toBe('ended');
    expect(ended.end).toEqual({
      type: 'win',
      winner: {
        seat: 2,
        winType: 'discard',
        winningTile: 'm5',
        fromSeat: 0,
      },
    });
  });
});

describe('吃、碰、明杠', () => {
  it('仅下家能吃且列出所有顺子组合；吃后必须出牌', () => {
    const claim = startDiscard('m3', CHI_S0_HAND, 'm3', [CHI_READY, DEAD, DEAD]);
    expect(claim.phase).toBe('claim');
    expect(claim.pendingClaims?.eligibleSeats).toEqual([1]);

    const legal = getLegalActions(claim, 1);
    expect(legal).toHaveLength(4);
    expect(legal).toContainEqual({
      type: 'claim',
      claim: { kind: 'chi', tiles: ['m1', 'm2'] },
    });
    expect(legal).toContainEqual({
      type: 'claim',
      claim: { kind: 'chi', tiles: ['m2', 'm4'] },
    });
    expect(legal).toContainEqual({
      type: 'claim',
      claim: { kind: 'chi', tiles: ['m4', 'm5'] },
    });
    expect(legal).toContainEqual({ type: 'claim', claim: { kind: 'pass' } });

    const afterChi = applyAction(claim, 1, {
      type: 'claim',
      claim: { kind: 'chi', tiles: ['m2', 'm4'] },
    }).state;
    expect(afterChi.phase).toBe('discard');
    expect(afterChi.currentSeat).toBe(1);
    expect(afterChi.melds[1]).toEqual([
      {
        kind: 'chi',
        tiles: ['m2', 'm3', 'm4'],
        claimedTile: 'm3',
        fromSeat: 0,
      },
    ]);
    expect(afterChi.hands[1]).toHaveLength(11);
    expect(afterChi.drawnTiles[1]).toBeNull();
    expect(afterChi.discards).toEqual([]);
    expect(getLegalActions(afterChi, 1).every((action) => action.type === 'discard')).toBe(true);
    expect(() => assertValidGameState(afterChi)).not.toThrow();
  });

  it('非下家即使能组成顺子也不能吃', () => {
    const seat2 = tiles('m1 m2 p4 p5 p6 s4 s5 s6 z2 z3 z4 z5 z6');
    const afterDiscard = startDiscard('m3', CHI_S0_HAND, 'm3', [DEAD, seat2, DEAD]);

    expect(afterDiscard.phase).toBe('discard');
    expect(afterDiscard.currentSeat).toBe(1);
    expect(afterDiscard.pendingClaims).toBeNull();
    expect(() => assertValidGameState(afterDiscard)).not.toThrow();
  });

  it('字牌不能被吃，无人响应时直接轮转', () => {
    const tenpai = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1');
    const seat1 = tiles('m1 m2 m4 m5 p1 p1 p2 p2 s1 s1 z1 z2 z3');
    const afterDiscard = startDiscard('z7', tenpai, 'z7', [seat1, DEAD, DEAD]);

    expect(afterDiscard.phase).toBe('discard');
    expect(afterDiscard.currentSeat).toBe(1);
    expect(afterDiscard.pendingClaims).toBeNull();
    expect(() => assertValidGameState(afterDiscard)).not.toThrow();
  });

  it('碰后移除两张手牌并成为当前出牌者', () => {
    const claim = startDiscard('m5', S0_M5_HAND, 'm5', [PENG_ONLY, DEAD_B, DEAD_B]);
    expect(claim.pendingClaims?.eligibleSeats).toEqual([1]);
    expect(getLegalActions(claim, 1)).toContainEqual({
      type: 'claim',
      claim: { kind: 'peng' },
    });

    const afterPeng = applyAction(claim, 1, {
      type: 'claim',
      claim: { kind: 'peng' },
    }).state;
    expect(afterPeng.phase).toBe('discard');
    expect(afterPeng.currentSeat).toBe(1);
    expect(afterPeng.melds[1]).toEqual([{ kind: 'peng', tiles: ['m5', 'm5', 'm5'], fromSeat: 0 }]);
    expect(afterPeng.hands[1]).toHaveLength(11);
    expect(afterPeng.drawnTiles[1]).toBeNull();
    expect(afterPeng.discards).toEqual([]);
    expect(() => assertValidGameState(afterPeng)).not.toThrow();
  });

  it('明杠后从牌墙末尾补牌', () => {
    const claim = startDiscard('m5', S0_M5_HAND, 'm5', [GANG_READY, DEAD_B, DEAD_B]);
    const replacement = claim.wall[claim.wall.length - 1]!;
    const wallLength = claim.wall.length;

    expect(getLegalActions(claim, 1)).toContainEqual({
      type: 'claim',
      claim: { kind: 'gang' },
    });

    const afterGang = applyAction(claim, 1, {
      type: 'claim',
      claim: { kind: 'gang' },
    }).state;
    expect(afterGang.phase).toBe('discard');
    expect(afterGang.currentSeat).toBe(1);
    expect(afterGang.melds[1]).toEqual([
      {
        kind: 'gang',
        gangKind: 'exposed',
        tiles: ['m5', 'm5', 'm5', 'm5'],
        fromSeat: 0,
      },
    ]);
    expect(afterGang.hands[1]).toHaveLength(10);
    expect(afterGang.drawnTiles[1]).toBe(replacement);
    expect(afterGang.wall).toHaveLength(wallLength - 1);
    expect(afterGang.discards).toEqual([]);
    expect(() => assertValidGameState(afterGang)).not.toThrow();
  });

  it('牌墙为空时不提供明杠动作', () => {
    const claim = startDiscard('m5', S0_M5_HAND, 'm5', [GANG_READY, DEAD_B, DEAD_B], {
      wall: [],
      exactWall: true,
    });
    const legal = getLegalActions(claim, 1);

    expect(legal).toContainEqual({ type: 'claim', claim: { kind: 'peng' } });
    expect(legal.some((action) => action.type === 'claim' && action.claim.kind === 'gang')).toBe(
      false,
    );
    expectRuleError(
      () => applyAction(claim, 1, { type: 'claim', claim: { kind: 'gang' } }),
      'ILLEGAL_ACTION',
    );
  });
});

describe('暗杠、补杠与抢杠胡', () => {
  it('暗杠后从牌墙末尾补牌，事件不公开暗杠牌种', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles('m5 m5 m5 m1 m2 m3 p1 p2 p3 s1 s2 s3 z1') },
      drawn: { 0: 'm5' },
      wall: ['p9', 's9'],
    });
    const replacement = state.wall[state.wall.length - 1]!;
    const wallLength = state.wall.length;

    expect(getLegalActions(state, 0)).toContainEqual({
      type: 'selfGang',
      gangKind: 'concealed',
      tile: 'm5',
    });

    const result = applyAction(state, 0, {
      type: 'selfGang',
      gangKind: 'concealed',
      tile: 'm5',
    });
    const after = result.state;
    expect(after.phase).toBe('discard');
    expect(after.currentSeat).toBe(0);
    expect(after.melds[0]).toEqual([
      {
        kind: 'gang',
        gangKind: 'concealed',
        tiles: ['m5', 'm5', 'm5', 'm5'],
        fromSeat: null,
      },
    ]);
    expect(after.hands[0]).toHaveLength(10);
    expect(after.drawnTiles[0]).toBe(replacement);
    expect(after.wall).toHaveLength(wallLength - 1);
    expect(result.events).toContainEqual({
      type: 'gangDeclared',
      seat: 0,
      gangKind: 'concealed',
      tile: null,
      visibleTo: 'public',
    });
    expect(() => assertValidGameState(after)).not.toThrow();
  });

  it('暗杠不能被其他座位抢杠胡', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: {
        0: tiles('m5 m5 m5 m1 m2 m3 p1 p2 p3 s1 s2 s3 z2'),
        1: tiles('m3 m4 p1 p2 p3 p4 p5 p6 s1 s2 s3 z1 z1'),
        2: DEAD_B,
        3: DEAD_B,
      },
      drawn: { 0: 'm5' },
      wall: ['p9', 's9'],
    });

    // 座位 1 听 m2/m5；若暗杠可被抢，应进入 claim 阶段，但暗杠不可抢。
    const after = applyAction(state, 0, {
      type: 'selfGang',
      gangKind: 'concealed',
      tile: 'm5',
    }).state;
    expect(after.phase).toBe('discard');
    expect(after.pendingClaims).toBeNull();
    expect(after.melds[0]?.[0]).toMatchObject({ kind: 'gang', gangKind: 'concealed' });
    expect(() => assertValidGameState(after)).not.toThrow();
  });

  it('补杠可被最近的和牌者抢杠胡，抢杠后碰副露保持不变', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: {
        0: tiles('m1 m2 m3 p1 p2 p3 s1 s2 s3 z1'),
        1: ROBBER,
        2: DEAD_B,
        3: DEAD_B,
      },
      drawn: { 0: 'm5' },
      melds: { 0: [pengMeld('m5', 1)] },
      wall: ['p9', 's9'],
    });
    expect(() => assertValidGameState(state)).not.toThrow();

    const afterDeclare = applyAction(state, 0, {
      type: 'selfGang',
      gangKind: 'added',
      tile: 'm5',
    }).state;
    expect(afterDeclare.phase).toBe('claim');
    expect(afterDeclare.pendingClaims).toMatchObject({
      kind: 'robbing_kong',
      tile: 'm5',
      fromSeat: 0,
      meldIndex: 0,
      eligibleSeats: [1],
    });
    expect(afterDeclare.melds[0]?.[0]?.kind).toBe('peng');
    expect(afterDeclare.hands[0]).toHaveLength(10);
    expect(afterDeclare.drawnTiles[0]).toBeNull();
    expect(getLegalActions(afterDeclare, 0)).toEqual([]);
    expect(getLegalActions(afterDeclare, 1)).toContainEqual({
      type: 'claim',
      claim: { kind: 'hu' },
    });
    expect(getLegalActions(afterDeclare, 1)).toContainEqual({
      type: 'claim',
      claim: { kind: 'pass' },
    });
    expect(() => assertValidGameState(afterDeclare)).not.toThrow();

    const ended = applyAction(afterDeclare, 1, {
      type: 'claim',
      claim: { kind: 'hu' },
    }).state;
    expect(ended.phase).toBe('ended');
    expect(ended.end).toEqual({
      type: 'win',
      winner: {
        seat: 1,
        winType: 'robbing_kong',
        winningTile: 'm5',
        fromSeat: 0,
      },
    });
    expect(ended.melds[0]).toEqual([{ kind: 'peng', tiles: ['m5', 'm5', 'm5'], fromSeat: 1 }]);
    expect(ended.hands[1]).toHaveLength(14);
    expect(() => assertValidGameState(ended)).not.toThrow();
  });

  it('多人可抢杠时按离补杠者最近者胜出，与响应顺序无关', () => {
    const robberNear = tiles('m3 m4 p1 p2 p3 p4 p5 p6 s1 s2 s3 z1 z1');
    const robberFar = tiles('m3 m4 p1 p2 p3 p4 p5 p6 s1 s2 s3 z2 z2');
    const state = createTestState({
      currentSeat: 0,
      hands: {
        0: tiles('m1 m2 m3 p1 p2 p3 s1 s2 s3 z1'),
        1: robberNear,
        2: robberFar,
        3: DEAD_B,
      },
      drawn: { 0: 'm5' },
      melds: { 0: [pengMeld('m5', 1)] },
      wall: ['p9', 's9'],
    });

    const afterDeclare = applyAction(state, 0, {
      type: 'selfGang',
      gangKind: 'added',
      tile: 'm5',
    }).state;
    expect(afterDeclare.pendingClaims?.kind).toBe('robbing_kong');
    expect(afterDeclare.pendingClaims?.eligibleSeats).toEqual([1, 2]);

    const afterFar = applyAction(afterDeclare, 2, {
      type: 'claim',
      claim: { kind: 'hu' },
    }).state;
    expect(afterFar.phase).toBe('claim');

    const ended = applyAction(afterFar, 1, {
      type: 'claim',
      claim: { kind: 'hu' },
    }).state;
    expect(ended.phase).toBe('ended');
    expect(ended.end).toEqual({
      type: 'win',
      winner: {
        seat: 1,
        winType: 'robbing_kong',
        winningTile: 'm5',
        fromSeat: 0,
      },
    });
    expect(ended.hands[1]).toHaveLength(14);
    expect(ended.hands[2]).toHaveLength(13);
    expect(() => assertValidGameState(ended)).not.toThrow();
  });

  it('无人抢杠时完成补杠并补牌', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles('m1 m2 m3 p1 p2 p3 s1 s2 s3 z1'), 1: ROBBER, 2: DEAD_B, 3: DEAD_B },
      drawn: { 0: 'm5' },
      melds: { 0: [pengMeld('m5', 1)] },
      wall: ['p9', 's9'],
    });
    const replacement = state.wall[state.wall.length - 1]!;

    const afterDeclare = applyAction(state, 0, {
      type: 'selfGang',
      gangKind: 'added',
      tile: 'm5',
    }).state;
    const afterPass = applyAction(afterDeclare, 1, {
      type: 'claim',
      claim: { kind: 'pass' },
    }).state;

    expect(afterPass.phase).toBe('discard');
    expect(afterPass.currentSeat).toBe(0);
    expect(afterPass.melds[0]).toEqual([
      {
        kind: 'gang',
        gangKind: 'added',
        tiles: ['m5', 'm5', 'm5', 'm5'],
        fromSeat: 1,
      },
    ]);
    expect(afterPass.drawnTiles[0]).toBe(replacement);
    expect(afterPass.pendingClaims).toBeNull();
    expect(() => assertValidGameState(afterPass)).not.toThrow();
  });

  it('无人能抢杠时直接完成补杠，不进入响应阶段', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: {
        0: tiles('m1 m2 m3 p1 p2 p3 s1 s2 s3 z1'),
        1: NOT_ROBBER,
        2: DEAD_B,
        3: DEAD_B,
      },
      drawn: { 0: 'm5' },
      melds: { 0: [pengMeld('m5', 1)] },
      wall: ['p9', 's9'],
    });
    const replacement = state.wall[state.wall.length - 1]!;

    const after = applyAction(state, 0, {
      type: 'selfGang',
      gangKind: 'added',
      tile: 'm5',
    }).state;
    expect(after.phase).toBe('discard');
    expect(after.currentSeat).toBe(0);
    expect(after.pendingClaims).toBeNull();
    expect(after.melds[0]?.[0]).toMatchObject({ kind: 'gang', gangKind: 'added' });
    expect(after.drawnTiles[0]).toBe(replacement);
    expect(() => assertValidGameState(after)).not.toThrow();
  });
});

describe('响应阶段的错误处理', () => {
  it('未轮到的座位、非法响应、重复响应都会被拒绝', () => {
    const claim = startDiscard('m5', S0_M5_HAND, 'm5', [PENG_ONLY, HU_M5, DEAD_B]);

    expectRuleError(
      () => applyAction(claim, 0, { type: 'claim', claim: { kind: 'pass' } }),
      'NOT_YOUR_TURN',
    );
    expectRuleError(
      () => applyAction(claim, 3, { type: 'claim', claim: { kind: 'pass' } }),
      'NOT_YOUR_TURN',
    );
    expectRuleError(
      () => applyAction(claim, 1, { type: 'claim', claim: { kind: 'hu' } }),
      'ILLEGAL_ACTION',
    );

    const firstPass = applyAction(claim, 1, {
      type: 'claim',
      claim: { kind: 'pass' },
    }).state;
    expect(firstPass.phase).toBe('claim');
    expectRuleError(
      () => applyAction(firstPass, 1, { type: 'claim', claim: { kind: 'pass' } }),
      'ILLEGAL_ACTION',
    );

    const allPass = applyAction(firstPass, 2, {
      type: 'claim',
      claim: { kind: 'pass' },
    }).state;
    expect(allPass.phase).toBe('discard');
    expect(allPass.currentSeat).toBe(1);
    expect(allPass.discards).toHaveLength(1);
    expect(allPass.discards[0]).toMatchObject({ tile: 'm5', seat: 0 });
    expect(allPass.pendingClaims).toBeNull();
    expect(allPass.drawnTiles[1]).not.toBeNull();
    expect(() => assertValidGameState(allPass)).not.toThrow();
  });
});
