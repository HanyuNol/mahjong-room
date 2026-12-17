import { useEffect, useMemo, useRef, useState } from 'react';
import {
  clearLocalReplays,
  listLocalReplays,
  replayStateAt,
  type LocalPublicSeats,
  type LocalReplayRecord,
} from '../local';
import { downloadReplay } from './replayDownload';
import { ReplayPlayer } from './ReplayPlayer';
import { useFocusTrap } from './useFocusTrap';
import { DIFFICULTY_LABELS, formatPlayedAt, formatRuleConfigLabel } from './viewModel';

interface ReplaysDialogProps {
  onClose: () => void;
}

function seatsSummary(seats: LocalPublicSeats): string {
  return seats
    .map((seat, index) => {
      if (seat.kind === 'empty') return `座位 ${index + 1} 空座`;
      if (seat.kind === 'human') return `座位 ${index + 1} ${seat.name}`;
      return `座位 ${index + 1} ${seat.name}（${DIFFICULTY_LABELS[seat.difficulty]}）`;
    })
    .join(' · ');
}

function replayResultLabel(record: LocalReplayRecord): { valid: boolean; label: string } {
  try {
    const finalState = replayStateAt(record, record.actions.length);
    const settlement = finalState.phase === 'ended' ? finalState.settlement : null;
    if (settlement === null) return { valid: false, label: '回放损坏' };
    if (settlement.type === 'draw' || settlement.winner === null) {
      return { valid: true, label: '流局' };
    }
    const winType = settlement.winner.winType;
    const label = winType === 'self_draw' ? '自摸和牌' : winType === 'discard' ? '点和' : '抢杠和';
    return { valid: true, label };
  } catch {
    return { valid: false, label: '回放损坏' };
  }
}

export function ReplaysDialog({ onClose }: ReplaysDialogProps) {
  const [replays, setReplays] = useState<LocalReplayRecord[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [selected, setSelected] = useState<LocalReplayRecord | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useFocusTrap<HTMLElement>(selected === null);

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void listLocalReplays().then((list) => {
      if (!cancelled) setReplays(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      if (selected !== null) {
        setSelected(null);
      } else {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, selected]);

  const items = useMemo(() => {
    if (replays === null) return [];
    return replays.map((record) => ({
      record,
      ...replayResultLabel(record),
    }));
  }, [replays]);

  async function handleConfirmClear(): Promise<void> {
    await clearLocalReplays();
    setReplays([]);
    setConfirming(false);
  }

  if (selected !== null) {
    return <ReplayPlayer record={selected} onClose={() => setSelected(null)} />;
  }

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
        className="records-dialog replays-dialog"
        data-testid="replays-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="replays-title"
        ref={dialogRef}
      >
        <header className="records-header">
          <div>
            <h2 id="replays-title">对局回放</h2>
            <p className="panel-note">仅保存在本机 · 最新在前 · 最多 50 条</p>
          </div>
          <div className="records-header-actions">
            {replays !== null && replays.length > 0 ? (
              <button
                type="button"
                className="danger-btn"
                data-testid="replays-clear"
                onClick={() => setConfirming(true)}
              >
                清空回放
              </button>
            ) : null}
            <button
              type="button"
              className="secondary-btn"
              data-testid="replays-close"
              ref={closeButtonRef}
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </header>

        {confirming ? (
          <div className="records-confirm" role="alertdialog" aria-label="确认清空对局回放">
            <p>确认清空全部本地对局回放？此操作不能恢复。</p>
            <div className="records-confirm-actions">
              <button
                type="button"
                className="danger-btn"
                data-testid="replays-confirm-clear"
                onClick={() => void handleConfirmClear()}
              >
                确认清空
              </button>
              <button
                type="button"
                className="secondary-btn"
                data-testid="replays-cancel-clear"
                onClick={() => setConfirming(false)}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}

        {replays === null ? (
          <div className="records-empty" data-testid="replays-loading">
            <p>正在加载回放…</p>
          </div>
        ) : items.length === 0 ? (
          <div className="records-empty" data-testid="replays-empty">
            <p>还没有对局回放</p>
            <p className="panel-note">完成一局本地对局后，会自动保存可逐步回放的记录。</p>
          </div>
        ) : (
          <ul className="records-list" data-testid="replays-list">
            {items.map(({ record, valid, label }) => (
              <li
                key={record.id}
                className="record-item replay-item"
                data-testid="replay-item"
                data-replay-id={record.id}
              >
                <div className="record-head">
                  <span className="record-time">{formatPlayedAt(record.playedAt)}</span>
                  <span className="record-round">第 {record.round} 局</span>
                  <span className="record-result" data-testid="replay-result">
                    {label}
                  </span>
                </div>
                <p className="record-line">{seatsSummary(record.seats)}</p>
                <p className="record-line" data-testid="replay-rule-label">
                  规则：{formatRuleConfigLabel(record.ruleConfig)}
                </p>
                <p className="record-line">
                  动作步数：{record.actions.length} 步 · 视角：座位 {record.humanSeat + 1}
                </p>
                <div className="replay-item-actions">
                  <button
                    type="button"
                    className="primary-btn compact-btn"
                    data-testid="replay-open"
                    disabled={!valid}
                    onClick={() => setSelected(record)}
                  >
                    查看回放
                  </button>
                  <button
                    type="button"
                    className="secondary-btn compact-btn"
                    data-testid="replay-export-item"
                    disabled={!valid}
                    onClick={() => downloadReplay(record)}
                  >
                    导出 JSON
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
