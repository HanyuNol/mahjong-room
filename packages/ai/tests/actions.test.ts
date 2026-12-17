import { describe, expect, it } from 'vitest';
import type { Action } from '@mahjong/core';
import { actionsEqual, findLegalAction } from '../src/actions';

describe('AI 动作语义比较', () => {
  it('吃牌动作的两张牌顺序应视为等价', () => {
    const first: Action = { type: 'claim', claim: { kind: 'chi', tiles: ['s1', 's2'] } };
    const second: Action = { type: 'claim', claim: { kind: 'chi', tiles: ['s2', 's1'] } };

    expect(actionsEqual(first, second)).toBe(true);
    expect(
      actionsEqual(first, { type: 'claim', claim: { kind: 'chi', tiles: ['s1', 's3'] } }),
    ).toBe(false);
  });

  it('不同动作类型、牌张与杠类型不应视为等价', () => {
    const discard: Action = { type: 'discard', tile: 'm1' };
    const concealed: Action = { type: 'selfGang', gangKind: 'concealed', tile: 'm1' };
    const added: Action = { type: 'selfGang', gangKind: 'added', tile: 'm1' };
    const peng: Action = { type: 'claim', claim: { kind: 'peng' } };

    expect(actionsEqual(discard, { type: 'discard', tile: 'm1' })).toBe(true);
    expect(actionsEqual(discard, { type: 'discard', tile: 'm9' })).toBe(false);
    expect(actionsEqual(concealed, added)).toBe(false);
    expect(actionsEqual(concealed, { type: 'selfGang', gangKind: 'concealed', tile: 'm2' })).toBe(
      false,
    );
    expect(actionsEqual(peng, { type: 'claim', claim: { kind: 'pass' } })).toBe(false);
  });

  it('findLegalAction 应按语义查找并返回原始合法动作对象', () => {
    const legalChi: Action = { type: 'claim', claim: { kind: 'chi', tiles: ['s2', 's1'] } };
    const legal: Action[] = [legalChi, { type: 'claim', claim: { kind: 'pass' } }];
    const found = findLegalAction(legal, {
      type: 'claim',
      claim: { kind: 'chi', tiles: ['s1', 's2'] },
    });

    expect(found).toBe(legalChi);
    expect(
      findLegalAction(legal, { type: 'discard', tile: 'm1' }),
      '不存在的动作应返回 null',
    ).toBeNull();
  });
});
