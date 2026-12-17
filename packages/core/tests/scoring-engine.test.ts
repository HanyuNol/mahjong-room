import { describe, expect, it } from 'vitest';
import {
  applyAction,
  assertValidGameState,
  GameRuleError,
  getLegalActions,
  getNextDealerSeat,
  getPlayerView,
  type GameState,
} from '../src/index';
import {
  chiMeld,
  createTestState,
  DEAD_HAND_B_INPUT,
  DEAD_HAND_INPUT,
  gangMeld,
  pengMeld,
  tiles,
} from './testUtils';

const HIGH_FAN_HAND = tiles('m1 m2 m3 m4 m5 m6 m7 m8 m9 m1 m2 m3 m5');
const DISCARDER_HAND = tiles('p1 p2 p3 p4 p5 p6 p7 p8 p9 s1 s2 s3 z1');
const ROBBER_HAND = tiles('m3 m4 p1 p2 p3 p4 p5 p6 s1 s2 s3 z1 z1');
const DEAD = tiles(DEAD_HAND_INPUT);
const DEAD_B = tiles(DEAD_HAND_B_INPUT);

function sameAfter(actionState: GameState): GameState {
  assertValidGameState(actionState);
  return actionState;
}

describe('8 番起和门槛', () => {
  it('默认 8 番门槛过滤低番自摸；将 minFan 调低到 4 后同一动作合法', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles('s4 s5 s6 z1') },
      drawn: { 0: 'z1' },
      melds: {
        0: [
          chiMeld(['m1', 'm2', 'm3'], 'm3', 1),
          chiMeld(['p1', 'p2', 'p3'], 'p3', 2),
          chiMeld(['s7', 's8', 's9'], 's9', 3),
        ],
      },
      wall: ['p9'],
    });

    expect(getLegalActions(state, 0).some((action) => action.type === 'selfHu')).toBe(false);

    state.config.minFan = 4;
    const legal = getLegalActions(state, 0);
    expect(legal).toContainEqual({ type: 'selfHu' });
    const ended = sameAfter(applyAction(state, 0, { type: 'selfHu' }).state);
    expect(ended.settlement?.winner?.totalFan).toBeGreaterThanOrEqual(4);
    expect(ended.settlement?.winner?.totalFan).toBeLessThan(8);
  });

  it('低于 8 番的点炮和牌不产生胡响应，弃牌直接轮转', () => {
    const dead = tiles('m4 m7 p4 p7 s1 s2 s3 s4 z2 z3 z4 z5 z6');
    const state = createTestState({
      currentSeat: 0,
      hands: {
        0: tiles('m4 m5 m6 p4 p5 p6 s1 s2 s3 z2 z3 z4 z5'),
        1: tiles('s4 s5 s6 z1'),
        2: dead,
        3: dead,
      },
      drawn: { 0: 'z1' },
      melds: {
        1: [
          chiMeld(['m1', 'm2', 'm3'], 'm3', 0),
          chiMeld(['p1', 'p2', 'p3'], 'p3', 0),
          chiMeld(['s7', 's8', 's9'], 's9', 0),
        ],
      },
      wall: ['m9'],
    });

    const after = applyAction(state, 0, { type: 'discard', tile: 'z1' }).state;
    expect(after.phase).toBe('discard');
    expect(after.currentSeat).toBe(1);
    expect(after.pendingClaims).toBeNull();
  });
});

