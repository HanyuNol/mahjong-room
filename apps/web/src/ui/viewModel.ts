import {
  DEFAULT_RULE_CONFIG,
  RULE_PRESETS,
  formatRuleConfig,
  seatWind,
  sortTiles,
  type Action,
  type FanItem,
  type FlowerTile,
  type MeldView,
  type PlayerView,
  type RuleConfig,
  type SeatIndex,
  type SettlementResult,
  type Tile,
  type Wind,
} from '@mahjong/core';
import type { BotDifficulty } from '@mahjong/room';
import type { LocalMatchRecord } from '../local';
import type { RoomViewSnapshot, UiPublicSeat, UiPublicSeats } from './types';

export const SEAT_INDICES: readonly SeatIndex[] = [0, 1, 2, 3];

export type TablePosition = 'bottom' | 'right' | 'top' | 'left';
const TABLE_POSITIONS: readonly TablePosition[] = ['bottom', 'right', 'top', 'left'];

export const DIFFICULTY_LABELS: Record<BotDifficulty, string> = {
  easy: '简单',
  normal: '普通',
  hard: '困难',
};

const WIND_LABELS: Record<Wind, string> = {
  east: '东',
  south: '南',
  west: '西',
  north: '北',
};

const FLOWER_NAMES: Record<FlowerTile, string> = {
  f1: '春',
  f2: '夏',
  f3: '秋',
  f4: '冬',
  f5: '梅',
  f6: '兰',
  f7: '竹',
  f8: '菊',
};

const HONOR_NAMES: Record<string, string> = {
  z1: '东',
  z2: '南',
  z3: '西',
  z4: '北',
  z5: '中',
  z6: '发',
  z7: '白',
};

const SUIT_NAMES: Record<string, string> = {
  m: '万',
  p: '筒',
  s: '条',
};

const RANK_NAMES = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

export function flowerName(flower: FlowerTile): string {
  return FLOWER_NAMES[flower];
}

/** 牌的中文名（花牌返回花名）。 */
export function tileName(tile: Tile | FlowerTile): string {
  if (tile.startsWith('f')) {
    return FLOWER_NAMES[tile as FlowerTile];
  }
  if (tile.startsWith('z')) {
    return HONOR_NAMES[tile] ?? tile;
  }
  const rank = Number(tile[1]);
  const suit = SUIT_NAMES[tile[0] ?? ''] ?? '';
  return `${RANK_NAMES[rank - 1] ?? tile[1]}${suit}`;
}

/** 本项目牌码到 mahjong-tiles 文件名的映射：m1 → 1m.png，z1 → z1.png，f1 → f1.png。 */
export function tileAssetFileName(tile: Tile | FlowerTile): string {
  if (tile.startsWith('m') || tile.startsWith('p') || tile.startsWith('s')) {
    return `${tile[1]}${tile[0]}.png`;
  }
  return `${tile}.png`;
}

export function tileAssetUrl(tile: Tile | FlowerTile): string {
  return `/tiles/${tileAssetFileName(tile)}`;
}

export function getRelativePosition(humanSeat: SeatIndex, seat: SeatIndex): TablePosition {
  return TABLE_POSITIONS[(seat - humanSeat + 4) % 4]!;
}

export function getSeatPositions(humanSeat: SeatIndex): Record<SeatIndex, TablePosition> {
  const positions = {} as Record<SeatIndex, TablePosition>;
  for (const seat of SEAT_INDICES) {
    positions[seat] = getRelativePosition(humanSeat, seat);
  }
  return positions;
}

export function windLabel(wind: Wind): string {
  return WIND_LABELS[wind];
}

/** 门风中文标签，如“东风”。 */
export function getSeatWindLabel(dealerSeat: SeatIndex, seat: SeatIndex): string {
  return `${WIND_LABELS[seatWind(dealerSeat, seat)]}风`;
}

/** 圈风中文标签，如“东风圈”。 */
export function getRoundWindLabel(roundWind: Wind): string {
  return `${WIND_LABELS[roundWind]}风圈`;
}

