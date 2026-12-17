import { sortTiles } from '@mahjong/core';
import type { RunCommand } from './RoomCommand';
import { MeldList } from './SeatPanel';
import { TileFace } from './TileFace';
import type { RoomViewSnapshot } from './types';
import { useFocusTrap } from './useFocusTrap';
import {
  SEAT_INDICES,
  formatRuleConfigLabel,
  formatSettlement,
  getSeatDisplayName,
  tileName,
} from './viewModel';

interface SettlementPanelProps {
  snapshot: RoomViewSnapshot;
  runCommand: RunCommand;
  onReturnToLobby: () => void | Promise<void>;
  canReturnToLobby?: boolean;
  returnHint?: string | null;
  showRecordNote?: boolean;
  hideReturnControl?: boolean;
  onRequestDissolve?: (() => void) | null;
}

export function SettlementPanel({
  snapshot,
  runCommand,
  onReturnToLobby,
  canReturnToLobby = true,
  returnHint = null,
  showRecordNote = true,
  hideReturnControl = false,
  onRequestDissolve = null,
}: SettlementPanelProps) {
  const view = snapshot.playerView;
  const settlement = view?.settlement ?? null;
  const panelRef = useFocusTrap<HTMLElement>(
    view !== null && settlement !== null && !hideReturnControl,
  );
  if (view === null || settlement === null) return null;

  const summary = formatSettlement(settlement, snapshot.seats, view.scores);
  const winner = settlement.winner;
  const revealedHands = view.revealedHands;

  function handleReturn(): void {
    if (!canReturnToLobby) return;
    void runCommand(() => onReturnToLobby());
  }

  return (
    <div className="settlement-overlay" data-testid="settlement-overlay">
      <section
        className="settlement-panel"
        data-testid="settlement-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settlement-title"
        ref={panelRef}
      >
        <header className="settlement-header">
          <div>
            <p className="settlement-kicker">
              第 {snapshot.round} 局结算 ·{' '}
              <span data-testid="settlement-rule-label">
                {formatRuleConfigLabel(snapshot.ruleConfig)}
              </span>
            </p>
            <h2 id="settlement-title" data-testid="settlement-title">
              {summary.title}
            </h2>
          </div>
          {hideReturnControl ? null : (
            <div className="settlement-return-area">
              {returnHint !== null ? (
                <p className="settlement-host-hint" data-testid="settlement-host-hint">
                  {returnHint}
                </p>
              ) : null}
              <button
                type="button"
                className="primary-btn"
                data-testid="return-lobby"
                disabled={!canReturnToLobby}
                onClick={handleReturn}
              >
                回大厅
              </button>
              {onRequestDissolve !== null ? (
                <button
                  type="button"
                  className="secondary-btn compact-btn"
                  data-testid="dissolve-room"
                  onClick={onRequestDissolve}
                >
                  解散房间
                </button>
              ) : null}
            </div>
          )}
        </header>

        <div className="settlement-body">
          <section className="settlement-result" data-testid="settlement-result">
            {summary.isDraw ? (
              <>
                <p className="settlement-result-line">流局 · 牌墙摸完，无人和牌</p>
                <p className="panel-note">本局不产生番种，四家分数不变。</p>
              </>
            ) : (
              <>
                <p className="settlement-result-line" data-testid="settlement-winner">
                  和牌者：座位 {summary.winnerSeat !== null ? summary.winnerSeat + 1 : '-'} ·{' '}
                  {summary.winnerName}（{summary.methodLabel}）
                </p>
                <p className="settlement-result-detail">
                  和牌张：
                  {summary.winningTile !== null ? (
                    <span className="inline-tile">
                      <TileFace tile={summary.winningTile} decorative />
                      <span>{summary.winningTileName}</span>
                    </span>
                  ) : null}
                  {summary.fromSeat !== null ? (
                    <span>
                      {' '}
                      · 放炮：座位 {summary.fromSeat + 1} · {summary.fromName}
                    </span>
                  ) : null}
                </p>
                <div className="fan-block" data-testid="settlement-fans">
                  <ul className="fan-list">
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
                    总番 <strong>{summary.totalFan}</strong> 番 · 底分{' '}
                    <strong>{summary.basePoints}</strong>
                  </p>
                </div>
              </>
            )}
          </section>

          <section className="settlement-scores" data-testid="settlement-scores">
            <h3>分数变化</h3>
            <ul className="score-list">
              {summary.scoreRows.map((row) => (
                <li
                  key={row.seat}
                  className={row.isWinner ? 'score-row score-row--winner' : 'score-row'}
                  data-testid={`settlement-score-${row.seat}`}
                >
                  <span className="score-name">
                    {row.seatLabel} · {row.name}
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
                    {row.changeText}
                  </span>
                  <span className="score-cumulative">累计 {row.cumulativeText}</span>
                </li>
              ))}
            </ul>
          </section>

          <p className="next-dealer" data-testid="settlement-next-dealer">
            下一局庄家：<strong>{summary.nextDealerLabel}</strong>
          </p>

          <section className="revealed-section" data-testid="settlement-revealed">
            <h3>公开手牌</h3>
            <div className="revealed-grid">
              {SEAT_INDICES.map((seat) => {
                const hand = revealedHands === null ? [] : sortTiles(revealedHands[seat]);
                return (
                  <div key={seat} className="revealed-hand" data-testid={`revealed-hand-${seat}`}>
                    <div className="revealed-hand-head">
                      <span>
                        座位 {seat + 1} · {getSeatDisplayName(snapshot.seats, seat)}
                      </span>
                      {winner !== null && winner.seat === seat ? (
                        <span className="dealer-badge">和牌</span>
                      ) : null}
                    </div>
                    <div className="revealed-tiles">
                      {hand.map((tile, index) => (
                        <span key={`${tile}-${index}`} className="mini-tile" title={tileName(tile)}>
                          <TileFace tile={tile} decorative />
                        </span>
                      ))}
                      <MeldList seat={seat} melds={view.melds[seat]} testId={null} />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {showRecordNote ? (
            <p className="record-note" data-testid="settlement-record-note">
              本局已记入本地对局记录
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
