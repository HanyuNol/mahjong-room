import { useEffect, useRef, useState } from 'react';
import type { Action, PlayerView, Tile } from '@mahjong/core';
import { ActionBar } from './ActionBar';
import { DissolveConfirm } from './DissolveConfirm';
import type { RunCommand } from './RoomCommand';
import { SeatPanel } from './SeatPanel';
import { SettlementPanel } from './SettlementPanel';
import { TileFace } from './TileFace';
import type { OnlineConnectionState, RoomViewSnapshot } from './types';
import { useSoundPreference } from './useSoundPreference';
import {
  SEAT_INDICES,
  formatRuleConfigLabel,
  formatRuleConfigShort,
  getDiscardableTiles,
  getHandSlots,
  getLegalActionButtons,
  getRoundWindLabel,
  getSeatPositions,
  getTableStatus,
  tileName,
  type HandTileSlot,
} from './viewModel';

export interface OnlineTableInfo {
  roomCode: string;
  isHost: boolean;
  connectionState: OnlineConnectionState;
  onLeave: () => void | Promise<void>;
  onDissolveRoom?: () => void | Promise<void>;
}

interface TableViewProps {
  snapshot: RoomViewSnapshot;
  runCommand: RunCommand;
  onSubmitAction: (action: Action) => void | Promise<void>;
  onReturnToLobby: () => void | Promise<void>;
  onOpenRules?: () => void;
  onOpenRoomHistory?: () => void;
  online?: OnlineTableInfo | null;
}

function countMelds(view: PlayerView): number {
  return view.melds.reduce((total, melds) => total + melds.length, 0);
}

interface SelectedTile {
  key: string;
  tile: Tile;
}

