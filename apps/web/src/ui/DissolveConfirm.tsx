import { useEffect } from 'react';
import { useFocusTrap } from './useFocusTrap';

interface DissolveConfirmProps {
  open: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DissolveConfirm({ open, busy, onCancel, onConfirm }: DissolveConfirmProps) {
  const dialogRef = useFocusTrap<HTMLElement>(open);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !busy) {
        onCancel();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;
  return (
    <div className="dissolve-backdrop" data-testid="dissolve-dialog">
      <section
        className="dissolve-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dissolve-dialog-title"
        ref={dialogRef}
      >
        <h2 id="dissolve-dialog-title">解散房间？</h2>
        <p className="panel-note">
          解散后所有玩家将离开当前房间，当前大厅设置或未完成的对局不会保留。
        </p>
        <div className="dissolve-actions">
          <button
            type="button"
            className="secondary-btn"
            data-testid="dissolve-cancel"
            disabled={busy}
            onClick={onCancel}
          >
            取消
          </button>
          <button
            type="button"
            className="primary-btn dissolve-confirm-btn"
            data-testid="dissolve-confirm"
            disabled={busy}
            onClick={onConfirm}
          >
            确认解散
          </button>
        </div>
      </section>
    </div>
  );
}
