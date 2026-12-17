import { useEffect, useState, type FormEvent } from 'react';
import {
  RULE_PRESETS,
  createRuleConfig,
  getRulePresetId,
  type RuleConfig,
  type SeatIndex,
} from '@mahjong/core';
import type { BotDifficulty } from '@mahjong/room';
import { useAccount } from '../account/AccountContext';
import { AccountDialog } from './AccountDialog';
import { AuthDialog } from './AuthDialog';
import { CloudRecordsDialog } from './CloudRecordsDialog';
import { DissolveConfirm } from './DissolveConfirm';
import { dismissOnboarding, isOnboardingDismissed } from './preferences';
import type { RunCommand } from './RoomCommand';
import type { OnlineRoomViewInfo, RoomViewSnapshot } from './types';
import { useOnlineStatus } from './useOnlineStatus';
import { useSoundPreference } from './useSoundPreference';
import {
  DIFFICULTY_LABELS,
  SEAT_INDICES,
  formatRuleConfigLabel,
  formatRuleSummary,
  getSeatWindLabel,
} from './viewModel';

interface LobbyViewProps {
  snapshot: RoomViewSnapshot;
  runCommand: RunCommand;
  onSetNickname: (name: string) => void | Promise<void>;
  onSelectSeat: (seat: SeatIndex) => void | Promise<void>;
  onFillBot: (seat: SeatIndex, difficulty: BotDifficulty) => void | Promise<void>;
  onClearBot: (seat: SeatIndex) => void | Promise<void>;
  onSetBotDifficulty: (seat: SeatIndex, difficulty: BotDifficulty) => void | Promise<void>;
  onSetRuleConfig?: (ruleConfig: RuleConfig) => void | Promise<void>;
  onStartGame: () => void | Promise<void>;
  onOpenRecords?: () => void;
  onOpenReplays?: () => void;
  onOpenOnline?: () => void;
  onOpenRules?: () => void;
  onOpenRoomHistory?: () => void;
  online?: OnlineRoomViewInfo | null;
}