export function getSortedHand(view: PlayerView): Tile[] {
  return sortTiles(view.hand);
}

export interface HandTileSlot {
  key: string;
  tile: Tile;
  source: 'hand' | 'drawn';
}

/** 手牌排序后的显示槽位；摸牌作为独立槽位附在最后。 */
export function getHandSlots(view: PlayerView): HandTileSlot[] {
  const slots: HandTileSlot[] = getSortedHand(view).map((tile, index) => ({
    key: `hand:${index}:${tile}`,
    tile,
    source: 'hand',
  }));
  if (view.drawnTile !== null) {
    slots.push({ key: `drawn:${view.drawnTile}`, tile: view.drawnTile, source: 'drawn' });
  }
  return slots;
}

/** 当前合法可打出的牌种集合（来自 PlayerView.legalActions）。 */
export function getDiscardableTiles(view: PlayerView): Tile[] {
  const tiles = new Set<Tile>();
  for (const action of view.legalActions) {
    if (action.type === 'discard') {
      tiles.add(action.tile);
    }
  }
  return sortTiles([...tiles]);
}

export function getMeldTileSlots(meld: MeldView): (Tile | null)[] {
  if (meld.kind === 'gang') {
    return meld.tiles === null ? [null, null, null, null] : meld.tiles;
  }
  return meld.tiles;
}

export function getMeldLabel(meld: MeldView): string {
  switch (meld.kind) {
    case 'chi':
      return '吃';
    case 'peng':
      return '碰';
    case 'gang':
      return meld.gangKind === 'concealed' ? '暗杠' : meld.gangKind === 'added' ? '补杠' : '明杠';
  }
}

export function getClaimDiscardTile(view: PlayerView): Tile | null {
  if (view.phase !== 'claim') return null;
  const last = view.discards[view.discards.length - 1];
  return last ? last.tile : null;
}

export type ActionButtonKind =
  'hu' | 'gang' | 'peng' | 'chi' | 'pass' | 'selfGangConcealed' | 'selfGangAdded';

export interface ActionButton {
  id: string;
  testId: string;
  kind: ActionButtonKind;
  label: string;
  detail: string | null;
  ariaLabel: string;
  action: Action;
  isHu: boolean;
  chiTiles: [Tile, Tile] | null;
}

function chiButton(index: number, tiles: [Tile, Tile], discardTile: Tile | null): ActionButton {
  const [first, second] = tiles;
  const suit = SUIT_NAMES[first[0] ?? ''] ?? '';
  const pairLabel = `${first[1]}-${second[1]} ${suit}`;
  const discardLabel = discardTile === null ? '' : `（吃 ${tileName(discardTile)}）`;
  const label = `吃 ${pairLabel}`;
  return {
    id: `chi-${index}`,
    testId: `action-chi-${index}`,
    kind: 'chi',
    label,
    detail: discardTile === null ? null : tileName(discardTile),
    ariaLabel: `吃 ${tileName(first)} ${tileName(second)}${discardLabel}`,
    action: { type: 'claim', claim: { kind: 'chi', tiles: [first, second] } },
    isHu: false,
    chiTiles: tiles,
  };
}

