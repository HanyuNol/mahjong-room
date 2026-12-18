import { useEffect, useMemo, useState } from 'react';
import { getPlayerView } from '@mahjong/core';
import { buildReplayStates, type LocalReplayRecord } from '../local';
import { downloadReplay } from './replayDownload';
import { RiverBoard, SeatPanel } from './SeatPanel';
import { SettlementPanel } from './SettlementPanel';
import { TileFace } from './TileFace';
import type { RoomViewSnapshot, UiPublicSeats } from './types';
import { useFocusTrap } from './useFocusTrap';
import {
  SEAT_INDICES,
  formatRuleConfigLabel,
  formatRuleConfigShort,
  getHandSlots,
  getSeatPositions,
  tileName,
} from './viewModel';

interface ReplayPlayerProps {
  record: LocalReplayRecord;
  onClose: () => void;
}

const REPLAY_STEP_INTERVAL_MS = 700;
const noopRunCommand = async (): Promise<boolean> => true;

function replaySeats(record: LocalReplayRecord): UiPublicSeats {
  const seats = record.seats.map((seat) => {
    if (seat.kind === 'human') return { kind: 'human' as const, name: seat.name, connected: true };
    if (seat.kind === 'bot') {
      return {
        kind: 'bot' as const,
        name: seat.name,
        difficulty: seat.difficulty,
      };
    }
    return { kind: 'empty' as const };
  });
  return [seats[0]!, seats[1]!, seats[2]!, seats[3]!];
}