const DIFFICULTIES: readonly BotDifficulty[] = ['easy', 'normal', 'hard'];

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard !== undefined) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 非安全上下文或权限被拒时尝试兼容回退
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.setAttribute('aria-hidden', 'true');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.width = '1px';
    area.style.height = '1px';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function LobbyView({
  snapshot,
  runCommand,
  onSetNickname,
  onSelectSeat,
  onFillBot,
  onClearBot,
  onSetBotDifficulty,
  onSetRuleConfig,
  onStartGame,
  onOpenRecords,
  onOpenReplays,
  onOpenOnline,
  onOpenRules,
  onOpenRoomHistory,
  online = null,
}: LobbyViewProps) {
  const onlineStatus = useOnlineStatus();
  const { enabled: accountsEnabled, account, loading: accountLoading, logout } = useAccount();
  const { soundEnabled, toggleSound, playSound } = useSoundPreference();
  const [authOpen, setAuthOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [onboardingDismissed, setOnboardingDismissedState] = useState<boolean>(() =>
    isOnboardingDismissed(),
  );
  const humanSeat = snapshot.humanSeat;
  const humanOccupant = snapshot.seats[humanSeat];
  const humanName = humanOccupant.kind === 'human' ? humanOccupant.name : '';
  const [nicknameDraft, setNicknameDraft] = useState(humanName);
  const [difficulty, setDifficulty] = useState<BotDifficulty>('normal');
  const [busy, setBusy] = useState(false);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const [dissolveOpen, setDissolveOpen] = useState(false);
  const [dissolveBusy, setDissolveBusy] = useState(false);

  useEffect(() => {
    setNicknameDraft(humanName);
  }, [humanName]);

  const isHost = online === null ? true : online.isHost;
  const hostLocked = online !== null && !online.isHost;
  const emptySeats = SEAT_INDICES.filter((seat) => snapshot.seats[seat].kind === 'empty');
  const canStart = emptySeats.length === 0;
  const down = online !== null && online.connectionState !== 'connected';
  const nextRoundNumber = snapshot.round + 1;

  function execute(command: () => void | Promise<void>): void {
    if (busy) return;
    setBusy(true);
    void runCommand(command).finally(() => {
      setBusy(false);
    });
  }

  function handleNicknameSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    execute(() => onSetNickname(nicknameDraft));
  }

  function handleFillAll(): void {
    execute(async () => {
      for (const seat of emptySeats) {
        await onFillBot(seat, difficulty);
      }
    });
  }

  async function handleCopy(text: string, label: string): Promise<void> {
    if (await copyTextToClipboard(text)) {
      setCopyNotice(`已复制${label}`);
    } else {
      setCopyNotice(`复制失败，请手动选中${label}复制`);
    }
  }

  function handleLeave(): void {
    if (online === null) return;
    void runCommand(() => online.onLeave());
  }

  function handleDissolveConfirm(): void {
    if (online === null || online.onDissolveRoom === undefined || dissolveBusy) return;
    setDissolveBusy(true);
    void runCommand(() => online.onDissolveRoom!()).then((ok) => {
      setDissolveBusy(false);
      if (ok) setDissolveOpen(false);
    });
  }

  return (
    <section className="lobby-view" data-testid="lobby-view" aria-labelledby="lobby-title">
      <header className="lobby-header">
        <div className="lobby-brand">
          <h1 id="lobby-title">大众麻将</h1>
          <p className="lobby-subtitle">
            {online === null
              ? '标准国标 · 144 张含 8 花牌 · 82 番 · 1 真人 + 3 人机'
              : `好友联机 · 标准国标 · 144 张含 8 花牌 · 82 番`}
          </p>
        </div>
        <div className="lobby-header-actions">
          {online === null ? (
            <>
              <span className="lobby-round" data-testid="lobby-round">
                {snapshot.round === 0 ? '尚未开局' : `已进行 ${snapshot.round} 局`}
              </span>
              {onOpenOnline !== undefined ? (
                <button
                  type="button"
                  className="primary-btn"
                  data-testid="online-entry-button"
                  onClick={onOpenOnline}
                >
                  好友联机
                </button>
              ) : null}
              {onOpenRecords !== undefined ? (
                <button
                  type="button"
                  className="secondary-btn"
                  data-testid="records-button"
                  onClick={onOpenRecords}
                >
                  对局记录
                </button>
              ) : null}
              {onOpenReplays !== undefined ? (
                <button
                  type="button"
                  className="secondary-btn"
                  data-testid="replays-button"
                  onClick={onOpenReplays}
                >
                  对局回放
                </button>
              ) : null}
              {onOpenRules !== undefined ? (
                <button
                  type="button"
                  className="secondary-btn"
                  data-testid="rules-button"
                  onClick={() => {
                    playSound('click');
                    onOpenRules();
                  }}
                >
                  规则说明
                </button>
              ) : null}
            </>
          ) : (
            <>
              <span className="lobby-round" data-testid="lobby-online-role">
                {online.isHost ? '我是房主' : '等待房主操作'}
              </span>
              <button
                type="button"
                className="secondary-btn"
                data-testid="online-leave-room"
                onClick={handleLeave}
              >
                离开房间
              </button>
              {online.isHost && online.onDissolveRoom !== undefined ? (
                <button
                  type="button"
                  className="secondary-btn dissolve-btn"
                  data-testid="dissolve-room"
                  disabled={busy || down}
                  onClick={() => setDissolveOpen(true)}
                >
                  解散房间
                </button>
              ) : null}
              {onOpenRules !== undefined ? (
                <button
                  type="button"
                  className="secondary-btn"
                  data-testid="rules-button"
                  onClick={() => {
                    playSound('click');
                    onOpenRules();
                  }}
                >
                  规则说明
                </button>
              ) : null}
            </>
          )}
          <button
            type="button"
            className="secondary-btn compact-btn sound-toggle"
            data-testid="sound-toggle"
            aria-pressed={soundEnabled}
            aria-label={soundEnabled ? '关闭音效' : '开启音效'}
            onClick={toggleSound}
          >
            {soundEnabled ? '音效开' : '音效关'}
          </button>
        </div>
      </header>

      {!onlineStatus ? (
        <p className="offline-banner" data-testid="offline-banner" role="status">
          {online === null
            ? '当前离线：可继续本地单机对局，联机功能需要联网。'
            : '当前离线：联机操作暂时不可用，恢复网络后可重试。'}
        </p>
      ) : null}

      {online === null && onOpenRules !== undefined && !onboardingDismissed ? (
        <section
          className="onboarding-card"
          data-testid="onboarding-card"
          aria-labelledby="onboarding-title"
        >
          <div className="onboarding-copy">
            <h2 id="onboarding-title">第一次来？三步开始对局</h2>
            <p>
              选好昵称 → 点空座坐人机或“补满剩余人机” → 点击“开始对局”。标准国标 144 张含 8 花牌，8
              番起和；横屏或键盘同样可操作。
            </p>
          </div>
          <div className="onboarding-actions">
            <button
              type="button"
              className="secondary-btn compact-btn"
              data-testid="onboarding-rules"
              onClick={() => {
                playSound('click');
                onOpenRules();
              }}
            >
              查看规则说明
            </button>
            <button
              type="button"
              className="primary-btn compact-btn"
              data-testid="onboarding-dismiss"
              onClick={() => {
                dismissOnboarding();
                setOnboardingDismissedState(true);
                playSound('click');
              }}
            >
              知道了
            </button>
          </div>
        </section>
      ) : null}

      {accountsEnabled ? (
        <section
          className="lobby-panel account-panel"
          data-testid="account-panel"
          aria-labelledby="account-panel-title"
        >
          <div className="rules-panel-head">
            <h2 id="account-panel-title">账号（可选）</h2>
            <span className="panel-note">访客也可正常游玩；仅在线好友房结算记录云端战绩</span>
          </div>
          {accountLoading ? (
            <p className="panel-note">正在检查账号状态…</p>
          ) : account === null ? (
            <div className="rules-panel-controls">
              <p className="panel-note">
                登录后可跨房间查看在线对局战绩；登录用户名不会展示给其他玩家。
              </p>
              <button
                type="button"
                className="primary-btn compact-btn"
                data-testid="account-button"
                onClick={() => setAuthOpen(true)}
              >
                登录 / 注册
              </button>
            </div>
          ) : (
            <div className="rules-panel-controls">
              <p className="panel-note" data-testid="account-status">
                已登录：<strong>{account.nickname}</strong>
              </p>
              <button
                type="button"
                className="secondary-btn compact-btn"
                data-testid="cloud-records-button"
                onClick={() => setCloudOpen(true)}
              >
                我的战绩
              </button>
              <button
                type="button"
                className="secondary-btn compact-btn"
                data-testid="account-settings-button"
                onClick={() => setAccountOpen(true)}
              >
                账号设置
              </button>
              <button
                type="button"
                className="secondary-btn compact-btn"
                data-testid="logout-button"
                onClick={() => void logout()}
              >
                退出登录
              </button>
            </div>
          )}
        </section>
      ) : null}

      {online !== null ? (
        <section className="online-room-bar" aria-label="好友联机房间信息">
          <div className="online-code-block">
            <span className="panel-note">房间码</span>
            <strong className="online-room-code" data-testid="online-room-code">
              {online.roomCode}
            </strong>
            <button
              type="button"
              className="secondary-btn compact-btn"
              data-testid="copy-room-code"
              onClick={() => void handleCopy(online.roomCode, '房间码')}
            >
              复制房间码
            </button>
          </div>
          <div className="online-link-block">
            <span className="panel-note">分享链接</span>
            <code className="online-share-link" data-testid="online-share-link">
              {online.shareLink}
            </code>
            <button
              type="button"
              className="secondary-btn compact-btn"
              data-testid="copy-share-link"
              onClick={() => void handleCopy(online.shareLink, '分享链接')}
            >
              复制链接
            </button>
          </div>
          {onOpenRoomHistory !== undefined ? (
            <div className="online-history-block">
              <span className="panel-note">本房战绩</span>
              <button
                type="button"
                className="secondary-btn compact-btn"
                data-testid="room-history-button"
                onClick={onOpenRoomHistory}
              >
                本房对局（{snapshot.handHistory?.length ?? 0}）
              </button>
            </div>
          ) : null}
          {copyNotice !== null ? (
            <p className="copy-status" role="status" data-testid="copy-status">
              {copyNotice}
            </p>
          ) : null}
          <p className="panel-note online-timeout-hint" data-testid="lobby-auto-dissolve-hint">
            房间 10 分钟内未开始对局会自动解散。
          </p>
        </section>
      ) : null}

      <div className="lobby-grid">
        <section className="lobby-panel nickname-panel" aria-labelledby="nickname-title">
          <h2 id="nickname-title">昵称</h2>
          <form className="nickname-form" onSubmit={handleNicknameSubmit}>
            <label className="field-label" htmlFor="nickname-input">
              {online === null ? '大厅昵称（本机记住）' : '房间昵称（仅大厅可改）'}
            </label>
            <div className="nickname-row">
              <input
                id="nickname-input"
                data-testid="nickname-input"
                className="text-input"
                type="text"
                value={nicknameDraft}
                autoComplete="off"
                maxLength={32}
                onChange={(event) => setNicknameDraft(event.target.value)}
              />
              <button
                type="submit"
                className="primary-btn"
                data-testid="nickname-save"
                disabled={busy || down}
              >
                保存昵称
              </button>
            </div>
          </form>
          <p className="panel-note">
            已打 {snapshot.round} 局 · 第 {nextRoundNumber} 局庄家：座位{' '}
            {snapshot.nextDealerSeat + 1}
          </p>
        </section>

        <section className="lobby-panel difficulty-panel" aria-labelledby="difficulty-title">
          <h2 id="difficulty-title">人机难度</h2>
          {hostLocked ? (
            <p className="panel-note">仅房主可调整人机难度、补入人机与开始对局。</p>
          ) : (
            <>
              <div className="difficulty-picker" role="group" aria-label="人机难度">
                {DIFFICULTIES.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={
                      difficulty === item ? 'segment-btn segment-btn--active' : 'segment-btn'
                    }
                    data-testid={`difficulty-${item}`}
                    aria-pressed={difficulty === item}
                    onClick={() => setDifficulty(item)}
                  >
                    {DIFFICULTY_LABELS[item]}
                  </button>
                ))}
              </div>
              <p className="panel-note">当前选择：{DIFFICULTY_LABELS[difficulty]}人机</p>
              <button
                type="button"
                className="secondary-btn fill-all-btn"
                data-testid="fill-bot-all"
                disabled={busy || down || emptySeats.length === 0}
                onClick={handleFillAll}
              >
                补满剩余人机（{DIFFICULTY_LABELS[difficulty]}）
              </button>
            </>
          )}
        </section>
      </div>

      {onSetRuleConfig !== undefined ? (
        <section
          className="lobby-panel rules-panel"
          data-testid="lobby-rules-panel"
          aria-labelledby="lobby-rules-title"
        >
          <div className="rules-panel-head">
            <h2 id="lobby-rules-title">规则变体</h2>
            <p className="panel-note">
              {hostLocked ? '仅房主可修改规则' : '仅大厅可修改 · 修改将应用于下一局'}
            </p>
          </div>
          {hostLocked ? (
            <p className="rule-readonly" data-testid="rule-readonly-label">
              当前规则：{formatRuleConfigLabel(snapshot.ruleConfig)}
            </p>
          ) : (
            <div className="rules-panel-controls">
              <div
                className="difficulty-picker rule-preset-picker"
                role="group"
                aria-label="起和门槛"
              >
                {RULE_PRESETS.map((preset) => {
                  const active = snapshot.ruleConfig.minFan === preset.minFan;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={active ? 'segment-btn segment-btn--active' : 'segment-btn'}
                      data-testid={`rule-preset-${preset.id}`}
                      aria-pressed={active}
                      disabled={busy || down}
                      onClick={() => {
                        playSound('click');
                        execute(() =>
                          onSetRuleConfig(
                            createRuleConfig(preset.id, {
                              allowRobbingKong: snapshot.ruleConfig.allowRobbingKong,
                            }),
                          ),
                        );
                      }}
                    >
                      {preset.name}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className={`secondary-btn rule-toggle-btn${
                  snapshot.ruleConfig.allowRobbingKong ? ' rule-toggle-btn--on' : ''
                }`}
                data-testid="rule-robbing-kong"
                aria-pressed={snapshot.ruleConfig.allowRobbingKong}
                disabled={busy || down}
                onClick={() => {
                  const presetId = getRulePresetId(snapshot.ruleConfig);
                  if (presetId === null) return;
                  playSound('click');
                  execute(() =>
                    onSetRuleConfig(
                      createRuleConfig(presetId, {
                        allowRobbingKong: !snapshot.ruleConfig.allowRobbingKong,
                      }),
                    ),
                  );
                }}
              >
                抢杠和：{snapshot.ruleConfig.allowRobbingKong ? '允许' : '不允许'}
              </button>
              <span className="rule-current-label panel-note" data-testid="rule-current-label">
                {formatRuleConfigLabel(snapshot.ruleConfig)}
              </span>
            </div>
          )}
        </section>
      ) : null}

      <section className="seats-section" aria-labelledby="seats-title">
        <div className="seats-heading">
          <h2 id="seats-title">座位</h2>
          <p className="panel-note">逻辑座位固定 1–4 号；门风按下一局庄家计算</p>
        </div>
        <div className="seats-grid">
          {SEAT_INDICES.map((seat) => {
            const occupant = snapshot.seats[seat];
            const isDealerNext = seat === snapshot.nextDealerSeat;
            const wind = getSeatWindLabel(snapshot.nextDealerSeat, seat);
            const isSelf = seat === humanSeat;
            const isHostSeat = seat === snapshot.hostSeat;
            return (
              <article
                key={seat}
                className={`seat-card seat-card--${occupant.kind}${isSelf ? ' seat-card--human' : ''}`}
                data-testid={`seat-${seat}`}
                data-seat={seat}
                data-occupant={occupant.kind}
              >
                <header className="seat-card-head">
                  <h3>座位 {seat + 1}</h3>
                  <div className="seat-badges">
                    <span className="wind-badge">{wind}</span>
                    {isDealerNext ? <span className="dealer-badge">下一局庄家</span> : null}
                  </div>
                </header>

                {occupant.kind === 'empty' ? (
                  <div className="seat-card-body">
                    <p className="seat-occupant">空座</p>
                    <div className="seat-actions">
                      <button
                        type="button"
                        className="primary-btn compact-btn"
                        data-testid={`seat-take-${seat}`}
                        disabled={busy || down}
                        onClick={() => execute(() => onSelectSeat(seat))}
                      >
                        坐到此处
                      </button>
                      {isHost ? (
                        <button
                          type="button"
                          className="secondary-btn compact-btn"
                          data-testid={`fill-bot-${seat}`}
                          disabled={busy || down}
                          onClick={() => execute(() => onFillBot(seat, difficulty))}
                        >
                          补入{DIFFICULTY_LABELS[difficulty]}人机
                        </button>
                      ) : (
                        <span className="panel-note">仅房主可补入人机</span>
                      )}
                    </div>
                  </div>
                ) : null}

                {occupant.kind === 'human' ? (
                  <div className="seat-card-body">
                    <p className="seat-occupant">
                      <span className="seat-name">{occupant.name}</span>
                      {isSelf ? <span className="seat-tag">我</span> : null}
                      {isHostSeat ? <span className="seat-tag">房主</span> : null}
                      {occupant.connected === false ? (
                        <span className="seat-tag seat-tag--offline">离线</span>
                      ) : null}
                    </p>
                    <p className="seat-detail">{isSelf ? '真人玩家 · 可点空座换座' : '真人玩家'}</p>
                    {online !== null && online.isHost && !isSelf && occupant.connected !== false ? (
                      <div className="seat-actions">
                        <button
                          type="button"
                          className="secondary-btn compact-btn"
                          data-testid={`transfer-host-${seat}`}
                          disabled={busy || down}
                          onClick={() => execute(() => online.onTransferHost(seat))}
                        >
                          转让房主
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {occupant.kind === 'bot' ? (
                  <div className="seat-card-body">
                    <p className="seat-occupant">
                      <span className="seat-name">{occupant.name}</span>
                      <span className="seat-tag">
                        人机 · {DIFFICULTY_LABELS[occupant.difficulty]}
                      </span>
                    </p>
                    {isHost ? (
                      <div className="seat-actions">
                        <label className="field-label" htmlFor={`bot-difficulty-${seat}`}>
                          难度
                        </label>
                        <select
                          id={`bot-difficulty-${seat}`}
                          data-testid={`bot-difficulty-${seat}`}
                          className="select-input"
                          value={occupant.difficulty}
                          disabled={busy || down}
                          onChange={(event) =>
                            execute(() =>
                              onSetBotDifficulty(seat, event.target.value as BotDifficulty),
                            )
                          }
                        >
                          <option value="easy">简单</option>
                          <option value="normal">普通</option>
                          <option value="hard">困难</option>
                        </select>
                        <button
                          type="button"
                          className="secondary-btn compact-btn"
                          data-testid={`clear-bot-${seat}`}
                          disabled={busy || down}
                          onClick={() => execute(() => onClearBot(seat))}
                        >
                          清空
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>

      <footer className="lobby-footer">
        <div className="start-area">
          <button
            type="button"
            className="primary-btn start-btn"
            data-testid="start-game"
            disabled={busy || down || !canStart || hostLocked}
            onClick={() => execute(() => onStartGame())}
          >
            开始对局
          </button>
          {hostLocked ? (
            <p className="start-hint" data-testid="start-hint">
              等待房主开始对局
            </p>
          ) : canStart ? (
            <p className="start-hint" data-testid="start-hint">
              4 个座位已坐满，可以开始
            </p>
          ) : (
            <p className="start-hint" data-testid="start-hint">
              还差 {emptySeats.length} 个座位，请补人机
            </p>
          )}
        </div>
        <p className="lobby-rules-note" data-testid="lobby-rules-note">
          {formatRuleSummary(snapshot.ruleConfig)}
        </p>
      </footer>
      <DissolveConfirm
        open={dissolveOpen}
        busy={dissolveBusy || busy}
        onCancel={() => setDissolveOpen(false)}
        onConfirm={handleDissolveConfirm}
      />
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
