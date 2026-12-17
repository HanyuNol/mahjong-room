import { useEffect, useRef, useState } from 'react';
import { clearLocalMatchRecords, listLocalMatchRecords } from '../local';
import type { LocalMatchRecord } from '../local';
import { useFocusTrap } from './useFocusTrap';
import { formatMatchRecord } from './viewModel';

interface RecordsDialogProps {
  onClose: () => void;
}

export function RecordsDialog({ onClose }: RecordsDialogProps) {
  const [records, setRecords] = useState<LocalMatchRecord[]>(() => listLocalMatchRecords());
  const [confirming, setConfirming] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useFocusTrap<HTMLElement>();

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  function handleConfirmClear(): void {
    clearLocalMatchRecords();
    setRecords(listLocalMatchRecords());
    setConfirming(false);
  }

  const views = records.map((record) => ({ record, view: formatMatchRecord(record) }));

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
        className="records-dialog"
        data-testid="records-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="records-title"
        ref={dialogRef}
      >
        <header className="records-header">
          <div>
            <h2 id="records-title">对局记录</h2>
            <p className="panel-note">仅保存在本机 · 最新在前 · 最多 50 条</p>
          </div>
          <div className="records-header-actions">
            {records.length > 0 ? (
              <button
                type="button"
                className="danger-btn"
                data-testid="records-clear"
                onClick={() => setConfirming(true)}
              >
                清空记录
              </button>
            ) : null}
            <button
              type="button"
              className="secondary-btn"
              data-testid="records-close"
              ref={closeButtonRef}
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </header>

        {confirming ? (
          <div className="records-confirm" role="alertdialog" aria-label="确认清空对局记录">
            <p>确认清空全部本地对局记录？此操作不能恢复。</p>
            <div className="records-confirm-actions">
              <button
                type="button"
                className="danger-btn"
                data-testid="records-confirm-clear"
                onClick={handleConfirmClear}
              >
                确认清空
              </button>
              <button
                type="button"
                className="secondary-btn"
                data-testid="records-cancel-clear"
                onClick={() => setConfirming(false)}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}

        {views.length === 0 ? (
          <div className="records-empty" data-testid="records-empty">
            <p>还没有对局记录</p>
            <p className="panel-note">完成一局后，摘要会保存在本机。</p>
          </div>
        ) : (
          <ul className="records-list" data-testid="records-list">
            {views.map(({ record, view }, index) => (
              <li
                key={`${record.playedAt}-${record.round}-${index}`}
                className="record-item"
                data-testid="record-item"
              >
                <div className="record-head">
                  <span className="record-time">{view.playedAtText}</span>
                  <span className="record-round">{view.roundLabel}</span>
                  <span className="record-result">
                    {view.resultLabel} · {view.methodLabel}
                  </span>
                  <span className="record-rule" data-testid="record-rule-label">
                    {view.ruleLabel}
                  </span>
                </div>

                {view.settlement.isDraw ? (
                  <p className="record-line">流局 · 牌墙摸完，无人和牌</p>
                ) : (
                  <>
                    <p className="record-line">
                      和牌者：座位{' '}
                      {view.settlement.winnerSeat !== null ? view.settlement.winnerSeat + 1 : '-'} ·{' '}
                      {view.settlement.winnerName}（{view.methodLabel}）
                      {view.settlement.winningTileName !== null
                        ? ` · 和牌张 ${view.settlement.winningTileName}`
                        : ''}
                      {view.settlement.fromName !== null
                        ? ` · 放炮 座位 ${view.settlement.fromSeat !== null ? view.settlement.fromSeat + 1 : '-'} · ${view.settlement.fromName}`
                        : ''}
                    </p>
                    <p className="record-line record-fans">
                      番种：
                      {view.settlement.fanItems
                        .map((item) => `${item.name} ${item.fan} 番`)
                        .join('、')}
                      {' · '}总番 {view.settlement.totalFan} 番 · 底分 {view.settlement.basePoints}
                    </p>
                  </>
                )}

                <ul className="record-scores">
                  {view.settlement.scoreRows.map((row) => (
                    <li key={row.seat} className="record-score-row">
                      <span>
                        {row.seatLabel} · {row.name}
                      </span>
                      <span className="score-change">{row.changeText}</span>
                      <span>累计 {row.cumulativeText}</span>
                    </li>
                  ))}
                </ul>

                <div className="record-seats">
                  {view.seatViews.map((seatView) => (
                    <span key={seatView.seat} className="record-seat">
                      {seatView.seatLabel}：{seatView.name}（{seatView.roleLabel}）
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