describe('MCR 结算与轮庄', () => {
  it('庄家自摸：其余三家各付 8+F，庄家仍轮换到下家', () => {
    const state = createTestState({
      currentSeat: 0,
      dealerSeat: 0,
      hands: { 0: HIGH_FAN_HAND },
      drawn: { 0: 'm5' },
      wall: ['p9', 's9'],
    });
    expect(getLegalActions(state, 0)).toContainEqual({ type: 'selfHu' });

    const result = applyAction(state, 0, { type: 'selfHu' });
    const ended = sameAfter(result.state);
    const settlement = ended.settlement;
    expect(settlement?.type).toBe('win');
    const winner = settlement?.winner;
    expect(winner).not.toBeNull();
    if (!winner) return;

    expect(winner.seat).toBe(0);
    expect(winner.winType).toBe('self_draw');
    expect(winner.fromSeat).toBeNull();
    expect(winner.basePoints).toBe(8);
    expect(winner.totalFan).toBeGreaterThanOrEqual(8);
    expect(winner.fanItems.map((item) => item.name)).toContain('清一色');

    const payment = 8 + winner.totalFan;
    expect(settlement?.scoreChanges).toEqual([3 * payment, -payment, -payment, -payment]);
    expect(winner.scoreChanges).toEqual(settlement?.scoreChanges);
    expect(ended.scores).toEqual(settlement?.scoreChanges);
    expect(settlement?.nextDealerSeat).toBe(1);
    expect(getNextDealerSeat(ended)).toBe(1);

    const handEnded = result.events.find((event) => event.type === 'handEnded');
    expect(handEnded).toMatchObject({ settlement });
    const view1 = getPlayerView(ended, 1);
    expect(view1.settlement).toEqual(settlement);
    expect(view1.revealedHands).not.toBeNull();
  });

  it('点和：放炮者付 8+F、其余两家各付 8；庄家轮换与谁和牌无关', () => {
    const state = createTestState({
      currentSeat: 0,
      dealerSeat: 0,
      hands: {
        0: DISCARDER_HAND,
        1: DEAD,
        2: HIGH_FAN_HAND,
        3: DEAD,
      },
      drawn: { 0: 'm5' },
      wall: ['z6'],
    });

    const claim = applyAction(state, 0, { type: 'discard', tile: 'm5' }).state;
    expect(claim.phase).toBe('claim');
    expect(claim.pendingClaims?.eligibleSeats).toEqual([2]);
    expect(getLegalActions(claim, 2)).toContainEqual({ type: 'claim', claim: { kind: 'hu' } });

    const ended = sameAfter(applyAction(claim, 2, { type: 'claim', claim: { kind: 'hu' } }).state);
    const settlement = ended.settlement;
    const winner = settlement?.winner;
    expect(winner).not.toBeNull();
    if (!winner) return;

    expect(winner.seat).toBe(2);
    expect(winner.winType).toBe('discard');
    expect(winner.fromSeat).toBe(0);
    expect(winner.totalFan).toBeGreaterThanOrEqual(8);

    const expected: [number, number, number, number] = [
      -(8 + winner.totalFan),
      -8,
      24 + winner.totalFan,
      -8,
    ];
    expect(settlement?.scoreChanges).toEqual(expected);
    expect(ended.scores).toEqual(expected);
    // 庄家是座位 0，胜者是座位 2；国标每局轮庄：下一庄仍是座位 0 的下家 1。
    expect(settlement?.nextDealerSeat).toBe(1);
    expect(getNextDealerSeat(ended)).toBe(1);
  });

  it('抢杠和按点和支付，并计入抢杠和番种', () => {
    const state = createTestState({
      currentSeat: 0,
      dealerSeat: 0,
      hands: {
        0: tiles('m1 m2 m3 p1 p2 p3 s1 s2 s3 z1'),
        1: ROBBER_HAND,
        2: DEAD_B,
        3: DEAD_B,
      },
      drawn: { 0: 'm5' },
      melds: { 0: [pengMeld('m5', 1)] },
      wall: ['z7'],
    });
    expect(getLegalActions(state, 0)).toContainEqual({
      type: 'selfGang',
      gangKind: 'added',
      tile: 'm5',
    });

    const claim = applyAction(state, 0, {
      type: 'selfGang',
      gangKind: 'added',
      tile: 'm5',
    }).state;
    expect(claim.phase).toBe('claim');
    expect(claim.pendingClaims).toMatchObject({ kind: 'robbing_kong', eligibleSeats: [1] });
    expect(getLegalActions(claim, 1)).toContainEqual({ type: 'claim', claim: { kind: 'hu' } });

    const ended = sameAfter(applyAction(claim, 1, { type: 'claim', claim: { kind: 'hu' } }).state);
    const winner = ended.settlement?.winner;
    expect(winner).not.toBeNull();
    if (!winner) return;

    expect(winner.seat).toBe(1);
    expect(winner.winType).toBe('robbing_kong');
    expect(winner.fromSeat).toBe(0);
    expect(winner.fanItems.map((item) => item.name)).toContain('抢杠和');
    expect(winner.totalFan).toBeGreaterThanOrEqual(8);

    const expected: [number, number, number, number] = [
      -(8 + winner.totalFan),
      24 + winner.totalFan,
      -8,
      -8,
    ];
    expect(ended.settlement?.scoreChanges).toEqual(expected);
    expect(ended.scores).toEqual(expected);
    expect(ended.settlement?.nextDealerSeat).toBe(1);
  });

  it('流局结算全 0 且仍轮庄', () => {
    const state = createTestState({
      phase: 'ended',
      dealerSeat: 2,
      end: { type: 'draw', reason: 'wall_exhausted' },
    });
    sameAfter(state);
    expect(state.settlement).toEqual({
      type: 'draw',
      winner: null,
      scoreChanges: [0, 0, 0, 0],
      nextDealerSeat: 3,
    });
    expect(getNextDealerSeat(state)).toBe(3);
  });

  it('未结束时不可读取下一庄，GameState/PlayerView 的 settlement 为 null', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: HIGH_FAN_HAND },
      drawn: { 0: 'm5' },
      wall: ['p9'],
    });
    let caught: unknown;
    try {
      getNextDealerSeat(state);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(GameRuleError);
    expect((caught as GameRuleError).code).toBe('INVALID_STATE');
    expect(state.settlement).toBeNull();
    expect(getPlayerView(state, 0).settlement).toBeNull();
  });
});