/** 从 PlayerView.legalActions 派生操作栏按钮（吃法逐个展开；出牌由手牌选择区处理）。 */
export function getLegalActionButtons(view: PlayerView): ActionButton[] {
  const buttons: ActionButton[] = [];
  const claimDiscard = getClaimDiscardTile(view);
  let chiIndex = 0;

  for (const action of view.legalActions) {
    if (action.type === 'discard') continue;
    if (action.type === 'selfHu') {
      buttons.push({
        id: 'hu',
        testId: 'action-hu',
        kind: 'hu',
        label: '胡',
        detail: '自摸',
        ariaLabel: '自摸胡牌',
        action,
        isHu: true,
        chiTiles: null,
      });
      continue;
    }
    if (action.type === 'selfGang') {
      const concealed = action.gangKind === 'concealed';
      const name = tileName(action.tile);
      buttons.push({
        id: `self-gang-${action.gangKind}-${action.tile}`,
        testId: `action-gang-${action.gangKind}-${action.tile}`,
        kind: concealed ? 'selfGangConcealed' : 'selfGangAdded',
        label: concealed ? '暗杠' : '补杠',
        detail: name,
        ariaLabel: `${concealed ? '暗杠' : '补杠'} ${name}`,
        action,
        isHu: false,
        chiTiles: null,
      });
      continue;
    }
    const claim = action.claim;
    switch (claim.kind) {
      case 'hu':
        buttons.push({
          id: 'hu',
          testId: 'action-hu',
          kind: 'hu',
          label: '胡',
          detail: null,
          ariaLabel: '胡牌',
          action,
          isHu: true,
          chiTiles: null,
        });
        break;
      case 'gang':
        buttons.push({
          id: 'gang',
          testId: 'action-gang',
          kind: 'gang',
          label: '杠',
          detail: claimDiscard === null ? null : tileName(claimDiscard),
          ariaLabel: claimDiscard === null ? '杠' : `杠 ${tileName(claimDiscard)}`,
          action,
          isHu: false,
          chiTiles: null,
        });
        break;
      case 'peng':
        buttons.push({
          id: 'peng',
          testId: 'action-peng',
          kind: 'peng',
          label: '碰',
          detail: claimDiscard === null ? null : tileName(claimDiscard),
          ariaLabel: claimDiscard === null ? '碰' : `碰 ${tileName(claimDiscard)}`,
          action,
          isHu: false,
          chiTiles: null,
        });
        break;
      case 'chi':
        buttons.push(chiButton(chiIndex, claim.tiles, claimDiscard));
        chiIndex += 1;
        break;
      case 'pass':
        buttons.push({
          id: 'pass',
          testId: 'action-pass',
          kind: 'pass',
          label: '过',
          detail: null,
          ariaLabel: '过',
          action,
          isHu: false,
          chiTiles: null,
        });
        break;
    }
  }

  // 响应窗口里把“过”固定在最后，胡/杠/碰/吃在前。
  const passButtons = buttons.filter((button) => button.kind === 'pass');
  if (passButtons.length > 0) {
    return [...buttons.filter((button) => button.kind !== 'pass'), ...passButtons];
  }
  return buttons;
}

export interface TableStatusView {
  text: string;
  tone: 'human' | 'waiting' | 'bot' | 'ended';
}

export function getTableStatus(snapshot: RoomViewSnapshot): TableStatusView {
  if (snapshot.status === 'closed') {
    return { text: '房间已关闭', tone: 'ended' };
  }
  if (snapshot.status === 'settled') {
    return { text: '本局结束', tone: 'ended' };
  }
  if (snapshot.status !== 'playing' || snapshot.playerView === null) {
    return { text: '等待开局', tone: 'waiting' };
  }
  const view = snapshot.playerView;
  if (view.phase === 'ended') {
    return { text: '本局结束', tone: 'ended' };
  }
  if (snapshot.awaitingHuman) {
    return {
      text: view.phase === 'claim' ? '等待你的响应' : '轮到你出牌',
      tone: 'human',
    };
  }
  const currentSeatOccupant = snapshot.seats[view.currentSeat];
  if (currentSeatOccupant.kind === 'human' && currentSeatOccupant.connected === false) {
    return { text: `等待 座位 ${view.currentSeat + 1} 重连…`, tone: 'waiting' };
  }
  if (view.phase === 'claim') {
    return { text: '等待响应', tone: 'waiting' };
  }
  if (view.currentSeat === snapshot.humanSeat) {
    return { text: '轮到你出牌', tone: 'human' };
  }
  const currentSeat = snapshot.seats[view.currentSeat];
  if (currentSeat.kind === 'bot') {
    return { text: '人机行动中…', tone: 'bot' };
  }
  return { text: '等待行动', tone: 'waiting' };
}

export function getSeatDisplayName(seats: UiPublicSeats, seat: SeatIndex): string {
  const occupant = seats[seat];
  switch (occupant.kind) {
    case 'empty':
      return '空座';
    case 'human':
      return occupant.name;
    case 'bot':
      return occupant.name;
  }
}

