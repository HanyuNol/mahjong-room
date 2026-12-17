import gbApi from 'gb-mahjong-js/lib/api/index.js';
import gbConstants from 'gb-mahjong-js/lib/core/constants.js';
import { getWinPatterns } from './hand';
import { sortTiles, type FlowerTile, type Tile, type Wind } from './tiles';
import type { FanItem, GameState, Meld, SeatIndex } from './types';

const HONOR_CHAR: Record<string, string> = {
  z1: 'E',
  z2: 'S',
  z3: 'W',
  z4: 'N',
  z5: 'C',
  z6: 'F',
  z7: 'P',
};

const WIND_CHAR: Record<Wind, string> = {
  east: 'E',
  south: 'S',
  west: 'W',
  north: 'N',
};

// gb-mahjong-js 的花牌字段顺序为 梅蘭竹菊春夏秋冬（a..h）；本项目 f1..f8 为 春夏秋冬梅兰竹菊。
const GB_FLOWER_CHAR: Record<FlowerTile, string> = {
  f1: 'e',
  f2: 'f',
  f3: 'g',
  f4: 'h',
  f5: 'a',
  f6: 'b',
  f7: 'c',
  f8: 'd',
};

export interface WinEvaluationInput {
  /** 和牌者最终手牌（含和牌张），张数应为 14 - 3 * 副露数。 */
  concealed: readonly Tile[];
  melds: readonly Meld[];
  winningTile: Tile;
  winType: 'self_draw' | 'discard' | 'robbing_kong';
  fromSeat?: SeatIndex | null;
  roundWind: Wind;
  seatWind: Wind;
  /** 自摸为杠后补牌；点和恒为 false。 */
  selfDrawAfterKong: boolean;
  /** 自摸最后一张牌，或和打出的最后一张牌。 */
  isLastTileWin: boolean;
  /** 和牌前牌池与亮明副露中可见的牌（不含和牌张与暗杠），用于和绝张。 */
  visibleTiles: readonly Tile[];
  /** 和牌者已亮出的花牌（每张计 1 番，计入总分与起和门槛）。 */
  flowers: readonly FlowerTile[];
  minFan: number;
}

export interface WinEvaluation {
  fanItems: FanItem[];
  totalFan: number;
  meetsMinFan: boolean;
}

/** 82 个国标番种（81 个牌型番种 + 花牌 1 番）的稳定索引，供前端/测试核对。 */
export const MCR_FAN_TABLE: readonly FanItem[] = gbConstants.FAN_SCORE.flatMap((fan, fanId) => {
  if (fanId === 0 || fan <= 0) {
    return [];
  }
  const name = gbConstants.FAN_NAME[fanId];
  if (!name) {
    return [];
  }
  return [{ id: `mcr-${fanId}`, name, fan }];
});

function gbTileChar(tile: Tile): string {
  if (tile.startsWith('z')) {
    return HONOR_CHAR[tile]!;
  }
  return `${tile[1]}${tile[0]}`;
}

function formatMeldForGb(meld: Meld): string {
  const suited = !meld.tiles[0].startsWith('z');
  let body: string;
  if (suited) {
    const suit = meld.tiles[0][0];
    body = `${meld.tiles.map((tile) => tile[1]).join('')}${suit}`;
  } else {
    body = meld.tiles.map(gbTileChar).join('');
  }
  const isOpen =
    meld.kind === 'chi' ||
    meld.kind === 'peng' ||
    (meld.kind === 'gang' && meld.gangKind !== 'concealed');
  return `[${body}${isOpen ? ',1' : ''}]`;
}

function removeOneTile(tiles: readonly Tile[], tile: Tile): Tile[] {
  const result: Tile[] = [];
  let removed = false;
  for (const item of tiles) {
    if (!removed && item === tile) {
      removed = true;
      continue;
    }
    result.push(item);
  }
  if (!removed) {
    throw new RangeError(`和牌张 ${tile} 不在手牌中`);
  }
  return result;
}

function buildGbHandString(input: WinEvaluationInput): string {
  const packs = input.melds.map(formatMeldForGb).join('');
  const beforeWin = sortTiles(removeOneTile(input.concealed, input.winningTile));
  const lipai = [...beforeWin, input.winningTile].map(gbTileChar).join('');
  const zimo = input.winType === 'self_draw' ? 1 : 0;
  const gang = input.selfDrawAfterKong || input.winType === 'robbing_kong' ? 1 : 0;
  const haidi = input.isLastTileWin ? 1 : 0;
  const visibleWinningCopies = input.visibleTiles.filter(
    (tile) => tile === input.winningTile,
  ).length;
  const juezhang = visibleWinningCopies === 3 ? 1 : 0;
  const context = `${WIND_CHAR[input.roundWind]}${WIND_CHAR[input.seatWind]}${zimo}${juezhang}${haidi}${gang}`;
  const flowers = input.flowers.map((flower) => GB_FLOWER_CHAR[flower]).join('');
  return `${packs}${lipai}|${context}|${flowers}`;
}

/**
 * 计算和牌番种与番数（国标 82 番：81 个牌型番种 + 花牌每张 1 番）。
 * 只依赖纯数据，不修改入参；非和牌结构返回 0 番且 meetsMinFan=false。
 */
export function evaluateWin(input: WinEvaluationInput): WinEvaluation {
  if (!getWinPatterns(input.concealed, input.melds).any) {
    return { fanItems: [], totalFan: 0, meetsMinFan: false };
  }
  const handString = buildGbHandString(input);
  const result = gbApi.countFan(handString);
  if (!result.isHu) {
    return { fanItems: [], totalFan: 0, meetsMinFan: false };
  }

  const fanItems: FanItem[] = [];
  let flowerCount = 0;
  for (const fanId of result.fanIds) {
    if (fanId === gbConstants.FAN_HUAPAI) {
      flowerCount += 1;
      continue;
    }
    const name = gbConstants.FAN_NAME[fanId];
    const fan = gbConstants.FAN_SCORE[fanId];
    if (!name || fan === undefined) {
      continue;
    }
    fanItems.push({ id: `mcr-${fanId}`, name, fan });
  }
  if (flowerCount > 0) {
    const flowerFan = gbConstants.FAN_SCORE[gbConstants.FAN_HUAPAI] ?? 1;
    fanItems.push({
      id: `mcr-${gbConstants.FAN_HUAPAI}`,
      name: gbConstants.FAN_NAME[gbConstants.FAN_HUAPAI] ?? '花牌',
      fan: flowerCount * flowerFan,
    });
  }
  fanItems.sort((a, b) => b.fan - a.fan || a.id.localeCompare(b.id));
  const totalFan = fanItems.reduce((sum, item) => sum + item.fan, 0);
  return {
    fanItems,
    totalFan,
    meetsMinFan: totalFan >= input.minFan,
  };
}

/** 汇总牌池与亮明副露中可见的牌；excludeDiscardIndex 用于排除正在被和的那张弃牌。 */
export function getVisibleTiles(
  state: GameState,
  excludeDiscardIndex: number | null = null,
): Tile[] {
  const visible: Tile[] = [];
  state.discards.forEach((discard, index) => {
    if (index !== excludeDiscardIndex) {
      visible.push(discard.tile);
    }
  });
  for (const seatMelds of state.melds) {
    for (const meld of seatMelds) {
      if (meld.kind === 'gang' && meld.gangKind === 'concealed') {
        continue;
      }
      visible.push(...meld.tiles);
    }
  }
  return visible;
}
