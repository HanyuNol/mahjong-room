import type { ReactNode } from 'react';
import type { Discard, FlowerTile, MeldView, PlayerView, SeatIndex } from '@mahjong/core';
import type { UiPublicSeats } from './types';
import { TileBack, TileFace } from './TileFace';
import {
  DIFFICULTY_LABELS,
  SEAT_INDICES,
  getMeldLabel,
  getMeldTileSlots,
  getRelativePosition,
  getSeatDisplayName,
  getSeatWindLabel,
  tileName,
  type TablePosition,
} from './viewModel';

export interface SeatCountdown {
  remainingSeconds: number;
  ratio: number;
}

interface FlowerAreaProps {
  seat: SeatIndex;
  flowers: readonly FlowerTile[];
}

export function FlowerArea({ seat, flowers }: FlowerAreaProps) {
  return (
    <div
      className="flower-area"
      data-testid={`flowers-${seat}`}
      data-flower-count={flowers.length}
      aria-label={`座位 ${seat + 1} 花牌 ${flowers.length} 张，每张 1 番`}
    >
      <span className="flower-label">花牌 {flowers.length} · 1番/张</span>
      {flowers.length > 0 ? (
        <span className="flower-tiles">
          {flowers.map((flower) => (
            <span
              key={flower}
              className="flower-tile"
              data-flower-tile={flower}
              title={`${tileName(flower)}（1 番）`}
            >
              <TileFace tile={flower} decorative />
            </span>
          ))}
        </span>
      ) : null}
    </div>
  );
}

interface MeldListProps {
  seat: SeatIndex;
  melds: readonly MeldView[];
  /** 传入 null 时不输出 data-testid，避免结算公开手牌重复占位。 */
  testId?: string | null;
}

export function MeldList({ seat, melds, testId = `melds-${seat}` }: MeldListProps) {
  if (melds.length === 0) {
    return (
      <div
        className="meld-list meld-list--empty"
        data-testid={testId === null ? undefined : testId}
      >
        <span className="meld-empty">无副露</span>
      </div>
    );
  }
  return (
    <div className="meld-list" data-testid={testId === null ? undefined : testId}>
      {melds.map((meld, meldIndex) => {
        const slots = getMeldTileSlots(meld);
        const label = getMeldLabel(meld);
        return (
          <span
            key={`${meld.kind}-${meldIndex}`}
            className="meld"
            data-meld-kind={meld.kind}
            data-concealed-gang={meld.kind === 'gang' && meld.tiles === null ? 'true' : undefined}
            aria-label={`${label}：${meld.tiles === null ? '暗杠牌面隐藏' : meld.tiles.map(tileName).join('、')}`}
          >
            <span className="meld-label" aria-hidden="true">
              {label}
            </span>
            <span className="meld-tiles">
              {slots.map((tile, tileIndex) =>
                tile === null ? (
                  <TileBack key={`back-${tileIndex}`} />
                ) : (
                  <TileFace key={`${tile}-${tileIndex}`} tile={tile} decorative />
                ),
              )}
            </span>
          </span>
        );
      })}
    </div>
  );
}

interface DiscardRiverProps {
  seat: SeatIndex;
  discards: readonly Discard[];
  lastDiscard: Discard | null;
}

export function DiscardRiver({ seat, discards, lastDiscard }: DiscardRiverProps) {
  return (
    <div
      className="river"
      data-testid={`river-${seat}`}
      data-discard-count={discards.length}
      aria-label={`座位 ${seat + 1} 牌河：${
        discards.length === 0 ? '暂无弃牌' : discards.map((item) => tileName(item.tile)).join('、')
      }`}
    >
      {discards.map((discard) => {
        const isLast =
          lastDiscard !== null &&
          lastDiscard.seat === discard.seat &&
          lastDiscard.turn === discard.turn;
        return (
          <span
            key={`${discard.seat}-${discard.turn}-${discard.tile}`}
            className={isLast ? 'river-tile river-tile--last' : 'river-tile'}
            data-last-discard={isLast ? 'true' : undefined}
            data-tile={discard.tile}
            title={tileName(discard.tile)}
          >
            <TileFace tile={discard.tile} decorative />
          </span>
        );
      })}
    </div>
  );
}

interface RiverBoardProps {
  view: PlayerView;
  humanSeat: SeatIndex;
  children: ReactNode;
}

