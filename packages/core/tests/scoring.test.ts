import { describe, expect, it } from 'vitest';
import gbConstants from 'gb-mahjong-js/lib/core/constants.js';
import fanCasesData from 'gb-mahjong-js/lib/test-data/generated-unit-test-cases.json';
import {
  evaluateWin,
  MCR_FAN_TABLE,
  type FlowerTile,
  type Meld,
  type Tile,
  type Wind,
  type WinEvaluationInput,
} from '../src/index';
import { tiles } from './testUtils';

const HONOR_TO_TILE: Record<string, Tile> = {
  E: 'z1',
  S: 'z2',
  W: 'z3',
  N: 'z4',
  C: 'z5',
  F: 'z6',
  P: 'z7',
};
const WIND_MAP: Record<string, Wind> = { E: 'east', S: 'south', W: 'west', N: 'north' };
// gb 花牌字符 a..h = 梅蘭竹菊春夏秋冬；本项目 f1..f8 = 春夏秋冬梅兰竹菊。
const GB_FLOWER_TO_TILE: Record<string, FlowerTile> = {
  a: 'f5',
  b: 'f6',
  c: 'f7',
  d: 'f8',
  e: 'f1',
  f: 'f2',
  g: 'f3',
  h: 'f4',
};

function parseTileChunk(body: string): Tile[] {
  if (/^[0-9]+[mps]$/.test(body)) {
    const suit = body[body.length - 1]!;
    return [...body.slice(0, -1)].map((digit) => `${suit}${digit}` as Tile);
  }
  return [...body].map((char) => HONOR_TO_TILE[char]!);
}

function parseFlowerPart(flowerPart: string): FlowerTile[] {
  if (flowerPart.length === 0 || flowerPart === '0') return [];
  if (/^[0-8]$/.test(flowerPart)) {
    return Array.from(
      { length: Number(flowerPart) },
      (_, index) => GB_FLOWER_TO_TILE[String.fromCharCode(97 + index)]!,
    );
  }
  return [...flowerPart].map((char) => GB_FLOWER_TO_TILE[char]!);
}

/** 把 gb-mahjong-js 测试数据格式转换为本项目 evaluateWin 输入（仅用于测试对照）。 */
function convertGbCase(input: string): WinEvaluationInput {
  const [handPart = '', ctxPart = '', flowerPart = ''] = input.split('|');
  let rest = handPart;
  const melds: Meld[] = [];
  while (rest.startsWith('[')) {
    const end = rest.indexOf(']');
    const inner = rest.slice(1, end);
    rest = rest.slice(end + 1);
    const [body = '', offerText] = inner.split(',');
    const meldTiles = parseTileChunk(body);
    const offer = offerText ? Number(offerText) : meldTiles.length === 4 ? 0 : 1;
    if (meldTiles.length === 3) {
      const suitedSequence =
        /^[0-9]{3}[mps]$/.test(body) &&
        Number(body[1]) === Number(body[0]) + 1 &&
        Number(body[2]) === Number(body[0]) + 2;
      if (suitedSequence) {
        melds.push({
          kind: 'chi',
          tiles: meldTiles as [Tile, Tile, Tile],
          claimedTile: meldTiles[1]!,
          fromSeat: 1,
        });
      } else {
        melds.push({ kind: 'peng', tiles: meldTiles as [Tile, Tile, Tile], fromSeat: 1 });
      }
    } else {
      melds.push({
        kind: 'gang',
        gangKind: offer > 0 ? 'exposed' : 'concealed',
        tiles: meldTiles as [Tile, Tile, Tile, Tile],
        fromSeat: offer > 0 ? 1 : null,
      });
    }
  }

  const concealed: Tile[] = [];
  for (let index = 0; index < rest.length;) {
    const char = rest[index]!;
    if (/[0-9]/.test(char)) {
      let end = index;
      while (end < rest.length && /[0-9]/.test(rest[end]!)) end += 1;
      const digits = rest.slice(index, end);
      const suit = rest[end]!;
      index = end + 1;
      for (const digit of digits) concealed.push(`${suit}${digit}` as Tile);
    } else {
      concealed.push(HONOR_TO_TILE[char]!);
      index += 1;
    }
  }

  const winningTile = concealed[concealed.length - 1]!;
  const zimo = ctxPart[2] === '1';
  const gang = ctxPart[5] === '1';
  const winType = gang && !zimo ? 'robbing_kong' : zimo ? 'self_draw' : 'discard';
  return {
    concealed,
    melds,
    winningTile,
    winType,
    fromSeat: winType === 'self_draw' ? null : 1,
    roundWind: WIND_MAP[ctxPart[0] ?? 'E'] ?? 'east',
    seatWind: WIND_MAP[ctxPart[1] ?? 'E'] ?? 'east',
    selfDrawAfterKong: zimo && gang,
    isLastTileWin: ctxPart[4] === '1',
    visibleTiles: ctxPart[3] === '1' ? [winningTile, winningTile, winningTile] : [],
    flowers: parseFlowerPart(flowerPart),
    minFan: 0,
  };
}