export function describeSeatOccupant(occupant: UiPublicSeat): string {
  switch (occupant.kind) {
    case 'empty':
      return '空座';
    case 'human':
      return occupant.name;
    case 'bot':
      return `${occupant.name}（${DIFFICULTY_LABELS[occupant.difficulty]}）`;
  }
}

export function formatSignedScore(value: number): string {
  if (value > 0) return `+${value}`;
  return `${value}`;
}

export function formatFanItem(item: FanItem): string {
  return `${item.name} ${item.fan} 番`;
}

export function formatFanItems(items: readonly FanItem[]): string {
  return items.length === 0 ? '无番种' : items.map(formatFanItem).join('、');
}

export function formatRuleConfigLabel(ruleConfig: RuleConfig): string {
  return formatRuleConfig(ruleConfig);
}

export function formatRuleConfigShort(ruleConfig: RuleConfig): string {
  const preset = RULE_PRESETS.find((item) => item.minFan === ruleConfig.minFan);
  const base =
    preset === undefined
      ? `${ruleConfig.minFan} 番`
      : preset.id === 'standard'
        ? '标准 8 番'
        : preset.name;
  return `${base}${ruleConfig.allowRobbingKong ? '' : ' · 禁抢杠'}`;
}

export function formatRuleSummary(ruleConfig: RuleConfig): string {
  return `${formatRuleConfig(ruleConfig)} · MCR 底分 8 · 144 张含 8 花牌 · 每局轮庄 · 暗杠隐藏`;
}

/** 将 ISO 时间格式化成本地 `YYYY-MM-DD HH:mm`；非法输入原样返回。 */
export function formatPlayedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface FanItemView {
  id: string;
  name: string;
  fan: number;
  text: string;
  isFlower: boolean;
}

export interface SettlementScoreRow {
  seat: SeatIndex;
  seatLabel: string;
  name: string;
  change: number;
  changeText: string;
  cumulative: number;
  cumulativeText: string;
  isWinner: boolean;
}

export interface SeatRecordView {
  seat: SeatIndex;
  seatLabel: string;
  name: string;
  roleLabel: string;
  isHuman: boolean;
  isBot: boolean;
  difficultyLabel: string | null;
}

export interface SettlementView {
  kind: 'win' | 'draw';
  isDraw: boolean;
  resultLabel: string;
  methodLabel: string;
  title: string;
  winnerSeat: SeatIndex | null;
  winnerName: string | null;
  winningTile: Tile | null;
  winningTileName: string | null;
  fromSeat: SeatIndex | null;
  fromName: string | null;
  fanItems: FanItemView[];
  fanItemsText: string;
  totalFan: number;
  basePoints: number;
  scoreRows: SettlementScoreRow[];
  scoreChanges: [number, number, number, number];
  nextDealerSeat: SeatIndex;
  nextDealerLabel: string;
}

const WIN_METHOD_LABELS = {
  self_draw: '自摸',
  discard: '点和',
  robbing_kong: '抢杠和',
} as const;

const WIN_TITLE_LABELS = {
  self_draw: '自摸和牌',
  discard: '点和',
  robbing_kong: '抢杠和',
} as const;

export function getSeatRecordViews(seats: UiPublicSeats, humanSeat: SeatIndex): SeatRecordView[] {
  return SEAT_INDICES.map((seat) => {
    const occupant = seats[seat];
    switch (occupant.kind) {
      case 'empty':
        return {
          seat,
          seatLabel: `座位 ${seat + 1}`,
          name: '空座',
          roleLabel: '空位',
          isHuman: false,
          isBot: false,
          difficultyLabel: null,
        };
      case 'human':
        return {
          seat,
          seatLabel: `座位 ${seat + 1}`,
          name: occupant.name,
          roleLabel: seat === humanSeat ? '真人 · 我' : '真人',
          isHuman: true,
          isBot: false,
          difficultyLabel: null,
        };
      case 'bot':
        return {
          seat,
          seatLabel: `座位 ${seat + 1}`,
          name: occupant.name,
          roleLabel: `人机 · ${DIFFICULTY_LABELS[occupant.difficulty]}`,
          isHuman: false,
          isBot: true,
          difficultyLabel: DIFFICULTY_LABELS[occupant.difficulty],
        };
    }
  });
}

