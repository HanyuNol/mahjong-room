import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeHandAdvice } from '@mahjong/ai';
import type { Action, PlayerView, Tile } from '@mahjong/core';
import { ActionBar } from './ActionBar';
import { DissolveConfirm } from './DissolveConfirm';
import { FanTableDialog } from './FanTableDialog';
import { HandAssistant } from './HandAssistant';
import type { RunCommand } from './RoomCommand';
import { RiverBoard, SeatPanel, type SeatCountdown } from './SeatPanel';
import { SettlementPanel } from './SettlementPanel';
import { TileFace } from './TileFace';
import type { OnlineConnectionState, RoomViewSnapshot, TurnTimerView } from './types';
import { useFocusTrap } from './useFocusTrap';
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

function useTurnCountdown(timer: TurnTimerView | null | undefined): SeatCountdown | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (timer === null || timer === undefined) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [timer]);
  if (timer === null || timer === undefined) return null;
  const currentNow = Math.max(now, Date.now());
  const remainingMs = Math.max(0, timer.deadlineAt - currentNow);
  const ratio = timer.timeoutMs > 0 ? Math.max(0, Math.min(1, remainingMs / timer.timeoutMs)) : 0;
  return { remainingSeconds: Math.ceil(remainingMs / 1000), ratio };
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [fanTableOpen, setFanTableOpen] = useState(false);
  const menuRef = useFocusTrap<HTMLElement>(menuOpen);
  const lockedRef = useRef(false);
  const previousSnapshotRef = useRef<RoomViewSnapshot | null>(null);
  const { soundEnabled, toggleSound, playSound } = useSoundPreference();
  const countdown = useTurnCountdown(snapshot.turnTimer ?? null);
  const advice = useMemo(
    () =>
      view === null || snapshot.status !== 'playing'
        ? null
        : analyzeHandAdvice(view, snapshot.ruleConfig),
    [view, snapshot.ruleConfig, snapshot.status],
  );

  useEffect(() => {
    lockedRef.current = false;
    setLocked(false);
    setSelected(null);
  }, [snapshot]);

  useEffect(() => {
    if (!menuOpen) return;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      const active = document.activeElement;
      if (active instanceof Node && menuRef.current?.contains(active)) {
        setMenuOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen, menuRef]);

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
  const recommendedTile =
    advice !== null && !advice.canWinNow && canDiscard && advice.recommendedDiscard !== null
      ? advice.recommendedDiscard.tile
      : null;
  const waitingText = snapshot.status === 'playing' && !snapshot.awaitingHuman ? status.text : null;
  const opponentSeats = SEAT_INDICES.filter((seat) => seat !== snapshot.humanSeat);
  const turnTimer = snapshot.turnTimer ?? null;
  const countdownFor = (seat: number): SeatCountdown | null =>
    turnTimer !== null && turnTimer.seat === seat ? countdown : null;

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
    setMenuOpen(false);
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
  const hasMenu =
    online !== null ||
    onOpenRules !== undefined ||
    onOpenRoomHistory !== undefined ||
    soundEnabled !== undefined;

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
        {hasMenu ? (
          <div className="table-menu-anchor">
            <button
              type="button"
              className="table-menu-trigger"
              data-testid="table-menu-button"
              aria-label={online !== null ? '打开退出菜单' : '打开牌桌菜单'}
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
              onClick={() => {
                playSound('click');
                setMenuOpen((open) => !open);
              }}
            >
              {online !== null ? '退出' : '菜单'}
            </button>
            {menuOpen ? (
              <div
                className="table-menu-backdrop"
                data-testid="table-menu"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) setMenuOpen(false);
                }}
              >
                <section
                  className="table-menu-panel"
                  role="dialog"
                  aria-modal="true"
                  aria-label="牌桌菜单"
                  ref={menuRef}
                >
                  <header className="table-menu-head">
                    <div>
                      <span className="table-menu-eyebrow">对局菜单</span>
                      <strong className="table-menu-title">
                        {online !== null ? (
                          <span data-testid="table-room-code">房间 {online.roomCode}</span>
                        ) : (
                          '大众麻将'
                        )}
                      </strong>
                    </div>
                    <button
                      type="button"
                      className="table-menu-close"
                      data-testid="table-menu-close"
                      onClick={() => setMenuOpen(false)}
                    >
                      继续游戏
                    </button>
                  </header>
                  <div className="table-menu-list">
                    {onOpenRoomHistory !== undefined ? (
                      <button
                        type="button"
                        className="table-menu-item"
                        data-testid="room-history-button"
                        onClick={() => {
                          playSound('click');
                          onOpenRoomHistory();
                        }}
                      >
                        <span>本房对局</span>
                        <small>{snapshot.handHistory?.length ?? 0} 局</small>
                      </button>
                    ) : null}
                    {onOpenRules !== undefined ? (
                      <button
                        type="button"
                        className="table-menu-item"
                        data-testid="rules-button"
                        onClick={() => {
                          playSound('click');
                          onOpenRules();
                        }}
                      >
                        <span>规则说明</span>
                        <small>国标 · 82 番</small>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="table-menu-item"
                      data-testid="fan-table-button"
                      onClick={() => {
                        playSound('click');
                        setFanTableOpen(true);
                      }}
                    >
                      <span>番型规则</span>
                      <small>82 番表</small>
                    </button>
                    <button
                      type="button"
                      className="table-menu-item"
                      data-testid="sound-toggle"
                      aria-pressed={soundEnabled}
                      aria-label={soundEnabled ? '关闭音效' : '开启音效'}
                      onClick={toggleSound}
                    >
                      <span>音效</span>
                      <small>{soundEnabled ? '音效开' : '音效关'}</small>
                    </button>
                    {canDissolve && snapshot.status !== 'settled' ? (
                      <button
                        type="button"
                        className="table-menu-item table-menu-item--danger"
                        data-testid="dissolve-room"
                        disabled={dissolveBusy}
                        onClick={() => {
                          setMenuOpen(false);
                          setDissolveOpen(true);
                        }}
                      >
                        <span>解散房间</span>
                        <small>房主操作</small>
                      </button>
                    ) : null}
                    {online !== null ? (
                      <button
                        type="button"
                        className="table-menu-item table-menu-item--danger"
                        data-testid="table-leave-room"
                        onClick={handleLeave}
                      >
                        <span>离开房间</span>
                        <small>保留他人房间</small>
                      </button>
                    ) : null}
                  </div>
                </section>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="table-board">
          {opponentSeats.map((seat) => (
            <SeatPanel
              key={seat}
              view={view}
              seats={snapshot.seats}
              seat={seat}
              position={positions[seat]}
              countdown={countdownFor(seat)}
            />
          ))}

          <div className="table-center" data-testid="table-center" aria-label="牌墙与局况">
            <RiverBoard view={view} humanSeat={snapshot.humanSeat}>
              <div className="wind-dial">
                <div className="wind-compass" aria-hidden="true">
                  <span className="compass-wind compass-wind--east">东</span>
                  <span className="compass-wind compass-wind--south">南</span>
                  <span className="compass-wind compass-wind--west">西</span>
                  <span className="compass-wind compass-wind--north">北</span>
                </div>
                <span className="dial-label">牌墙剩余</span>
                <span className="dial-wall" data-testid="dial-wall-remaining">
                  <strong data-testid="wall-remaining">{view.wallRemaining}</strong>
                  <small>张</small>
                </span>
                <span className="dial-round" data-testid="round-label">
                  第 {snapshot.round} 局
                </span>
                <span className="dial-meta">
                  {getRoundWindLabel(view.roundWind)} · 庄家 座位 {view.dealerSeat + 1}
                </span>
                <span
                  className="dial-rule"
                  data-testid="table-rule-label"
                  title={formatRuleConfigLabel(snapshot.ruleConfig)}
                >
                  {formatRuleConfigShort(snapshot.ruleConfig)}
                </span>
                <span
                  className={`phase-status phase-status--${status.tone}`}
                  data-testid="phase-status"
                  role="status"
                  aria-live="polite"
                >
                  {status.text}
                </span>
              </div>
            </RiverBoard>
          </div>

          <SeatPanel
            view={view}
            seats={snapshot.seats}
            seat={snapshot.humanSeat}
            position="bottom"
            countdown={countdownFor(snapshot.humanSeat)}
          />
        </div>

        <div className="hand-zone" data-testid="hand-zone">
          {advice !== null ? (
            <HandAssistant
              advice={advice}
              ruleConfig={snapshot.ruleConfig}
              onOpenFanTable={() => {
                playSound('click');
                setFanTableOpen(true);
              }}
            />
          ) : null}
          <div className="hand-row" data-testid="hand-row" role="group" aria-label="我的手牌">
            {handSlots.map((slot) => {
              const selectable = canDiscard && discardable.has(slot.tile);
              const isSelected = activeSelected !== null && activeSelected.key === slot.key;
              const isRecommended = recommendedTile !== null && slot.tile === recommendedTile;
              const classes = [
                'hand-tile',
                slot.source === 'drawn' ? 'hand-tile--drawn' : '',
                isSelected ? 'hand-tile--selected' : '',
                isRecommended ? 'hand-tile--recommended' : '',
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
                  data-recommended={isRecommended ? 'true' : undefined}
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
            highlightHu={advice?.canWinNow === true}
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
      {fanTableOpen ? (
        <FanTableDialog ruleConfig={snapshot.ruleConfig} onClose={() => setFanTableOpen(false)} />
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
