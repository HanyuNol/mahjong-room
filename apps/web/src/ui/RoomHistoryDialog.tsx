import { useEffect, useMemo, useRef } from 'react';
import type { OnlineHandRecord } from '@mahjong/protocol';
import { HandDetailCard } from './HandDetailCard';
import { useFocusTrap } from './useFocusTrap';

interface RoomHistoryDialogProps {
  handHistory: readonly OnlineHandRecord[];
  onClose: () => void;
}

export function RoomHistoryDialog({ handHistory, onClose }: RoomHistoryDialogProps) {
  const dialogRef = useFocusTrap<HTMLElement>();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const ordered = useMemo(() => [...handHistory].reverse(), [handHistory]);

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <section
        className="records-dialog room-history-dialog"
        data-testid="room-history-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="room-history-title"
        ref={dialogRef}
      >
        <header className="records-header">
          <div>
            <h2 id="room-history-title">本房对局</h2>
            <p className="panel-note">
              已结算 {ordered.length} 局 · 最近 100 局 · 仅公开牌型与点数
            </p>
          </div>
          <div className="records-header-actions">
            <button
              type="button"
              className="secondary-btn"
              data-testid="room-history-close"
              ref={closeButtonRef}
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </header>
        <div className="room-history-body">
          {ordered.length === 0 ? (
            <div className="records-empty" data-testid="room-history-empty">
              <p>本房尚未有已结算对局</p>
              <p className="panel-note">完成一局后，这里会显示每局牌型与点数。</p>
            </div>
          ) : (
            <div className="hand-detail-list">
              {ordered.map((record, index) => (
                <HandDetailCard
                  key={`${record.round}-${record.playedAt}-${index}`}
                  record={record}
                  testId="room-history-item"
                />
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
