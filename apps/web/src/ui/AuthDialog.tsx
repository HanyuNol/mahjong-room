import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAccount } from '../account/AccountContext';
import { AccountApiError } from '../account/accountApi';
import { useFocusTrap } from './useFocusTrap';

interface AuthDialogProps {
  onClose: () => void;
}

function errorMessage(error: unknown): string {
  if (error instanceof AccountApiError) return error.message;
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return '操作失败，请重试';
}

export function AuthDialog({ onClose }: AuthDialogProps) {
  const { login, register } = useAccount();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dialogRef = useFocusTrap<HTMLElement>();
  const usernameRef = useRef<HTMLInputElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    usernameRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  function switchMode(next: 'login' | 'register'): void {
    setMode(next);
    setError(null);
    setConfirmPassword('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (username.trim().length === 0 || password.length === 0) {
      setError('请输入用户名和密码');
      return;
    }
    if (mode === 'register') {
      if (password.length < 8 || password.length > 64) {
        setError('密码长度需为 8–64 个字符');
        return;
      }
      if (password !== confirmPassword) {
        setError('两次输入的密码不一致');
        return;
      }
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        await login({ username, password });
      } else {
        const trimmedNickname = nickname.trim();
        await register({
          username,
          password,
          ...(trimmedNickname.length > 0 ? { nickname: trimmedNickname } : {}),
        });
      }
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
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
        className="records-dialog auth-dialog"
        data-testid="auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        ref={dialogRef}
      >
        <header className="records-header">
          <div>
            <h2 id="auth-title">{mode === 'login' ? '登录账号' : '注册账号'}</h2>
            <p className="panel-note">账号可选 · 访客也可以继续游玩</p>
          </div>
          <div className="records-header-actions">
            <button
              type="button"
              className="secondary-btn"
              data-testid="auth-close"
              ref={closeButtonRef}
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </header>
        <div className="auth-body">
          <div className="difficulty-picker auth-mode-picker" role="group" aria-label="登录或注册">
            <button
              type="button"
              className={mode === 'login' ? 'segment-btn segment-btn--active' : 'segment-btn'}
              data-testid="auth-mode-login"
              aria-pressed={mode === 'login'}
              onClick={() => switchMode('login')}
            >
              登录
            </button>
            <button
              type="button"
              className={mode === 'register' ? 'segment-btn segment-btn--active' : 'segment-btn'}
              data-testid="auth-mode-register"
              aria-pressed={mode === 'register'}
              onClick={() => switchMode('register')}
            >
              注册
            </button>
          </div>

          <form className="auth-form" onSubmit={(event) => void handleSubmit(event)}>
            <label className="field-label" htmlFor="auth-username">
              用户名（仅用于登录，不展示给其他玩家）
            </label>
            <input
              id="auth-username"
              data-testid="auth-username"
              ref={usernameRef}
              className="text-input"
              type="text"
              value={username}
              autoComplete="username"
              maxLength={24}
              disabled={busy}
              onChange={(event) => setUsername(event.target.value)}
            />
            <p className="panel-note">3–24 位字母、数字或下划线</p>

            <label className="field-label" htmlFor="auth-password">
              密码
            </label>
            <input
              id="auth-password"
              data-testid="auth-password"
              className="text-input"
              type="password"
              value={password}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              maxLength={64}
              disabled={busy}
              onChange={(event) => setPassword(event.target.value)}
            />

            {mode === 'register' ? (
              <>
                <label className="field-label" htmlFor="auth-confirm-password">
                  确认密码
                </label>
                <input
                  id="auth-confirm-password"
                  data-testid="auth-confirm-password"
                  className="text-input"
                  type="password"
                  value={confirmPassword}
                  autoComplete="new-password"
                  maxLength={64}
                  disabled={busy}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
                <label className="field-label" htmlFor="auth-nickname">
                  展示昵称（可选，默认自动生成）
                </label>
                <input
                  id="auth-nickname"
                  data-testid="auth-nickname"
                  className="text-input"
                  type="text"
                  value={nickname}
                  autoComplete="nickname"
                  maxLength={32}
                  disabled={busy}
                  onChange={(event) => setNickname(event.target.value)}
                />
                <p className="panel-note">密码长度 8–64 个字符；无邮箱/手机找回，请妥善保管。</p>
              </>
            ) : null}

            {error !== null ? (
              <p className="auth-error" role="alert" data-testid="auth-error">
                {error}
              </p>
            ) : null}

            <button
              type="submit"
              className="primary-btn auth-submit"
              data-testid="auth-submit"
              disabled={busy}
            >
              {busy ? '处理中…' : mode === 'login' ? '登录' : '注册并登录'}
            </button>
          </form>

          <p className="auth-privacy" data-testid="auth-privacy">
            隐私说明：仅收集用户名、密码哈希与展示昵称用于登录和云端战绩；登录用户名不会展示给其他玩家；不收集邮箱、手机号或第三方数据；不提供邮箱/手机找回密码，请妥善保管；可随时在账号设置中清空战绩或删除账号。
          </p>
        </div>
      </section>
    </div>
  );
}
