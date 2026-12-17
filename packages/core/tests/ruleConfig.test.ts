import { describe, expect, it } from 'vitest';
import {
  applyAction,
  assertValidGameState,
  createGame,
  createRuleConfig,
  DEFAULT_RULE_CONFIG,
  formatRuleConfig,
  getLegalActions,
  getRulePresetId,
  isValidRuleConfig,
  isStandardRuleConfig,
  RULE_PRESETS,
  type RuleConfig,
} from '../src/index';
import { chiMeld, createTestState, pengMeld, tiles } from './testUtils';

const DEAD = tiles('m4 m7 p4 p7 s1 s2 s3 s4 z2 z3 z4 z5 z6');
const LOW_FAN_ROBBER = tiles('s4 s5 s6 z1');
const LOW_FAN_MELDS = [
  chiMeld(['m1', 'm2', 'm3'], 'm3', 0),
  chiMeld(['p1', 'p2', 'p3'], 'p3', 0),
  chiMeld(['s7', 's8', 's9'], 's9', 0),
];
const ROBBER = tiles('m3 m4 p1 p2 p3 p4 p5 p6 s1 s2 s3 z1 z1');

describe('规则预设与校验', () => {
  it('预设与默认配置保持标准国标', () => {
    expect(RULE_PRESETS.map((preset) => [preset.id, preset.minFan])).toEqual([
      ['standard', 8],
      ['casual', 4],
      ['open', 0],
    ]);
    expect(DEFAULT_RULE_CONFIG).toEqual({
      minFan: 8,
      allowMultipleWinners: false,
      allowRobbingKong: true,
    });
    expect(createRuleConfig('standard')).toEqual(DEFAULT_RULE_CONFIG);
    expect(isStandardRuleConfig(DEFAULT_RULE_CONFIG)).toBe(true);
    expect(isStandardRuleConfig(createRuleConfig('standard', { allowRobbingKong: false }))).toBe(
      false,
    );
    expect(getRulePresetId(createRuleConfig('casual'))).toBe('casual');
    expect(getRulePresetId(createRuleConfig('open'))).toBe('open');
    expect(formatRuleConfig(createRuleConfig('standard'))).toBe('标准国标 · 8 番起和 · 可抢杠和');
    expect(formatRuleConfig(createRuleConfig('casual', { allowRobbingKong: false }))).toBe(
      '休闲 4 番 · 4 番起和 · 不可抢杠和',
    );
    expect(formatRuleConfig(createRuleConfig('open'))).toBe('无门槛 · 0 番起和 · 可抢杠和');
    expect(() => createRuleConfig('unknown' as never)).toThrow(RangeError);
  });

  it('仅接受 0/4/8 门槛、allowMultipleWinners=false 与布尔抢杠和', () => {
    for (const preset of ['standard', 'casual', 'open'] as const) {
      for (const robbing of [true, false]) {
        const config = createRuleConfig(preset, { allowRobbingKong: robbing });
        expect(isValidRuleConfig(config)).toBe(true);
        expect(getRulePresetId(config)).toBe(preset);
      }
    }
    for (const invalid of [
      null,
      undefined,
      [],
      'standard',
      { ...DEFAULT_RULE_CONFIG, minFan: 2 },
      { ...DEFAULT_RULE_CONFIG, minFan: 6 },
      { ...DEFAULT_RULE_CONFIG, minFan: -4 },
      { ...DEFAULT_RULE_CONFIG, minFan: 8.5 },
      { ...DEFAULT_RULE_CONFIG, allowMultipleWinners: true },
      { ...DEFAULT_RULE_CONFIG, allowRobbingKong: 'true' },
      { minFan: 8, allowRobbingKong: true },
      { ...DEFAULT_RULE_CONFIG, extra: true },
    ]) {
      expect(isValidRuleConfig(invalid), JSON.stringify(invalid)).toBe(false);
    }
    expect(() => createGame({ ...DEFAULT_RULE_CONFIG, minFan: 2 }, 1)).toThrow(RangeError);
  });

  it('默认配置与标准预设同 seed 产生完全一致的初始牌局', () => {
    expect(createGame(createRuleConfig('standard'), 20261217, 2)).toEqual(
      createGame(DEFAULT_RULE_CONFIG, 20261217, 2),
    );
  });
});

function lowFanSelfDrawState(config: RuleConfig) {
  const state = createTestState({
    currentSeat: 0,
    hands: { 0: LOW_FAN_ROBBER },
    drawn: { 0: 'z1' },
    melds: { 0: LOW_FAN_MELDS },
    wall: ['p9'],
  });
  state.config = { ...config };
  return state;
}

