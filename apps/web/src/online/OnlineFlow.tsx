import { useCallback, useEffect, useRef, useState } from 'react';
import { readSavedNickname } from '../local/storage';
import { OnlineEntryView } from '../ui/OnlineEntryView';
import { OnlineRoomView } from '../ui/OnlineRoomView';
import type { RunCommand } from '../ui/RoomCommand';
import { RulesDialog } from '../ui/RulesDialog';
import { StatusBanner } from '../ui/StatusBanner';
import { readResumeSession } from './resumeStorage';
import { createOnlineRoomSession } from './session';
import type { OnlineRoomSession } from './types';
import { updateRoomCodeQuery } from './url';

interface OnlineFlowProps {
  initialRoomCode: string | null;
  onBackToLocal: () => void;
}

export function OnlineFlow({ initialRoomCode, onBackToLocal }: OnlineFlowProps) {
  const [session, setSession] = useState<OnlineRoomSession | null>(null);
  const [resuming, setResuming] = useState(false);
  const [entryCode, setEntryCode] = useState<string | null>(initialRoomCode);
  const [error, setError] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const sessionRef = useRef<OnlineRoomSession | null>(null);
  const [initialNickname] = useState(() => readSavedNickname());

  useEffect(() => {
    return () => {
      const current = sessionRef.current;
      sessionRef.current = null;
      current?.dispose();
    };
  }, []);

  useEffect(() => {
    if (initialRoomCode === null) return;
    const resume = readResumeSession();
    if (resume === null || resume.roomCode !== initialRoomCode) return;
    let cancelled = false;
    setResuming(true);
    // 延迟到 effect 稳定后执行，避免 React StrictMode 双调用消耗单次重连令牌。
    const timer = setTimeout(() => {
      if (cancelled) return;
      const next = createOnlineRoomSession();
      void next
        .reconnect(resume.roomCode, resume.reconnectToken)
        .then(() => {
          if (cancelled) {
            next.dispose();
            return;
          }
          sessionRef.current = next;
          setError(null);
          setResuming(false);
          setSession(next);
          const roomCode = next.getSnapshot().roomCode;
          if (roomCode.length > 0) {
            setEntryCode(roomCode);
            updateRoomCodeQuery(roomCode);
          }
        })
        .catch((caught: unknown) => {
          next.dispose();
          if (cancelled) return;
          setResuming(false);
          setEntryCode(resume.roomCode);
          updateRoomCodeQuery(resume.roomCode);
          const message =
            caught instanceof Error && caught.message.trim().length > 0
              ? caught.message
              : '重连已过期或令牌无效，请重新加入房间';
          setError(message);
        });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [initialRoomCode]);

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

  const openSession = useCallback(
    async (connect: (next: OnlineRoomSession) => Promise<void>): Promise<void> => {
      const next = createOnlineRoomSession();
      try {
        await connect(next);
        sessionRef.current = next;
        setError(null);
        setSession(next);
        const roomCode = next.getSnapshot().roomCode;
        if (roomCode.length > 0) {
          setEntryCode(roomCode);
          updateRoomCodeQuery(roomCode);
        }
      } catch (caught) {
        next.dispose();
        throw caught;
      }
    },
    [],
  );

  const handleCreateRoom = useCallback(
    (name: string) => openSession((next) => next.createRoom(name)),
    [openSession],
  );

  const handleJoinRoom = useCallback(
    (code: string, name: string) => openSession((next) => next.joinByCode(code, name)),
    [openSession],
  );

  const handleExit = useCallback((prefillCode?: string) => {
    const current = sessionRef.current;
    sessionRef.current = null;
    current?.dispose();
    setSession(null);
    if (prefillCode !== undefined && prefillCode.length > 0) {
      setEntryCode(prefillCode);
      updateRoomCodeQuery(prefillCode);
    } else {
      setEntryCode(null);
      updateRoomCodeQuery(null);
    }
  }, []);

  const handleBackToLocal = useCallback(() => {
    handleExit();
    onBackToLocal();
  }, [handleExit, onBackToLocal]);

  if (resuming) {
    return (
      <section
        className="online-disconnected"
        data-testid="online-reconnecting"
        aria-labelledby="online-reconnecting-title"
      >
        <div className="online-disconnected-card">
          <h2 id="online-reconnecting-title">正在恢复房间连接…</h2>
          <p className="panel-note" role="status">
            正在恢复原座位与手牌，请稍候。
          </p>
        </div>
      </section>
    );
  }

  if (session !== null) {
    return <OnlineRoomView session={session} onExit={handleExit} />;
  }

  return (
    <>
      <StatusBanner message={error} onDismiss={() => setError(null)} />
      <OnlineEntryView
        initialRoomCode={entryCode}
        initialNickname={initialNickname}
        runCommand={runCommand}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        onBackToLocal={handleBackToLocal}
        onOpenRules={() => setRulesOpen(true)}
      />
      {rulesOpen ? <RulesDialog onClose={() => setRulesOpen(false)} /> : null}
    </>
  );
}
