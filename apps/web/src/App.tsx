import { useCallback, useEffect, useState } from 'react';
import { AccountProvider } from './account/AccountContext';
import { createLocalRoom, loadLocalRoom, type LocalRoomSession } from './local';
import { OnlineFlow } from './online/OnlineFlow';
import { readInitialRoomCode, updateRoomCodeQuery } from './online/url';
import { LobbyView } from './ui/LobbyView';
import { RecordsDialog } from './ui/RecordsDialog';
import { ReplaysDialog } from './ui/ReplaysDialog';
import { RulesDialog } from './ui/RulesDialog';
import type { RunCommand } from './ui/RoomCommand';
import { StatusBanner } from './ui/StatusBanner';
import { TableView } from './ui/TableView';
import { useRoomSnapshot } from './ui/useRoomSnapshot';

interface LocalGameProps {
  session: LocalRoomSession;
  onOpenOnline: () => void;
}

function LocalGame({ session, onOpenOnline }: LocalGameProps) {
  const snapshot = useRoomSnapshot(session);
  const [error, setError] = useState<string | null>(null);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [replaysOpen, setReplaysOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);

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

  const dismissError = useCallback(() => setError(null), []);
  const openRecords = useCallback(() => setRecordsOpen(true), []);
  const closeRecords = useCallback(() => setRecordsOpen(false), []);
  const openReplays = useCallback(() => setReplaysOpen(true), []);
  const closeReplays = useCallback(() => setReplaysOpen(false), []);
  const openRules = useCallback(() => setRulesOpen(true), []);
  const closeRules = useCallback(() => setRulesOpen(false), []);

  return (
    <>
      <StatusBanner message={error} onDismiss={dismissError} />
      {snapshot.status === 'lobby' ? (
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
          onOpenRecords={openRecords}
          onOpenReplays={openReplays}
          onOpenOnline={onOpenOnline}
          onOpenRules={openRules}
        />
      ) : (
        <TableView
          snapshot={snapshot}
          runCommand={runCommand}
          onSubmitAction={(action) => session.submitHumanAction(action)}
          onReturnToLobby={() => session.returnToLobby()}
          onOpenRules={openRules}
        />
      )}
      {recordsOpen ? <RecordsDialog onClose={closeRecords} /> : null}
      {replaysOpen ? <ReplaysDialog onClose={closeReplays} /> : null}
      {rulesOpen ? <RulesDialog onClose={closeRules} /> : null}
    </>
  );
}

export function App() {
  const [session, setSession] = useState<LocalRoomSession | null>(null);
  const [mode, setMode] = useState<'local' | 'online'>(() =>
    readInitialRoomCode() !== null ? 'online' : 'local',
  );
  const [initialRoomCode] = useState<string | null>(() => readInitialRoomCode());

  useEffect(() => {
    if (mode !== 'local') {
      setSession(null);
      return;
    }
    let cancelled = false;
    let loaded: LocalRoomSession | null = null;
    setSession(null);
    void loadLocalRoom()
      .then((next) => {
        if (cancelled) {
          next.dispose();
          return;
        }
        loaded = next;
        setSession(next);
      })
      .catch(() => {
        if (cancelled) return;
        const fallback = createLocalRoom({ saveStore: null });
        loaded = fallback;
        setSession(fallback);
      });
    return () => {
      cancelled = true;
      if (loaded !== null) {
        loaded.dispose();
        loaded = null;
      }
    };
  }, [mode]);

  const openOnline = useCallback(() => {
    updateRoomCodeQuery(null);
    setMode('online');
  }, []);

  const backToLocal = useCallback(() => {
    setMode('local');
  }, []);

  return (
    <AccountProvider>
      <main className="app-root" data-testid="app-root">
        {mode === 'online' ? (
          <OnlineFlow initialRoomCode={initialRoomCode} onBackToLocal={backToLocal} />
        ) : session === null ? (
          <p className="boot-screen" role="status">
            正在准备牌桌…
          </p>
        ) : (
          <LocalGame session={session} onOpenOnline={openOnline} />
        )}
      </main>
    </AccountProvider>
  );
}
