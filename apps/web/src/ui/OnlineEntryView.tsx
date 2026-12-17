import { useEffect, useState, type FormEvent } from 'react';
import { isValidName, isValidRoomCode, normalizeName, normalizeRoomCode } from '@mahjong/room';
import { useAccount } from '../account/AccountContext';
import { AccountDialog } from './AccountDialog';
import { AuthDialog } from './AuthDialog';
import { CloudRecordsDialog } from './CloudRecordsDialog';
import type { RunCommand } from './RoomCommand';
import { useOnlineStatus } from './useOnlineStatus';

interface OnlineEntryViewProps {
  initialRoomCode: string | null;
  initialNickname: string;
  runCommand: RunCommand;
  onCreateRoom: (name: string) => Promise<void>;
  onJoinRoom: (code: string, name: string) => Promise<void>;
  onBackToLocal: () => void;
  onOpenRules?: () => void;
}

export function OnlineEntryView({
  initialRoomCode,
  initialNickname,
  runCommand,
  onCreateRoom,
  onJoinRoom,
  onBackToLocal,
  onOpenRules,
}: OnlineEntryViewProps) {
  const onlineStatus = useOnlineStatus();
  const { enabled: accountsEnabled, account } = useAccount();
  const [nickname, setNickname] = useState(initialNickname);
  const [roomCode, setRoomCode] = useState(initialRoomCode ?? '');
  const [busy, setBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const accountNickname = account?.nickname ?? null;

  useEffect(() => {
    if (accountsEnabled && accountNickname !== null) {
      setNickname(accountNickname);
    }
  }, [accountsEnabled, accountNickname]);

  function validateName(raw: string): string {
    const normalized = normalizeName(raw);
    if (!isValidName(normalized)) {
      throw new Error('昵称需为 1–16 个字符且不能包含控制字符');
    }
    return normalized;
  }

  function execute(command: () => void | Promise<void>): void {
    if (busy) return;
    setBusy(true);
    void runCommand(command).finally(() => {
      setBusy(false);
    });
  }

  function handleCreate(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    execute(() => onCreateRoom(validateName(nickname)));
  }

  function handleJoin(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    execute(() => {
      const normalizedCode = normalizeRoomCode(roomCode);
      if (!isValidRoomCode(normalizedCode)) {
        throw new Error('房间码必须为 6 位字母数字（不含 I/O/0/1）');
      }
      return onJoinRoom(normalizedCode, validateName(nickname));
    });
  }

  return (
    <section
      className="online-entry-view"
      data-testid="online-entry-view"
      aria-labelledby="online-entry-title"
    >
      <header className="lobby-header">
        <div className="lobby-brand">
          <h1 id="online-entry-title">好友联机</h1>
          <p className="lobby-subtitle">
            房间码或链接加入 · 2 真人 + 2 人机 / 3 + 1 / 4 + 0 均可开局
          </p>
        </div>
        <div className="lobby-header-actions">
          {onOpenRules !== undefined ? (
            <button
              type="button"
              className="secondary-btn"
              data-testid="rules-button"
              onClick={onOpenRules}
            >
              规则说明
            </button>
          ) : null}
          {accountsEnabled ? (
            account === null ? (
              <button
                type="button"
                className="secondary-btn"
                data-testid="account-button"
                onClick={() => setAuthOpen(true)}
              >
                登录 / 注册
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="secondary-btn"
                  data-testid="account-button"
                  onClick={() => setAccountOpen(true)}
                >
                  账号：{account.nickname}
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  data-testid="cloud-records-button"
                  onClick={() => setCloudOpen(true)}
                >
                  我的战绩
                </button>
              </>
            )
          ) : null}
          <button
            type="button"
            className="secondary-btn"
            data-testid="online-back-to-local"
            disabled={busy}
            onClick={onBackToLocal}
          >
            返回单机
          </button>
        </div>
      </header>

      {!onlineStatus ? (
        <p className="offline-banner" data-testid="offline-banner" role="status">
          当前离线：好友联机需要联网，请恢复网络后重试；本地单机仍可离线游玩。
        </p>
      ) : null}

      <div className="online-entry-grid">
        <section
          className="lobby-panel online-nickname-panel"
          aria-labelledby="online-nickname-title"
        >
          <h2 id="online-nickname-title">联机昵称</h2>
          <label className="field-label" htmlFor="online-nickname-input">
            好友在座位与牌桌上看到的名字（1–16 个字符）
          </label>
          {accountsEnabled && account !== null ? (
            <p className="panel-note" data-testid="online-account-nickname-hint">
              已登录，默认使用账号昵称（可在账号设置修改；此处修改只影响本次房间昵称）。
            </p>
          ) : null}
          <input
            id="online-nickname-input"
            data-testid="online-nickname-input"
            className="text-input"
            type="text"
            value={nickname}
            autoComplete="off"
            maxLength={32}
            onChange={(event) => setNickname(event.target.value)}
          />
        </section>

        <section className="lobby-panel" aria-labelledby="online-create-title">
          <h2 id="online-create-title">创建房间</h2>
          <p className="panel-note">创建后你成为房主并坐在 1 号位，可把房间码和链接发给好友。</p>
          <form onSubmit={handleCreate}>
            <button
              type="submit"
              className="primary-btn start-btn"
              data-testid="online-create-room"
              disabled={busy}
            >
              创建房间
            </button>
          </form>
        </section>

        <section className="lobby-panel" aria-labelledby="online-join-title">
          <h2 id="online-join-title">加入房间</h2>
          {initialRoomCode !== null ? (
            <p className="panel-note" data-testid="online-link-hint">
              已从分享链接填入房间码 {initialRoomCode}，确认昵称后点击加入房间。
            </p>
          ) : null}
          <form className="online-join-form" onSubmit={handleJoin}>
            <label className="field-label" htmlFor="online-room-code-input">
              房间码（6 位字母数字）
            </label>
            <div className="nickname-row">
              <input
                id="online-room-code-input"
                data-testid="online-room-code-input"
                className="text-input room-code-input"
                type="text"
                value={roomCode}
                autoComplete="off"
                maxLength={12}
                placeholder="例如 HJK234"
                onChange={(event) => setRoomCode(event.target.value)}
              />
              <button
                type="submit"
                className="primary-btn"
                data-testid="online-join-room"
                disabled={busy}
              >
                加入房间
              </button>
            </div>
          </form>
          <p className="panel-note">加入后自动坐到最小空座，进入大厅后可点击空座换座。</p>
        </section>
      </div>

      <footer className="lobby-footer">
        <p className="lobby-rules-note">
          房间驻留服务器内存，服务器重启会丢失；刷新页面或短暂断网后 60 秒内可自动重连回原座位；房间
          10 分钟内未开始对局会自动解散。
        </p>
      </footer>
      {accountsEnabled && authOpen ? <AuthDialog onClose={() => setAuthOpen(false)} /> : null}
      {accountsEnabled && accountOpen ? (
        <AccountDialog
          onClose={() => setAccountOpen(false)}
          onOpenRecords={() => setCloudOpen(true)}
        />
      ) : null}
      {accountsEnabled && cloudOpen ? (
        <CloudRecordsDialog onClose={() => setCloudOpen(false)} />
      ) : null}
    </section>
  );
}