describe('国标和牌结构与上下文接入', () => {
  it('全不靠/组合龙通过引擎完成自摸并结算', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles('m1 m4 m7 p2 p5 p8 s3 s6 s9 z1 z2 z3 z4') },
      drawn: { 0: 'z5' },
      wall: ['p9'],
    });
    expect(getLegalActions(state, 0)).toContainEqual({ type: 'selfHu' });

    const ended = sameAfter(applyAction(state, 0, { type: 'selfHu' }).state);
    const names = ended.settlement?.winner?.fanItems.map((item) => item.name) ?? [];
    expect(names).toEqual(expect.arrayContaining(['全不靠', '组合龙', '自摸']));
    expect(ended.settlement?.winner?.totalFan).toBeGreaterThanOrEqual(8);
  });

  it('杠后补牌自摸计入杠上开花且不计自摸', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles('m1 m2 m3 m4 m5 m6 m7 m8 m9 m5') },
      drawn: { 0: 'm5' },
      drawSources: { 0: 'kong' },
      melds: { 0: [gangMeld('z1', 'concealed', null)] },
      wall: ['p9', 's9'],
    });
    expect(getLegalActions(state, 0)).toContainEqual({ type: 'selfHu' });
    const ended = sameAfter(applyAction(state, 0, { type: 'selfHu' }).state);
    const names = ended.settlement?.winner?.fanItems.map((item) => item.name) ?? [];
    expect(names).toContain('杠上开花');
    expect(names).not.toContain('自摸');
    expect(names).toContain('混一色');
  });

  it('自摸最后一张计入妙手回春且不计自摸', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: HIGH_FAN_HAND },
      drawn: { 0: 'm5' },
      wall: [],
      exactWall: true,
    });
    expect(getLegalActions(state, 0)).toContainEqual({ type: 'selfHu' });
    const ended = applyAction(state, 0, { type: 'selfHu' }).state;
    const names = ended.settlement?.winner?.fanItems.map((item) => item.name) ?? [];
    expect(names).toContain('妙手回春');
    expect(names).not.toContain('自摸');
  });

  it('和打出的最后一张牌计入海底捞月', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: {
        0: DISCARDER_HAND,
        1: HIGH_FAN_HAND,
        2: DEAD,
        3: DEAD,
      },
      drawn: { 0: 'm5' },
      wall: [],
      exactWall: true,
    });
    const claim = applyAction(state, 0, { type: 'discard', tile: 'm5' }).state;
    expect(claim.phase).toBe('claim');
    const legal = getLegalActions(claim, 1);
    expect(legal).toContainEqual({ type: 'claim', claim: { kind: 'hu' } });

    const ended = applyAction(claim, 1, { type: 'claim', claim: { kind: 'hu' } }).state;
    const names = ended.settlement?.winner?.fanItems.map((item) => item.name) ?? [];
    expect(names).toContain('海底捞月');
    expect(names).not.toContain('妙手回春');
  });
});
