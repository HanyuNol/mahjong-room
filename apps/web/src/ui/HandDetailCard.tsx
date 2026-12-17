import type { SeatIndex } from '@mahjong/core';
import type { HandSeatSummary, OnlineHandRecord } from '@mahjong/protocol';
import {
  formatPlayedAt,
  formatRuleConfigLabel,
  formatSettlement,
  formatSignedScore,
} from './viewModel';
import type { UiPublicSeat, UiPublicSeats } from './types';

interface HandDetailCardProps {
  record: OnlineHandRecord;
  roomCode?: string;
  perspectiveSeat?: SeatIndex;
  testId?: string;
}

function toUiSeat(seat: HandSeatSummary): UiPublicSeat {
  if (seat.kind === 'human') return { kind: 'human', name: seat.name };
  if (seat.kind === 'bot') {
    return { kind: 'bot', name: seat.name, difficulty: seat.difficulty };
  }
  return { kind: 'empty' };
}

function toUiSeats(seats: OnlineHandRecord['seats']): UiPublicSeats {
  return [toUiSeat(seats[0]), toUiSeat(seats[1]), toUiSeat(seats[2]), toUiSeat(seats[3])];
}

export function HandDetailCard({
  record,
  roomCode,
  perspectiveSeat,
  testId = 'hand-detail-card',
}: HandDetailCardProps) {
  const summary = formatSettlement(
    record.settlement as Parameters<typeof formatSettlement>[0],
    toUiSeats(record.seats),
    record.scores,
  );
  return (
    <article className="hand-detail-card" data-testid={testId}>
      <header className="hand-detail-head">
        <div className="hand-detail-meta">
          <strong>第 {record.round} 局</strong>
          {roomCode !== undefined && roomCode.length > 0 ? (
            <span className="hand-detail-room">房间 {roomCode}</span>
          ) : null}
          <span className="hand-detail-time">{formatPlayedAt(record.playedAt)}</span>
        </div>
        <span className="hand-rule-label" data-testid="hand-detail-rule">
          {formatRuleConfigLabel(record.ruleConfig)}
        </span>
      </header>

      {summary.isDraw ? (
        <p className="hand-result">流局 · 牌墙摸完，无人和牌</p>
      ) : (
        <>
          <p className="hand-result">
            和牌者：{summary.winnerName}（{summary.methodLabel}）
            {summary.winningTileName !== null ? ` · 和牌张 ${summary.winningTileName}` : ''}
            {summary.fromName !== null ? ` · 放炮：${summary.fromName}` : ''}
          </p>
          <ul className="fan-list hand-fan-list" data-testid="hand-detail-fans">
            {summary.fanItems.map((item) => (
              <li
                key={item.id}
                className={item.isFlower ? 'fan-item fan-item--flower' : 'fan-item'}
              >
                <span>{item.name}</span>
                <span>{item.fan} 番</span>
              </li>
            ))}
          </ul>
          <p className="fan-total">
            总番 <strong>{summary.totalFan}</strong> 番 · 底分 <strong>{summary.basePoints}</strong>
          </p>
        </>
      )}

      <ul className="hand-score-list" data-testid="hand-detail-scores">
        {summary.scoreRows.map((row) => (
          <li
            key={row.seat}
            className={
              perspectiveSeat === row.seat
                ? 'hand-score-row hand-score-row--self'
                : 'hand-score-row'
            }
          >
            <span className="hand-score-name">
              座位 {row.seat + 1} · {row.name}
              {perspectiveSeat === row.seat ? '（我）' : ''}
            </span>
            <span
              className={
                row.change > 0
                  ? 'score-change score-change--gain'
                  : row.change < 0
                    ? 'score-change score-change--loss'
                    : 'score-change'
              }
            >
              {formatSignedScore(row.change)}
            </span>
            <span className="score-cumulative">累计 {row.cumulativeText}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}
