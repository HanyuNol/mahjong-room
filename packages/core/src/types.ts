import type { FlowerTile, SeatIndex, Tile, WallTile, Wind } from './tiles';

export type { FlowerTile, SeatIndex, Tile, WallTile, Wind } from './tiles';

export interface RuleConfig {
  minFan: number;
  allowMultipleWinners: boolean;
  allowRobbingKong: boolean;
}

export const DEFAULT_RULE_CONFIG: RuleConfig = {
  minFan: 8,
  allowMultipleWinners: false,
  allowRobbingKong: true,
};

export type ChiMeld = {
  kind: 'chi';
  tiles: [Tile, Tile, Tile];
  claimedTile: Tile;
  fromSeat: SeatIndex;
};

export type PengMeld = {
  kind: 'peng';
  tiles: [Tile, Tile, Tile];
  fromSeat: SeatIndex;
};

export type GangMeld = {
  kind: 'gang';
  gangKind: 'exposed' | 'added' | 'concealed';
  tiles: [Tile, Tile, Tile, Tile];
  fromSeat: SeatIndex | null;
};

export type Meld = ChiMeld | PengMeld | GangMeld;

export interface Discard {
  tile: Tile;
  seat: SeatIndex;
  turn: number;
  /** 该弃牌是否为牌墙最后一张摸起后直接打出的牌（海底捞月判定）。 */
  fromLastTileDraw: boolean;
}

export type Claim =
  | { kind: 'hu' }
  | { kind: 'gang' }
  | { kind: 'peng' }
  | { kind: 'chi'; tiles: [Tile, Tile] }
  | { kind: 'pass' };

export type Action =
  | { type: 'discard'; tile: Tile }
  | { type: 'selfHu' }
  | { type: 'selfGang'; gangKind: 'concealed' | 'added'; tile: Tile }
  | { type: 'claim'; claim: Claim };

export type Phase = 'discard' | 'claim' | 'ended';

export interface PendingClaims {
  kind: 'discard' | 'robbing_kong';
  tile: Tile;
  fromSeat: SeatIndex;
  discardIndex: number | null;
  meldIndex: number | null;
  eligibleSeats: SeatIndex[];
  responses: [Claim | null, Claim | null, Claim | null, Claim | null];
}

export interface HandWinner {
  seat: SeatIndex;
  winType: 'discard' | 'self_draw' | 'robbing_kong';
  winningTile: Tile;
  fromSeat: SeatIndex | null;
}

export type HandEnd =
  { type: 'win'; winner: HandWinner } | { type: 'draw'; reason: 'wall_exhausted' };

export interface FanItem {
  id: string;
  name: string;
  fan: number;
}

export interface WinSettlement {
  seat: SeatIndex;
  winType: 'self_draw' | 'discard' | 'robbing_kong';
  winningTile: Tile;
  fromSeat: SeatIndex | null;
  fanItems: FanItem[];
  totalFan: number;
  basePoints: number;
  scoreChanges: [number, number, number, number];
}

export interface SettlementResult {
  type: 'win' | 'draw';
  winner: WinSettlement | null;
  scoreChanges: [number, number, number, number];
  nextDealerSeat: SeatIndex;
}

export type DrawSource = 'wall' | 'kong' | 'flower';

export interface GameState {
  config: RuleConfig;
  seed: number;
  rngState: number;
  dealerSeat: SeatIndex;
  roundWind: 'east';
  currentSeat: SeatIndex;
  phase: Phase;
  wall: WallTile[];
  hands: [Tile[], Tile[], Tile[], Tile[]];
  flowers: [FlowerTile[], FlowerTile[], FlowerTile[], FlowerTile[]];
  drawnTiles: [Tile | null, Tile | null, Tile | null, Tile | null];
  drawSources: [DrawSource | null, DrawSource | null, DrawSource | null, DrawSource | null];
  melds: [Meld[], Meld[], Meld[], Meld[]];
  discards: Discard[];
  scores: [number, number, number, number];
  pendingClaims: PendingClaims | null;
  end: HandEnd | null;
  settlement: SettlementResult | null;
  actionSeq: number;
}

export type EventVisibility = 'public' | SeatIndex[];

export type GameEvent =
  | {
      type: 'drawn';
      seat: SeatIndex;
      tile: Tile;
      source: 'wall' | 'kong' | 'flower';
      visibleTo: [SeatIndex];
    }
  | {
      type: 'flowerExposed';
      seat: SeatIndex;
      tile: FlowerTile;
      visibleTo: 'public';
    }
  | { type: 'discarded'; seat: SeatIndex; tile: Tile; visibleTo: 'public' }
  | {
      type: 'claimed';
      seat: SeatIndex;
      claim: 'chi' | 'peng' | 'gang' | 'hu';
      tile: Tile;
      fromSeat: SeatIndex;
      visibleTo: 'public';
    }
  | {
      type: 'gangDeclared';
      seat: SeatIndex;
      gangKind: 'exposed' | 'added' | 'concealed';
      tile: Tile | null;
      visibleTo: 'public';
    }
  | {
      type: 'handEnded';
      end: HandEnd;
      settlement: SettlementResult;
      visibleTo: 'public';
    };

export type MeldView =
  | { kind: 'chi'; tiles: Tile[]; claimedTile: Tile; fromSeat: SeatIndex }
  | { kind: 'peng'; tiles: Tile[]; fromSeat: SeatIndex }
  | {
      kind: 'gang';
      gangKind: 'exposed' | 'added' | 'concealed';
      tiles: Tile[] | null;
      fromSeat: SeatIndex | null;
    };

export interface PlayerView {
  seat: SeatIndex;
  dealerSeat: SeatIndex;
  roundWind: 'east';
  seatWind: Wind;
  hand: Tile[];
  drawnTile: Tile | null;
  flowers: [FlowerTile[], FlowerTile[], FlowerTile[], FlowerTile[]];
  melds: [MeldView[], MeldView[], MeldView[], MeldView[]];
  discards: Discard[];
  wallRemaining: number;
  scores: [number, number, number, number];
  currentSeat: SeatIndex;
  phase: Phase;
  legalActions: Action[];
  end: HandEnd | null;
  settlement: SettlementResult | null;
  revealedHands: [Tile[], Tile[], Tile[], Tile[]] | null;
}

export interface ActionResult {
  state: GameState;
  events: GameEvent[];
}

export type CoreErrorCode = 'NOT_YOUR_TURN' | 'ILLEGAL_ACTION' | 'INVALID_STATE';