function baseInput(overrides: Partial<WinEvaluationInput>): WinEvaluationInput {
  return {
    concealed: [],
    melds: [],
    winningTile: 'm1',
    winType: 'discard',
    roundWind: 'east',
    seatWind: 'east',
    selfDrawAfterKong: false,
    isLastTileWin: false,
    visibleTiles: [],
    flowers: [],
    minFan: 8,
    ...overrides,
  };
}

const LOW_FAN_HAND = baseInput({
  concealed: tiles('s4 s5 s6 z1 z1'),
  melds: [
    { kind: 'chi', tiles: ['m1', 'm2', 'm3'], claimedTile: 'm3', fromSeat: 1 },
    { kind: 'chi', tiles: ['p1', 'p2', 'p3'], claimedTile: 'p3', fromSeat: 2 },
    { kind: 'chi', tiles: ['s7', 's8', 's9'], claimedTile: 's9', fromSeat: 3 },
  ],
  winningTile: 'z1',
  winType: 'discard',
});

describe('国标 82 番适配器（81 牌型 + 花牌）', () => {
  it('番表包含 82 个番种（含花牌 1 番）且关键番值正确', () => {
    expect(MCR_FAN_TABLE).toHaveLength(82);
    const byName = new Map(MCR_FAN_TABLE.map((item) => [item.name, item.fan]));
    expect(byName.get('大四喜')).toBe(88);
    expect(byName.get('十三幺')).toBe(88);
    expect(byName.get('九莲宝灯')).toBe(88);
    expect(byName.get('清一色')).toBe(24);
    expect(byName.get('七对')).toBe(24);
    expect(byName.get('抢杠和')).toBe(8);
    expect(byName.get('明暗杠')).toBe(5);
    expect(byName.get('自摸')).toBe(1);
    expect(byName.get('花牌')).toBe(1);
    expect(new Set(MCR_FAN_TABLE.map((item) => item.id)).size).toBe(82);
  });

  it('82 番按官方番值档分布正确', () => {
    const tierCounts: Record<number, number> = {};
    for (const item of MCR_FAN_TABLE) {
      tierCounts[item.fan] = (tierCounts[item.fan] ?? 0) + 1;
    }
    expect(tierCounts).toEqual({
      1: 13,
      2: 10,
      4: 4,
      5: 1,
      6: 7,
      8: 9,
      12: 5,
      16: 6,
      24: 9,
      32: 3,
      48: 2,
      64: 6,
      88: 7,
    });
  });

  it('大四喜示例按国标番表算番并计入上下文番种', () => {
    const result = evaluateWin(
      baseInput({
        concealed: tiles('z3 z3 z3 z4 z4 z4 p5 p5'),
        melds: [
          { kind: 'peng', tiles: ['z1', 'z1', 'z1'], fromSeat: 1 },
          {
            kind: 'gang',
            gangKind: 'exposed',
            tiles: ['z2', 'z2', 'z2', 'z2'],
            fromSeat: 2,
          },
        ],
        winningTile: 'z4',
        winType: 'self_draw',
      }),
    );

    const names = result.fanItems.map((item) => item.name);
    expect(names).toContain('大四喜');
    expect(names).toContain('混一色');
    expect(names).toContain('双暗刻');
    expect(names).toContain('明杠');
    expect(names).toContain('自摸');
    expect(names).not.toContain('三风刻');
    expect(names).not.toContain('碰碰和');
    expect(names).not.toContain('圈风刻');
    expect(result.totalFan).toBe(88 + 6 + 2 + 1 + 1);
    expect(result.meetsMinFan).toBe(true);
  });

  it('十三幺按 88 番计，低番牌在 8 番门槛下不通过', () => {
    const orphans = evaluateWin(
      baseInput({
        concealed: tiles('m1 m9 p1 p9 s1 s9 z1 z2 z3 z4 z5 z6 z7 m1'),
        winningTile: 'm1',
        winType: 'discard',
      }),
    );
    expect(orphans.fanItems.map((item) => item.name)).toContain('十三幺');
    expect(orphans.totalFan).toBe(88);

    const low = evaluateWin(LOW_FAN_HAND);
    expect(low.totalFan).toBe(3);
    expect(low.fanItems.map((item) => item.name)).toContain('喜相逢');
    expect(low.fanItems.map((item) => item.name)).toContain('连六');
    expect(low.meetsMinFan).toBe(false);
  });

  it('花牌每张计 1 番、汇总为一项并计入 8 番起和门槛', () => {
    const withFiveFlowers = evaluateWin(
      baseInput({
        ...LOW_FAN_HAND,
        flowers: ['f1', 'f2', 'f3', 'f4', 'f5'],
      }),
    );
    expect(withFiveFlowers.fanItems.find((item) => item.name === '花牌')).toEqual({
      id: `mcr-${genIdOfFlowerFan()}`,
      name: '花牌',
      fan: 5,
    });
    expect(withFiveFlowers.totalFan).toBe(8);
    expect(withFiveFlowers.meetsMinFan).toBe(true);

    const withFourFlowers = evaluateWin(
      baseInput({ ...LOW_FAN_HAND, flowers: ['f1', 'f2', 'f3', 'f4'] }),
    );
    expect(withFourFlowers.totalFan).toBe(7);
    expect(withFourFlowers.meetsMinFan).toBe(false);
  });

  it('无番和按 8 番计并通过起和门槛（含花牌时花牌另计）', () => {
    const result = evaluateWin(
      baseInput({
        concealed: tiles('p6 p7 p8 s5 s6 s7 z3 z3'),
        melds: [
          { kind: 'chi', tiles: ['m1', 'm2', 'm3'], claimedTile: 'm3', fromSeat: 1 },
          { kind: 'chi', tiles: ['m3', 'm4', 'm5'], claimedTile: 'm5', fromSeat: 2 },
        ],
        winningTile: 's7',
        winType: 'discard',
      }),
    );
    expect(result.fanItems.map((item) => item.name)).toEqual(['无番和']);
    expect(result.totalFan).toBe(8);
    expect(result.meetsMinFan).toBe(true);

    const withFlowers = evaluateWin(
      baseInput({
        concealed: tiles('p6 p7 p8 s5 s6 s7 z3 z3'),
        melds: [
          { kind: 'chi', tiles: ['m1', 'm2', 'm3'], claimedTile: 'm3', fromSeat: 1 },
          { kind: 'chi', tiles: ['m3', 'm4', 'm5'], claimedTile: 'm5', fromSeat: 2 },
        ],
        winningTile: 's7',
        winType: 'discard',
        flowers: ['f1', 'f5'],
      }),
    );
    expect(withFlowers.fanItems.map((item) => item.name).sort()).toEqual(['无番和', '花牌']);
    expect(withFlowers.fanItems.find((item) => item.name === '花牌')?.fan).toBe(2);
    expect(withFlowers.totalFan).toBe(10);
    expect(withFlowers.meetsMinFan).toBe(true);
  });

  it('对照 gb-mahjong-js 的 122 个无花牌 + 8 个花牌用例逐项匹配番种（覆盖全部 82 番）', () => {
    let checked = 0;
    const coveredIds = new Set<string>();
    for (const testCase of fanCasesData.fanCases) {
      const expectedNames = testCase.expectedNames ?? [];
      const altNames = testCase.altExpectedNames ?? [];
      const normalize = (names: string[]): { ids: string[]; totalFan: number } => {
        const flowerCount = names.filter((name) => name === 'FAN_HUAPAI').length;
        const ids = names
          .filter((name) => name !== 'FAN_HUAPAI')
          .map((name) => `mcr-${String(gbConstants[name])}`);
        if (flowerCount > 0) ids.push(`mcr-${String(gbConstants.FAN_HUAPAI)}`);
        const totalFan = names.reduce((sum, name) => {
          const fanId = gbConstants[name] as number | undefined;
          return sum + (fanId === undefined ? 0 : (gbConstants.FAN_SCORE[fanId] ?? 0));
        }, 0);
        return { ids: ids.sort(), totalFan };
      };
      const expected = normalize(expectedNames);
      const alt = altNames.length > 0 ? normalize(altNames) : null;

      const result = evaluateWin(convertGbCase(testCase.input));
      const actualIds = result.fanItems.map((item) => item.id).sort();
      const actualTotal = result.fanItems.reduce((sum, item) => sum + item.fan, 0);
      expect(actualTotal).toBe(result.totalFan);
      const matches =
        (JSON.stringify(actualIds) === JSON.stringify(expected.ids) &&
          result.totalFan === expected.totalFan) ||
        (alt !== null &&
          JSON.stringify(actualIds) === JSON.stringify(alt.ids) &&
          result.totalFan === alt.totalFan);
      expect(matches, `${testCase.input} => ${actualIds.join(',')} / ${result.totalFan}`).toBe(
        true,
      );
      for (const id of actualIds) coveredIds.add(id);
      checked += 1;
    }
    expect(checked).toBe(fanCasesData.fanCases.length);
    expect(checked).toBeGreaterThanOrEqual(130);
    expect(coveredIds.size).toBe(82);
  });
});

function genIdOfFlowerFan(): number {
  return gbConstants.FAN_HUAPAI;
}