describe('起和门槛变体', () => {
  it('4 番门槛允许 4 番自摸并按底分 8 支付；8 番门槛拒绝', () => {
    const standard = lowFanSelfDrawState(createRuleConfig('standard'));
    expect(getLegalActions(standard, 0).some((action) => action.type === 'selfHu')).toBe(false);

    const casual = lowFanSelfDrawState(createRuleConfig('casual'));
    expect(getLegalActions(casual, 0)).toContainEqual({ type: 'selfHu' });
    const ended = applyAction(casual, 0, { type: 'selfHu' }).state;
    assertValidGameState(ended);
    const winner = ended.settlement?.winner;
    expect(winner?.totalFan).toBe(4);
    expect(winner?.basePoints).toBe(8);
    expect(ended.settlement?.scoreChanges).toEqual([3 * 12, -12, -12, -12]);

    const open = lowFanSelfDrawState(createRuleConfig('open'));
    expect(getLegalActions(open, 0)).toContainEqual({ type: 'selfHu' });
  });

  it('0 番门槛允许 3 番点和；4/8 番门槛不产生胡响应', () => {
    function buildState(config: RuleConfig) {
      const state = createTestState({
        currentSeat: 0,
        hands: {
          0: tiles('m4 m5 m6 p4 p5 p6 s1 s2 s3 z2 z3 z4 z5'),
          1: LOW_FAN_ROBBER,
          2: DEAD,
          3: DEAD,
        },
        drawn: { 0: 'z1' },
        melds: { 1: LOW_FAN_MELDS },
        wall: ['m9'],
      });
      state.config = { ...config };
      return state;
    }

    for (const preset of ['standard', 'casual'] as const) {
      const state = buildState(createRuleConfig(preset));
      const after = applyAction(state, 0, { type: 'discard', tile: 'z1' }).state;
      expect(after.phase).toBe('discard');
      expect(after.pendingClaims).toBeNull();
    }

    const openState = buildState(createRuleConfig('open'));
    const claim = applyAction(openState, 0, { type: 'discard', tile: 'z1' }).state;
    expect(claim.phase).toBe('claim');
    expect(claim.pendingClaims?.eligibleSeats).toContain(1);
    expect(getLegalActions(claim, 1)).toContainEqual({
      type: 'claim',
      claim: { kind: 'hu' },
    });

    const ended = applyAction(claim, 1, { type: 'claim', claim: { kind: 'hu' } }).state;
    assertValidGameState(ended);
    const settlement = ended.settlement;
    expect(settlement?.winner?.totalFan).toBe(3);
    expect(settlement?.winner?.basePoints).toBe(8);
    expect(settlement?.scoreChanges).toEqual([-11, 27, -8, -8]);
  });
});

describe('抢杠和开关', () => {
  function buildRobberyState(allowRobbingKong: boolean) {
    const state = createTestState({
      currentSeat: 0,
      hands: {
        0: tiles('m1 m2 m3 p1 p2 p3 s1 s2 s3 z1'),
        1: ROBBER,
        2: DEAD,
        3: DEAD,
      },
      drawn: { 0: 'm5' },
      melds: { 0: [pengMeld('m5', 1)] },
      wall: ['p9', 's9'],
    });
    state.config = createRuleConfig('standard', { allowRobbingKong });
    return state;
  }

  it('允许抢杠和时补杠进入抢杠响应阶段', () => {
    const state = buildRobberyState(true);
    const after = applyAction(state, 0, { type: 'selfGang', gangKind: 'added', tile: 'm5' }).state;
    expect(after.phase).toBe('claim');
    expect(after.pendingClaims).toMatchObject({ kind: 'robbing_kong', eligibleSeats: [1] });
  });

  it('关闭抢杠和时补杠直接完成并补牌，不再给他人抢杠响应', () => {
    const state = buildRobberyState(false);
    const after = applyAction(state, 0, { type: 'selfGang', gangKind: 'added', tile: 'm5' }).state;
    assertValidGameState(after);
    expect(after.pendingClaims).toBeNull();
    expect(after.phase).toBe('discard');
    expect(after.currentSeat).toBe(0);
    expect(after.melds[0]?.[0]).toMatchObject({
      kind: 'gang',
      gangKind: 'added',
      fromSeat: 1,
    });
    expect(after.drawnTiles[0]).not.toBeNull();
    expect(getLegalActions(after, 1)).toEqual([]);
  });
});