export function ReplayPlayer({ record, onClose }: ReplayPlayerProps) {
  const totalSteps = record.actions.length;
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const playerRef = useFocusTrap<HTMLElement>();

  const built = useMemo(() => {
    try {
      return { states: buildReplayStates(record), error: null as string | null };
    } catch {
      return { states: null, error: '回放记录损坏，无法播放' };
    }
  }, [record]);

  useEffect(() => {
    if (!playing) return;
    if (built.states === null || step >= totalSteps) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => {
      setStep((current) => Math.min(totalSteps, current + 1));
    }, REPLAY_STEP_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [playing, step, totalSteps, built.states]);

  if (built.states === null) {
    return (
      <section
        className="online-disconnected"
        data-testid="replay-player"
        role="dialog"
        aria-modal="true"
        aria-labelledby="replay-error-title"
        ref={playerRef}
      >
        <div className="online-disconnected-card">
          <h2 id="replay-error-title">回放记录损坏，无法播放</h2>
          <p className="panel-note" role="alert" data-testid="replay-error">
            {built.error}
          </p>
          <button
            type="button"
            className="primary-btn"
            data-testid="replay-close"
            onClick={onClose}
          >
            返回回放列表
          </button>
        </div>
      </section>
    );
  }

  const states = built.states;
  const gameState = states[step] ?? states[0]!;
  const view = getPlayerView(gameState, record.humanSeat);
  const seats = replaySeats(record);
  const settled = gameState.phase === 'ended' && gameState.settlement !== null;
  const snapshot: RoomViewSnapshot = {
    status: settled ? 'settled' : 'playing',
    hostSeat: record.humanSeat,
    humanSeat: record.humanSeat,
    seats,
    round: record.round,
    nextDealerSeat: gameState.settlement?.nextDealerSeat ?? record.dealerSeat,
    ruleConfig: { ...record.ruleConfig },
    playerView: view,
    awaitingHuman: false,
  };
  const positions = getSeatPositions(record.humanSeat);
  const handSlots = getHandSlots(view);
  const opponentSeats = SEAT_INDICES.filter((seat) => seat !== record.humanSeat);
  const phaseLabel = settled ? '本局结束' : gameState.phase === 'claim' ? '响应阶段' : '出牌阶段';

  function stepTo(next: number): void {
    setPlaying(false);
    setStep(Math.max(0, Math.min(totalSteps, next)));
  }

  function togglePlay(): void {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (step >= totalSteps) {
      setStep(0);
      setPlaying(true);
      return;
    }
    setPlaying(true);
  }

  return (
    <section
      className="replay-player"
      data-testid="replay-player"
      role="dialog"
      aria-modal="true"
      aria-label="对局回放"
      ref={playerRef}
    >
      <div className="replay-table-wrap">
        <div className="table-view" data-testid="replay-table">
          <div className="rotate-hint" data-testid="replay-rotate-hint" role="status">
            <div className="rotate-hint-card">
              <span className="rotate-icon" aria-hidden="true">
                ↻
              </span>
              <h2>请横屏观看回放</h2>
              <p>将设备横过来后继续查看回放。</p>
            </div>
          </div>
          <div className="table-main">
            <header className="table-topbar" data-testid="replay-topbar">
              <span className="topbar-title">回放 · 第 {record.round} 局</span>
              <span className="topbar-chip">视角 座位 {record.humanSeat + 1}</span>
              <span className="topbar-chip">
                牌墙 <strong data-testid="replay-wall">{view.wallRemaining}</strong>
              </span>
              <span
                className="topbar-chip topbar-rule-chip"
                data-testid="replay-rule-label"
                title={formatRuleConfigLabel(record.ruleConfig)}
              >
                {formatRuleConfigShort(record.ruleConfig)}
              </span>
              <span className="phase-status">{phaseLabel}</span>
            </header>

            <div className="table-board">
              {opponentSeats.map((seat) => (
                <SeatPanel
                  key={seat}
                  view={view}
                  seats={seats}
                  seat={seat}
                  position={positions[seat]}
                />
              ))}
              <div className="table-center" data-testid="replay-center">
                <RiverBoard view={view} humanSeat={record.humanSeat}>
                  <div className="wind-dial">
                    <span className="dial-label">牌墙</span>
                    <span className="dial-wall">
                      {view.wallRemaining}
                      <small>张</small>
                    </span>
                    <span className="dial-round">第 {record.round} 局</span>
                    <span className="dial-meta">
                      庄家 座位 {view.dealerSeat + 1} · 第 {step} / {totalSteps} 步
                    </span>
                    <span className="dial-meta dial-meta--status">{phaseLabel}</span>
                  </div>
                </RiverBoard>
              </div>
              <SeatPanel view={view} seats={seats} seat={record.humanSeat} position="bottom" />
            </div>

            <div className="hand-zone">
              <div
                className="hand-row"
                data-testid="replay-hand-row"
                role="group"
                aria-label="回放手牌"
              >
                {handSlots.map((slot) => (
                  <span
                    key={slot.key}
                    className={`hand-tile replay-hand-tile${slot.source === 'drawn' ? ' hand-tile--drawn' : ''}`}
                    data-testid={`replay-hand-tile-${slot.tile}`}
                    data-tile={slot.tile}
                    data-source={slot.source}
                    role="img"
                    aria-label={tileName(slot.tile)}
                  >
                    <TileFace tile={slot.tile} decorative />
                  </span>
                ))}
              </div>
            </div>
          </div>

          {settled ? (
            <SettlementPanel
              snapshot={snapshot}
              runCommand={noopRunCommand}
              onReturnToLobby={() => {}}
              canReturnToLobby={false}
              hideReturnControl
              showRecordNote={false}
            />
          ) : null}
        </div>
      </div>

      <footer className="replay-controls" data-testid="replay-controls" aria-label="回放控制">
        <button
          type="button"
          className="secondary-btn compact-btn"
          data-testid="replay-prev"
          disabled={step <= 0}
          onClick={() => stepTo(step - 1)}
        >
          上一步
        </button>
        <button
          type="button"
          className="primary-btn compact-btn"
          data-testid={playing ? 'replay-pause' : 'replay-play'}
          onClick={togglePlay}
        >
          {playing ? '暂停' : '播放'}
        </button>
        <button
          type="button"
          className="secondary-btn compact-btn"
          data-testid="replay-next"
          disabled={step >= totalSteps}
          onClick={() => stepTo(step + 1)}
        >
          下一步
        </button>
        <input
          type="range"
          className="replay-slider"
          data-testid="replay-slider"
          aria-label="回放进度"
          min={0}
          max={totalSteps}
          step={1}
          value={step}
          onChange={(event) => stepTo(Number(event.target.value))}
        />
        <span className="replay-step-label" data-testid="replay-step-label">
          第 {step} / {totalSteps} 步
        </span>
        <button
          type="button"
          className="secondary-btn compact-btn"
          data-testid="replay-export"
          onClick={() => downloadReplay(record)}
        >
          导出 JSON
        </button>
        <button
          type="button"
          className="secondary-btn compact-btn"
          data-testid="replay-close"
          onClick={onClose}
        >
          返回列表
        </button>
      </footer>
    </section>
  );
}
