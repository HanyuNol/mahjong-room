import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccount } from '../account/AccountContext';
import { AccountApiError } from '../account/accountApi';
import type { CloudHandRecord, CloudRecordSummary } from '../account/types';
import { HandDetailCard } from './HandDetailCard';
import { useFocusTrap } from './useFocusTrap';
import { formatSignedScore } from './viewModel';

interface CloudRecordsDialogProps {
  onClose: () => void;
}

const PAGE_SIZE = 20;
const EMPTY_SUMMARY: CloudRecordSummary = { totalHands: 0, wins: 0, highestFan: 0, netScore: 0 };

function errorMessage(error: unknown): string {
  if (error instanceof AccountApiError) return error.message;
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return '加载战绩失败，请重试';
}

export function CloudRecordsDialog({ onClose }: CloudRecordsDialogProps) {
  const { account, listRecords, clearRecords } = useAccount();
  const [records, setRecords] = useState<CloudHandRecord[]>([]);
  const [summary, setSummary] = useState<CloudRecordSummary>(EMPTY_SUMMARY);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const dialogRef = useFocusTrap<HTMLElement>(account !== null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const requestSeq = useRef(0);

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

  const loadFirstPage = useCallback(async () => {
    const seq = (requestSeq.current += 1);
    setLoading(true);
    setError(null);
    try {
      const page = await listRecords({ limit: PAGE_SIZE });
      if (seq !== requestSeq.current) return;
      setRecords(page.records);
      setSummary(page.summary);
      setNextCursor(page.nextCursor);
    } catch (caught) {
      if (seq !== requestSeq.current) return;
      setError(errorMessage(caught));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [listRecords]);

  useEffect(() => {
    if (account === null) return;
    void loadFirstPage();
  }, [account, loadFirstPage]);

  async function handleLoadMore(): Promise<void> {
    if (nextCursor === null || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await listRecords({ limit: PAGE_SIZE, cursor: nextCursor });
      setRecords((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...page.records.filter((item) => !seen.has(item.id))];
      });
      setSummary(page.summary);
      setNextCursor(page.nextCursor);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleClear(): Promise<void> {
    if (clearing) return;
    setClearing(true);
    setError(null);
    try {
      await clearRecords();
      setRecords([]);
      setSummary(EMPTY_SUMMARY);
      setNextCursor(null);
      setConfirming(false);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setClearing(false);
    }
  }

  if (account === null) return null;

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
        className="records-dialog cloud-records-dialog"
        data-testid="cloud-records-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-records-title"
        ref={dialogRef}
      >
        <header className="records-header">
          <div>
            <h2 id="cloud-records-title">我的战绩</h2>
            <p className="panel-note">仅在线好友房结算自动记录 · 仅本人可见 · 最新在前</p>
          </div>
          <div className="records-header-actions">
            {records.length > 0 ? (
              <button
                type="button"
                className="danger-btn"
                data-testid="cloud-clear-records"
                disabled={clearing}
                onClick={() => setConfirming(true)}
              >
                清空战绩
              </button>
            ) : null}
            <button
              type="button"
              className="secondary-btn"
              data-testid="cloud-records-close"
              ref={closeButtonRef}
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </header>
        <div className="cloud-records-body">
          <div className="cloud-summary-grid" data-testid="cloud-summary">
            <div className="cloud-summary-card">
              <span className="panel-note">总局数</span>
              <strong data-testid="cloud-summary-hands">{summary.totalHands}</strong>
            </div>
            <div className="cloud-summary-card">
              <span className="panel-note">和牌次数</span>
              <strong data-testid="cloud-summary-wins">{summary.wins}</strong>
            </div>
            <div className="cloud-summary-card">
              <span className="panel-note">净点数</span>
              <strong data-testid="cloud-summary-net">{formatSignedScore(summary.netScore)}</strong>
            </div>
            <div className="cloud-summary-card">
              <span className="panel-note">最高番</span>
              <strong data-testid="cloud-summary-highest">{summary.highestFan}</strong>
            </div>
          </div>

          {confirming ? (
            <div className="records-confirm" role="alertdialog" aria-label="确认清空云端战绩">
              <p>确认清空全部云端战绩？此操作不能恢复，但不会删除账号。</p>
              <div className="records-confirm-actions">
                <button
                  type="button"
                  className="danger-btn"
                  data-testid="cloud-confirm-clear"
                  disabled={clearing}
                  onClick={() => void handleClear()}
                >
                  确认清空
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  data-testid="cloud-cancel-clear"
                  disabled={clearing}
                  onClick={() => setConfirming(false)}
                >
                  取消
                </button>
              </div>
            </div>
          ) : null}

          {error !== null ? (
            <div className="cloud-error" role="alert" data-testid="cloud-records-error">
              <p>{error}</p>
              <button
                type="button"
                className="secondary-btn compact-btn"
                onClick={() => void loadFirstPage()}
              >
                重试
              </button>
            </div>
          ) : null}

          {loading ? (
            <div className="records-empty" data-testid="cloud-records-loading">
              <p>正在加载战绩…</p>
            </div>
          ) : records.length === 0 ? (
            <div className="records-empty" data-testid="cloud-records-empty">
              <p>还没有云端战绩</p>
              <p className="panel-note">登录后完成在线好友房对局，结算会自动记录在这里。</p>
            </div>
          ) : (
            <>
              <div className="hand-detail-list">
                {records.map((record) => (
                  <HandDetailCard
                    key={record.id}
                    record={record}
                    roomCode={record.roomCode}
                    perspectiveSeat={record.seat}
                    testId="cloud-record-item"
                  />
                ))}
              </div>
              {nextCursor !== null ? (
                <button
                  type="button"
                  className="secondary-btn cloud-load-more"
                  data-testid="cloud-load-more"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? '加载中…' : '加载更多'}
                </button>
              ) : null}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