/** 四家牌河围绕桌心风盘布局；按自己座位旋转方位。 */
export function RiverBoard({ view, humanSeat, children }: RiverBoardProps) {
  const lastDiscard = view.discards[view.discards.length - 1] ?? null;
  return (
    <div className="river-board">
      {SEAT_INDICES.map((seat) => {
        const position = getRelativePosition(humanSeat, seat);
        const discards = view.discards.filter((discard) => discard.seat === seat);
        return (
          <div key={seat} className={`river-slot river-slot--${position}`}>
            <DiscardRiver seat={seat} discards={discards} lastDiscard={lastDiscard} />
          </div>
        );
      })}
      <div className="river-dial">{children}</div>
    </div>
  );
}

interface SeatPanelProps {
  view: PlayerView;
  seats: UiPublicSeats;
  seat: SeatIndex;
  position: TablePosition;
  countdown?: SeatCountdown | null;
}

export function SeatPanel({ view, seats, seat, position, countdown = null }: SeatPanelProps) {
  const occupant = seats[seat];
  const name = getSeatDisplayName(seats, seat);
  const isCurrent = view.phase !== 'ended' && view.currentSeat === seat;
  const isDealer = view.dealerSeat === seat;
  const isSelf = view.seat === seat;
  const wind = getSeatWindLabel(view.dealerSeat, seat);
  const difficultyLabel = occupant.kind === 'bot' ? DIFFICULTY_LABELS[occupant.difficulty] : null;
  const initial = Array.from(name.trim())[0] ?? '座';
  const showCountdown = isCurrent && countdown !== null;
  const urgent = showCountdown && countdown.remainingSeconds <= 5;

  return (
    <section
      className={`seat-panel seat-panel--${position}${isCurrent ? ' seat-panel--current' : ''}${isSelf ? ' seat-panel--self' : ''}`}
      data-testid={`seat-panel-${seat}`}
      data-position={position}
      data-seat={seat}
      data-current={isCurrent ? 'true' : undefined}
      aria-label={`座位 ${seat + 1} ${name}${difficultyLabel ? ` ${difficultyLabel}人机` : ''} ${wind}${isDealer ? ' 庄家' : ''}，${view.scores[seat]} 分`}
    >
      <div className="seat-profile">
        <span className="seat-avatar" aria-hidden="true">
          {occupant.kind === 'bot' ? '机' : initial}
        </span>
        <div className="seat-info">
          <div className="seat-head">
            <span className="seat-name">{name}</span>
            {isSelf ? <span className="seat-tag">我</span> : null}
            {difficultyLabel !== null ? <span className="seat-tag">{difficultyLabel}</span> : null}
            {occupant.kind === 'human' && occupant.connected === false ? (
              <span className="seat-tag seat-tag--offline">离线</span>
            ) : null}
            <span className="wind-badge">{wind}</span>
            {isDealer ? <span className="dealer-badge">庄</span> : null}
            <span className="seat-number">座位 {seat + 1}</span>
          </div>
          <div className="seat-sub">
            <span className="seat-score" data-testid={`seat-score-${seat}`}>
              {view.scores[seat]} 分
            </span>
            {isCurrent && !showCountdown ? <span className="turn-marker">行动中</span> : null}
          </div>
        </div>
        {showCountdown ? (
          <span
            className={`seat-timer${urgent ? ' seat-timer--urgent' : ''}`}
            data-testid={isSelf ? 'turn-timer' : `seat-timer-${seat}`}
            role="timer"
            aria-label={`出牌倒计时 ${countdown.remainingSeconds} 秒`}
          >
            <span
              className="seat-timer-ring"
              aria-hidden="true"
              style={{
                background: `conic-gradient(${urgent ? '#ff8a70' : '#ffd27a'} ${Math.round(countdown.ratio * 360)}deg, rgba(255, 255, 255, 0.14) 0deg)`,
              }}
            >
              <span />
            </span>
            <span className="seat-timer-value">{countdown.remainingSeconds}</span>
            <span className="seat-timer-unit">s</span>
          </span>
        ) : null}
      </div>
      <div className="seat-public">
        <FlowerArea seat={seat} flowers={view.flowers[seat]} />
        <MeldList seat={seat} melds={view.melds[seat]} />
      </div>
      {position !== 'bottom' ? (
        <p className="hidden-hand-note" data-testid={`hidden-hand-${seat}`}>
          手牌隐藏
        </p>
      ) : null}
    </section>
  );
}