export function TableView({
  snapshot,
  runCommand,
  onSubmitAction,
  onReturnToLobby,
  onOpenRules,
  onOpenRoomHistory,
  online = null,
}: TableViewProps) {
  const view = snapshot.playerView;
  const [selected, setSelected] = useState<SelectedTile | null>(null);
  const [locked, setLocked] = useState(false);
  const [dissolveOpen, setDissolveOpen] = useState(false);
  const [dissolveBusy, setDissolveBusy] = useState(false);
  const lockedRef = useRef(false);
  const previousSnapshotRef = useRef<RoomViewSnapshot | null>(null);
  const { soundEnabled, toggleSound, playSound } = useSoundPreference();

  useEffect(() => {
    lockedRef.current = false;
    setLocked(false);
    setSelected(null);
  }, [snapshot]);

  useEffect(() => {
    const previous = previousSnapshotRef.current;
    previousSnapshotRef.current = snapshot;
    if (!soundEnabled || previous === null) return;
    if (snapshot.status === 'settled' && previous.status !== 'settled') {
      playSound(snapshot.playerView?.settlement?.type === 'win' ? 'win' : 'settle');
      return;
    }
    if (
      snapshot.status === 'playing' &&
      previous.status === 'playing' &&
      snapshot.playerView !== null &&
      previous.playerView !== null
    ) {
      if (snapshot.playerView.discards.length > previous.playerView.discards.length) {
        playSound('discard');
        return;
      }
      if (countMelds(snapshot.playerView) > countMelds(previous.playerView)) {
        playSound('claim');
        return;
      }
      if (snapshot.awaitingHuman && !previous.awaitingHuman) {
        playSound('claim');
      }
    }
  }, [snapshot, soundEnabled, playSound]);

  if (view === null) {
    return (
      <section className="table-view" data-testid="table-view">
        <p className="boot-screen" role="status">
          正在准备牌桌…
        </p>
      </section>
    );
  }

  const status = getTableStatus(snapshot);
  const positions = getSeatPositions(snapshot.humanSeat);
  const actionButtons = getLegalActionButtons(view);
  const discardable = new Set<Tile>(getDiscardableTiles(view));
  const handSlots = getHandSlots(view);
  const canDiscard =
    snapshot.status === 'playing' && snapshot.awaitingHuman && view.phase === 'discard';
  const activeSelected = canDiscard && selected !== null ? selected : null;
  const selectedTile =
    activeSelected !== null && discardable.has(activeSelected.tile) ? activeSelected.tile : null;
  const waitingText = snapshot.status === 'playing' && !snapshot.awaitingHuman ? status.text : null;
  const opponentSeats = SEAT_INDICES.filter((seat) => seat !== snapshot.humanSeat);

  function submitAction(action: Action): void {
    if (lockedRef.current) return;
    lockedRef.current = true;
    setLocked(true);
    void runCommand(() => onSubmitAction(action)).then((ok) => {
      if (!ok) {
        lockedRef.current = false;
        setLocked(false);
      }
    });
  }

  function handleTileClick(slot: HandTileSlot): void {
    if (!canDiscard || locked || !discardable.has(slot.tile)) return;
    setSelected((current) =>
      current !== null && current.key === slot.key ? null : { key: slot.key, tile: slot.tile },
    );
  }

  function handleDiscard(): void {
    if (selectedTile === null || lockedRef.current) return;
    submitAction({ type: 'discard', tile: selectedTile });
  }

  function handleLeave(): void {
    if (online === null) return;
    void runCommand(() => online.onLeave());
  }

  function handleDissolveConfirm(): void {
    if (online === null || online.onDissolveRoom === undefined || dissolveBusy) return;
    setDissolveBusy(true);
    void runCommand(() => online.onDissolveRoom!()).then((ok) => {
      setDissolveBusy(false);
      if (ok) setDissolveOpen(false);
    });
  }

  const canDissolve = online !== null && online.isHost && online.onDissolveRoom !== undefined;

  return (
    <section
      className="table-view"
      data-testid="table-view"
      data-status={snapshot.status}
      aria-label="牌桌"
    >
      <div className="rotate-hint" data-testid="rotate-hint" role="status">
        <div className="rotate-hint-card">
          <span className="rotate-icon" aria-hidden="true">
            ↻
          </span>
          <h2>请横屏游玩</h2>
          <p>将设备横过来后继续牌局。</p>
        </div>
      </div>

      <div className="table-main">
        <header className="table-topbar" data-testid="table-topbar">
          <span className="topbar-title">大众麻将</span>
          <span className="topbar-chip" data-testid="round-label">
            第 {snapshot.round} 局
          </span>
          <span className="topbar-chip">
            牌墙剩余 <strong data-testid="wall-remaining">{view.wallRemaining}</strong>
          </span>
          <span
            className="topbar-chip topbar-rule-chip"
            data-testid="table-rule-label"
            title={formatRuleConfigLabel(snapshot.ruleConfig)}
          >
            {formatRuleConfigShort(snapshot.ruleConfig)}
          </span>
          {online !== null ? (
            <>
              <span className="topbar-chip" data-testid="table-room-code">
                房间 {online.roomCode}
              </span>
              <button
                type="button"
                className="topbar-leave"
                data-testid="table-leave-room"
                onClick={handleLeave}
              >
                离开房间
              </button>
              {canDissolve && snapshot.status !== 'settled' ? (
                <button
                  type="button"
                  className="topbar-leave topbar-dissolve"
                  data-testid="dissolve-room"
                  disabled={dissolveBusy}
                  onClick={() => setDissolveOpen(true)}
                >
                  解散房间
                </button>
              ) : null}
            </>
          ) : null}
          {onOpenRoomHistory !== undefined ? (
            <button
              type="button"
              className="topbar-action"
              data-testid="room-history-button"
              onClick={() => {
                playSound('click');
                onOpenRoomHistory();
              }}
            >
              本房对局
            </button>
          ) : null}
          {onOpenRules !== undefined ? (
            <button
              type="button"
              className="topbar-action"
              data-testid="rules-button"
              onClick={() => {
                playSound('click');
                onOpenRules();
              }}
            >
              规则
            </button>
          ) : null}
          <button
            type="button"
            className="topbar-action"
            data-testid="sound-toggle"
            aria-pressed={soundEnabled}
            aria-label={soundEnabled ? '关闭音效' : '开启音效'}
            onClick={toggleSound}
          >
            {soundEnabled ? '音效开' : '音效关'}
          </button>
          <span
            className={`phase-status phase-status--${status.tone}`}
            data-testid="phase-status"
            role="status"
            aria-live="polite"
          >
            {status.text}
          </span>
        </header>

        <div className="table-board">
          {opponentSeats.map((seat) => (
            <SeatPanel
              key={seat}
              view={view}
              seats={snapshot.seats}
              seat={seat}
              position={positions[seat]}
            />
          ))}

          <div className="table-center" data-testid="table-center" aria-label="牌墙与局况">
            <div className="wind-dial">
              <span className="dial-label">牌墙</span>
              <span className="dial-wall" data-testid="dial-wall-remaining">
                {view.wallRemaining}
                <small>张</small>
              </span>
              <span className="dial-round">第 {snapshot.round} 局</span>
              <span className="dial-meta">
                {getRoundWindLabel(view.roundWind)} · 庄家 座位 {view.dealerSeat + 1}
              </span>
              <span className="dial-meta dial-meta--status">{status.text}</span>
            </div>
          </div>

          <SeatPanel
            view={view}
            seats={snapshot.seats}
            seat={snapshot.humanSeat}
            position="bottom"
          />
        </div>

        <div className="hand-zone" data-testid="hand-zone">
          <div className="hand-row" data-testid="hand-row" role="group" aria-label="我的手牌">
            {handSlots.map((slot) => {
              const selectable = canDiscard && discardable.has(slot.tile);
              const isSelected = activeSelected !== null && activeSelected.key === slot.key;
              const classes = [
                'hand-tile',
                slot.source === 'drawn' ? 'hand-tile--drawn' : '',
                isSelected ? 'hand-tile--selected' : '',
                selectable ? '' : 'hand-tile--disabled',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={slot.key}
                  type="button"
                  className={classes}
                  data-testid={`hand-tile-${slot.tile}`}
                  data-tile={slot.tile}
                  data-source={slot.source}
                  data-selectable={selectable ? 'true' : 'false'}
                  data-drawn={slot.source === 'drawn' ? 'true' : undefined}
                  aria-label={tileName(slot.tile)}
                  aria-pressed={isSelected}
                  disabled={!selectable || locked}
                  onClick={() => handleTileClick(slot)}
                >
                  <TileFace tile={slot.tile} decorative />
                </button>
              );
            })}
          </div>
          <ActionBar
            buttons={actionButtons}
            showDiscard={canDiscard}
            discardDisabled={selectedTile === null || locked}
            onDiscard={handleDiscard}
            onAction={submitAction}
            disabled={locked}
            waitingText={waitingText}
          />
        </div>
      </div>

      {snapshot.status === 'settled' ? (
        <SettlementPanel
          snapshot={snapshot}
          runCommand={runCommand}
          onReturnToLobby={onReturnToLobby}
          canReturnToLobby={online === null ? true : online.isHost}
          returnHint={online !== null && !online.isHost ? '等待房主返回大厅' : null}
          showRecordNote={online === null}
          onRequestDissolve={canDissolve ? () => setDissolveOpen(true) : null}
        />
      ) : null}
      <DissolveConfirm
        open={dissolveOpen}
        busy={dissolveBusy || locked}
        onCancel={() => setDissolveOpen(false)}
        onConfirm={handleDissolveConfirm}
      />
    </section>
  );
}
