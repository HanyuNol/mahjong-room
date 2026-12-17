import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '../account/AccountContext';
import { AccountApiError } from '../account/accountApi';
import { useFocusTrap } from './useFocusTrap';

interface AccountDialogProps {
  onClose: () => void;
  onOpenRecords: () => void;
}

function errorMessage(error: unknown): string {
  if (error instanceof AccountApiError) return error.message;
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return '操作失败，请重试';
}

export function AccountDialog({ onClose, onOpenRecords }: AccountDialogProps) {
  const { account, updateNickname, changePassword, logout, deleteAccount } = useAccount();
  const [nicknameDraft, setNicknameDraft] = useState(account?.nickname ?? '');
  const [nicknameStatus, setNicknameStatus] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const dialogRef = useFocusTrap<HTMLElement>(account !== null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setNicknameDraft(account?.nickname ?? '');
  }, [account?.nickname]);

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

  if (account === null) return null;

  async function run(action: () => Promise<void>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function handleNickname(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setNicknameStatus(null);
    void run(async () => {
      await updateNickname(nicknameDraft);
      setNicknameStatus('昵称已保存');
    });
  }

  function handlePassword(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setPasswordStatus(null);
    if (newPassword.length < 8 || newPassword.length > 64) {
      setError('新密码长度需为 8–64 个字符');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }
    void run(async () => {
      await changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordStatus('密码已修改，其他设备上的登录已失效');
    });
  }

  async function handleLogout(): Promise<void> {
    const ok = await run(async () => {
      await logout();
    });
    if (ok) onClose();
  }

  function handleDelete(): void {
    if (deletePassword.length === 0) {
      setError('请输入密码确认删除账号');
      return;
    }
    void run(async () => {
      await deleteAccount(deletePassword);
      onClose();
    });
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
        className="records-dialog account-dialog"
        data-testid="account-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-title"
        ref={dialogRef}
      >
        <header className="records-header">
          <div>
            <h2 id="account-title">账号设置</h2>
            <p className="panel-note">账号可选 · 仅在线好友房结算自动写入云端战绩</p>
          </div>
          <div className="records-header-actions">
            <button
              type="button"
              className="secondary-btn"
              data-testid="account-close"
              ref={closeButtonRef}
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </header>
        <div className="account-body">
          <section className="account-section">
            <p className="panel-note">登录用户名（仅自己可见，不展示给其他玩家）</p>
            <p className="account-username" data-testid="account-username">
              {account.username}
            </p>
            <p className="panel-note">
              展示昵称：{account.nickname} · 注册时间：{account.createdAt.slice(0, 10)}
            </p>
            <div className="account-actions-row">
              <button
                type="button"
                className="primary-btn compact-btn"
                data-testid="account-records-button"
                onClick={() => {
                  onClose();
                  onOpenRecords();
                }}
              >
                我的战绩
              </button>
              <button
                type="button"
                className="secondary-btn compact-btn"
                data-testid="account-logout"
                disabled={busy}
                onClick={() => void handleLogout()}
              >
                退出登录
              </button>
            </div>
          </section>

          <form className="account-section" onSubmit={handleNickname}>
            <h3>修改展示昵称</h3>
            <label className="field-label" htmlFor="account-nickname">
              展示昵称（1–16 个字符，不会修改登录用户名）
            </label>
            <div className="nickname-row">
              <input
                id="account-nickname"
                data-testid="account-nickname"
                className="text-input"
                type="text"
                value={nicknameDraft}
                maxLength={32}
                autoComplete="nickname"
                disabled={busy}
                onChange={(event) => setNicknameDraft(event.target.value)}
              />
              <button
                type="submit"
                className="primary-btn"
                data-testid="account-nickname-save"
                disabled={busy}
              >
                保存昵称
              </button>
            </div>
            {nicknameStatus !== null ? (
              <p className="panel-note" role="status" data-testid="account-nickname-status">
                {nicknameStatus}
              </p>
            ) : null}
          </form>

          <form className="account-section" onSubmit={handlePassword}>
            <h3>修改密码</h3>
            <label className="field-label" htmlFor="account-current-password">
              当前密码
            </label>
            <input
              id="account-current-password"
              data-testid="account-current-password"
              className="text-input"
              type="password"
              value={currentPassword}
              autoComplete="current-password"
              maxLength={64}
              disabled={busy}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
            <label className="field-label" htmlFor="account-new-password">
              新密码（8–64 个字符）
            </label>
            <input
              id="account-new-password"
              data-testid="account-new-password"
              className="text-input"
              type="password"
              value={newPassword}
              autoComplete="new-password"
              maxLength={64}
              disabled={busy}
              onChange={(event) => setNewPassword(event.target.value)}
            />
            <label className="field-label" htmlFor="account-confirm-password">
              确认新密码
            </label>
            <input
              id="account-confirm-password"
              data-testid="account-confirm-password"
              className="text-input"
              type="password"
              value={confirmPassword}
              autoComplete="new-password"
              maxLength={64}
              disabled={busy}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
            <button
              type="submit"
              className="secondary-btn"
              data-testid="account-password-submit"
              disabled={busy}
            >
              修改密码
            </button>
            {passwordStatus !== null ? (
              <p className="panel-note" role="status" data-testid="account-password-status">
                {passwordStatus}
              </p>
            ) : null}
          </form>

          {error !== null ? (
            <p className="auth-error" role="alert" data-testid="account-error">
              {error}
            </p>
          ) : null}

          <section className="account-section account-danger">
            <h3>隐私与删除账号</h3>
            <p className="panel-note">
              仅保存用户名、密码哈希、展示昵称与在线对局公开战绩摘要；不收集邮箱或手机号；删除账号会同时删除云端战绩与会话且不可恢复。
            </p>
            {!confirmingDelete ? (
              <button
                type="button"
                className="danger-btn"
                data-testid="account-delete"
                disabled={busy}
                onClick={() => setConfirmingDelete(true)}
              >
                删除账号
              </button>
            ) : (
              <div className="account-delete-confirm">
                <label className="field-label" htmlFor="account-delete-password">
                  输入密码确认删除账号（不可恢复）
                </label>
                <input
                  id="account-delete-password"
                  data-testid="account-delete-password"
                  className="text-input"
                  type="password"
                  value={deletePassword}
                  autoComplete="current-password"
                  disabled={busy}
                  onChange={(event) => setDeletePassword(event.target.value)}
                />
                <div className="records-confirm-actions">
                  <button
                    type="button"
                    className="danger-btn"
                    data-testid="account-delete-confirm"
                    disabled={busy}
                    onClick={handleDelete}
                  >
                    确认删除账号
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    data-testid="account-delete-cancel"
                    disabled={busy}
                    onClick={() => {
                      setConfirmingDelete(false);
                      setDeletePassword('');
                    }}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </section>
    </div>
  );
}
