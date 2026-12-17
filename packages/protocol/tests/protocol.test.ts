import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, isPublicRuleConfigView, parseRoomCommand } from '../src/index';

describe('在线协议 v2 规则变体（FR-13）', () => {
  it('协议版本为 2，公开规则配置仅接受 0/4/8 门槛与布尔抢杠和', () => {
    expect(PROTOCOL_VERSION).toBe(2);
    for (const minFan of [0, 4, 8] as const) {
      for (const allowRobbingKong of [true, false]) {
        expect(isPublicRuleConfigView({ minFan, allowRobbingKong })).toBe(true);
      }
    }
    for (const invalid of [
      null,
      undefined,
      [],
      { minFan: 2, allowRobbingKong: true },
      { minFan: 6, allowRobbingKong: true },
      { minFan: 8, allowRobbingKong: 'true' },
      { minFan: 8, allowRobbingKong: true, allowMultipleWinners: false },
      { minFan: 8 },
      { allowRobbingKong: true },
    ]) {
      expect(isPublicRuleConfigView(invalid), JSON.stringify(invalid)).toBe(false);
    }
  });

  it('parseRoomCommand 解析 setRuleConfig 并拒绝非法负载', () => {
    expect(
      parseRoomCommand({
        type: 'setRuleConfig',
        ruleConfig: { minFan: 4, allowRobbingKong: false },
      }),
    ).toEqual({
      type: 'setRuleConfig',
      ruleConfig: { minFan: 4, allowRobbingKong: false },
    });
    expect(
      parseRoomCommand({
        type: 'setRuleConfig',
        ruleConfig: { minFan: 8, allowRobbingKong: true, extra: 1 },
      }),
    ).toBeNull();
    expect(
      parseRoomCommand({
        type: 'setRuleConfig',
        ruleConfig: { minFan: 5, allowRobbingKong: true },
      }),
    ).toBeNull();
    expect(parseRoomCommand({ type: 'setRuleConfig' })).toBeNull();
    expect(
      parseRoomCommand({
        type: 'setRuleConfig',
        ruleConfig: { minFan: 8, allowRobbingKong: true },
        seat: 1,
      }),
    ).toEqual({
      type: 'setRuleConfig',
      ruleConfig: { minFan: 8, allowRobbingKong: true },
    });
  });
});