export function formatSettlement(
  settlement: SettlementResult,
  seats: UiPublicSeats,
  scores: readonly [number, number, number, number],
): SettlementView {
  const winner = settlement.winner;
  const nextDealerName = getSeatDisplayName(seats, settlement.nextDealerSeat);
  const base = {
    scoreChanges: settlement.scoreChanges,
    nextDealerSeat: settlement.nextDealerSeat,
    nextDealerLabel: `座位 ${settlement.nextDealerSeat + 1} · ${nextDealerName}`,
  };

  if (settlement.type === 'draw' || winner === null) {
    return {
      ...base,
      kind: 'draw',
      isDraw: true,
      resultLabel: '流局',
      methodLabel: '流局',
      title: '流局',
      winnerSeat: null,
      winnerName: null,
      winningTile: null,
      winningTileName: null,
      fromSeat: null,
      fromName: null,
      fanItems: [],
      fanItemsText: '无番种',
      totalFan: 0,
      basePoints: 0,
      scoreRows: SEAT_INDICES.map((seat) => {
        const change = settlement.scoreChanges[seat] ?? 0;
        const cumulative = scores[seat] ?? 0;
        return {
          seat,
          seatLabel: `座位 ${seat + 1}`,
          name: getSeatDisplayName(seats, seat),
          change,
          changeText: formatSignedScore(change),
          cumulative,
          cumulativeText: `${cumulative}`,
          isWinner: false,
        };
      }),
    };
  }

  const methodLabel = WIN_METHOD_LABELS[winner.winType];
  const fanItems: FanItemView[] = winner.fanItems.map((item) => ({
    id: item.id,
    name: item.name,
    fan: item.fan,
    text: formatFanItem(item),
    isFlower: item.name === '花牌',
  }));
  const fromName = winner.fromSeat === null ? null : getSeatDisplayName(seats, winner.fromSeat);
  return {
    ...base,
    kind: 'win',
    isDraw: false,
    resultLabel: '和牌',
    methodLabel,
    title: WIN_TITLE_LABELS[winner.winType],
    winnerSeat: winner.seat,
    winnerName: getSeatDisplayName(seats, winner.seat),
    winningTile: winner.winningTile,
    winningTileName: tileName(winner.winningTile),
    fromSeat: winner.fromSeat,
    fromName,
    fanItems,
    fanItemsText: formatFanItems(winner.fanItems),
    totalFan: winner.totalFan,
    basePoints: winner.basePoints,
    scoreRows: SEAT_INDICES.map((seat) => {
      const change = settlement.scoreChanges[seat] ?? 0;
      const cumulative = scores[seat] ?? 0;
      return {
        seat,
        seatLabel: `座位 ${seat + 1}`,
        name: getSeatDisplayName(seats, seat),
        change,
        changeText: formatSignedScore(change),
        cumulative,
        cumulativeText: `${cumulative}`,
        isWinner: seat === winner.seat,
      };
    }),
  };
}

export interface MatchRecordView {
  playedAtText: string;
  roundLabel: string;
  ruleLabel: string;
  resultLabel: string;
  methodLabel: string;
  settlement: SettlementView;
  seatViews: SeatRecordView[];
}

export function formatMatchRecord(record: LocalMatchRecord): MatchRecordView {
  const settlement = formatSettlement(record.settlement, record.seats, record.scores);
  return {
    playedAtText: formatPlayedAt(record.playedAt),
    roundLabel: `第 ${record.round} 局`,
    ruleLabel: formatRuleConfig(record.ruleConfig ?? DEFAULT_RULE_CONFIG),
    resultLabel: settlement.resultLabel,
    methodLabel: settlement.methodLabel,
    settlement,
    seatViews: getSeatRecordViews(record.seats, record.humanSeat),
  };
}
