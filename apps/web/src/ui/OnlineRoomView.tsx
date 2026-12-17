import { useCallback, useEffect, useState } from 'react';
import { buildShareLink, updateRoomCodeQuery } from '../online';
import type { OnlineRoomSession } from '../online';
import { LobbyView } from './LobbyView';
import type { RunCommand } from './RoomCommand';
import { RoomHistoryDialog } from './RoomHistoryDialog';
import { RulesDialog } from './RulesDialog';
import { StatusBanner } from './StatusBanner';
import { TableView } from './TableView';
import { useRoomSnapshot } from './useRoomSnapshot';

interface OnlineRoomViewProps {
  session: OnlineRoomSession;
  onExit: (prefillCode?: string) => void;
}

export function OnlineRoomView({ session, onExit }: OnlineRoomViewProps) {
  const snapshot = useRoomSnapshot(session);
  const [error, setError] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const runCommand: RunCommand = useCallback(async (command) => {
    try {
      await command();
      setError(null);
      return true;
    } catch (caught) {
      const message =
        caught instanceof Error && caught.message.trim().length > 0
          ? caught.message
          : '操作失败，请重试';
      setError(message);
      return false;
    }
  }, []);

  useEffect(() => {
    if (
      snapshot.roomCode.length > 0 &&
      snapshot.connectionState !== 'closed' &&
      snapshot.status !== 'closed' &&
      snapshot.connectionState !== 'expired'
    ) {
      updateRoomCodeQuery(snapshot.roomCode);
    }
  }, [snapshot.roomCode, snapshot.connectionState, snapshot.status]);

  const isHost = snapshot.hostSeat === snapshot.humanSeat;
  const shareLink = snapshot.roomCode.length > 0 ? buildShareLink(snapshot.roomCode) : '';

  async function handleLeaveRoom(): Promise<void> {
    try {
      await session.leaveRoom();
    } catch {
      // 离开失败仍断开本地连接并返回入口
    } finally {
      onExit();
    }
  }

  async function handleDissolveRoom(): Promise<void> {
    await session.dissolveRoom();
  }

  if (snapshot.connectionState === 'closed' || snapshot.status === 'closed') {
    const dissolved = snapshot.closedReason === 'host_dissolved';
    const lobbyTimeout = snapshot.closedReason === 'lobby_timeout';
    const closedTitle = dissolved ? '房间已解散' : lobbyTimeout ? '房间已自动解散' : '房间已关闭';
    const closedNote = dissolved
      ? '房主已解散房间，所有玩家已离开。'
      : lobbyTimeout
        ? '房间 10 分钟内未开始对局，已自动解散。'
        : '房间已关闭或已无在线玩家。';
    return (
      <section
        className="online-disconnected"
        data-testid="online-room-closed"
        aria-labelledby="online-room-closed-title"
      >
        <StatusBanner message={error} onDismiss={() => setError(null)} />
        <div className="online-disconnected-card">
          <h2 id="online-room-closed-title">{closedTitle}</h2>
          <p className="panel-note">{closedNote}</p>
          <button
            type="button"
            className="primary-btn"
            data-testid="online-back-entry"
            onClick={() => onExit(snapshot.roomCode.length > 0 ? snapshot.roomCode : undefined)}
          >
            返回联机入口
          </button>
        </div>
      </section>
    );
  }

  if (snapshot.connectionState === 'expired') {
    return (
      <section
        className="online-disconnected"
        data-testid="online-reconnect-expired"
        aria-labelledby="online-reconnect-expired-title"
      >
        <StatusBanner message={error} onDismiss={() => setError(null)} />
        <div className="online-disconnected-card">
          <h2 id="online-reconnect-expired-title">重连已过期，请重新加入房间</h2>
          <p className="panel-note">
            {snapshot.roomCode.length > 0
              ? `房间 ${snapshot.roomCode} 的重连窗口已结束，请返回联机入口重新加入。`
              : '请返回联机入口重新加入房间。'}
          </p>
          <button
            type="button"
            className="primary-btn"
            data-testid="online-back-entry"
            onClick={() => onExit(snapshot.roomCode.length > 0 ? snapshot.roomCode : undefined)}
          >
            返回联机入口
          </button>
        </div>
      </section>
    );
  }

  if (snapshot.connectionState === 'reconnecting') {
    return (
      <section
        className="online-disconnected"
        data-testid="online-reconnect-overlay"
        aria-labelledby="online-reconnect-overlay-title"
        aria-live="polite"
      >
        <div className="online-disconnected-card">
          <h2 id="online-reconnect-overlay-title">连接中断，正在重连…</h2>
          <p className="panel-note">
            {snapshot.roomCode.length > 0
              ? `正在恢复房间 ${snapshot.roomCode} 的原座位与手牌，请稍候。`
              : '正在恢复原座位与手牌，请稍候。'}
          </p>
        </div>
      </section>
    );
  }

  if (snapshot.connectionState === 'disconnected') {
    return (
      <section
        className="online-disconnected"
        data-testid="online-disconnected"
        aria-labelledby="online-disconnected-title"
      >
        <StatusBanner message={error} onDismiss={() => setError(null)} />
        <div className="online-disconnected-card">
          <h2 id="online-disconnected-title">与房间的连接已断开</h2>
          <p className="panel-note">请返回联机入口后重新加入房间。</p>
          <button
            type="button"
            className="primary-btn"
            data-testid="online-back-entry"
            onClick={() => onExit(snapshot.roomCode.length > 0 ? snapshot.roomCode : undefined)}
          >
            返回联机入口
          </button>
        </div>
      </section>
    );
  }

  if (snapshot.roomCode.length === 0) {
    return (
      <section className="online-disconnected" data-testid="online-connecting">
        <p className="boot-screen" role="status">
          正在连接房间…
        </p>
      </section>
    );
  }

  if (snapshot.status === 'lobby') {
    return (
      <>
        <StatusBanner message={error} onDismiss={() => setError(null)} />
        <LobbyView
          snapshot={snapshot}
          runCommand={runCommand}
          onSetNickname={(name) => session.setNickname(name)}
          onSelectSeat={(seat) => session.selectSeat(seat)}
          onFillBot={(seat, difficulty) => session.fillBot(seat, difficulty)}
          onClearBot={(seat) => session.clearBot(seat)}
          onSetBotDifficulty={(seat, difficulty) => session.setBotDifficulty(seat, difficulty)}
          onSetRuleConfig={(ruleConfig) => session.setRuleConfig(ruleConfig)}
          onStartGame={() => session.startGame()}
          onOpenRules={() => setRulesOpen(true)}
          onOpenRoomHistory={() => setHistoryOpen(true)}
          online={{
            roomCode: snapshot.roomCode,
            shareLink,
            isHost,
            connectionState: snapshot.connectionState,
            onLeave: handleLeaveRoom,
            onTransferHost: (seat) => session.transferHost(seat),
            onDissolveRoom: handleDissolveRoom,
          }}
        />
        {rulesOpen ? <RulesDialog onClose={() => setRulesOpen(false)} /> : null}
        {historyOpen ? (
          <RoomHistoryDialog
            handHistory={snapshot.handHistory ?? []}
            onClose={() => setHistoryOpen(false)}
          />
        ) : null}
      </>
    );
  }

  return (
    <>
      <StatusBanner message={error} onDismiss={() => setError(null)} />
      <TableView
        snapshot={snapshot}
        runCommand={runCommand}
        onSubmitAction={(action) => session.submitHumanAction(action)}
        onReturnToLobby={() => session.returnToLobby()}
        onOpenRules={() => setRulesOpen(true)}
        onOpenRoomHistory={() => setHistoryOpen(true)}
        online={{
          roomCode: snapshot.roomCode,
          isHost,
          connectionState: snapshot.connectionState,
          onLeave: handleLeaveRoom,
          onDissolveRoom: handleDissolveRoom,
        }}
      />
      {rulesOpen ? <RulesDialog onClose={() => setRulesOpen(false)} /> : null}
      {historyOpen ? (
        <RoomHistoryDialog
          handHistory={snapshot.handHistory ?? []}
          onClose={() => setHistoryOpen(false)}
        />
      ) : null}
    </>
  );
}
