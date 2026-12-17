import { useEffect, useRef } from 'react';
import { useFocusTrap } from './useFocusTrap';

interface RulesDialogProps {
  onClose: () => void;
}

const RULE_SECTIONS: ReadonlyArray<{ title: string; items: readonly string[] }> = [
  {
    title: '牌张与座位',
    items: [
      '使用 144 张牌：万/条/饼各 1–9 每种 4 张，风牌东南西北、箭牌中发白各 4 张，另加 8 张花牌（春、夏、秋、冬、梅、兰、竹、菊）。',
      '4 个逻辑座位（1–4 号），真人与人机可自由组合；房主可补入/清空人机并调整难度。',
      '首局庄家固定为座位 1，开局系统自动为庄家摸第 1 张牌并直接进入出牌阶段；每局轮庄，按座位顺序轮换。',
      '规则变体：房主可在大厅切换起和门槛（标准国标 8 番 / 休闲 4 番 / 无门槛 0 番）与抢杠和开关，修改应用于下一局；MCR 82 番番表、144 张含 8 花牌、底分 8、截胡与暗杠隐藏固定不变。',
    ],
  },
  {
    title: '行牌流程',
    items: [
      '庄家先出牌，之后按逆时针顺序轮流摸打；其他玩家可响应打出的牌进行吃、碰、杠或和。',
      '响应优先级：和 > 杠 > 碰 > 吃；响应超时 15 秒自动过。多家同时可和时按打牌者下家起的顺序截胡，仅一家和牌。',
      '花牌摸到后自动亮出并从牌墙尾部补牌，花牌不计入手牌/副露/弃牌，每张花牌计 1 番。',
      '暗杠对其他座位隐藏为 4 张背面，直到本局结算时公开；明杠、补杠按国标规则处理，默认补杠可被抢杠和（房主可在规则变体中关闭抢杠和）。',
    ],
  },
  {
    title: '和牌与计分',
    items: [
      '默认标准国标：和牌牌型需满足 8 番起和；房主可在大厅切换为休闲 4 番或无门槛 0 番预设，修改应用于下一局。',
      '花牌番数计入总番并参与起和门槛判断；番种始终采用 MCR 81 个番种 + 花牌 1 番，共 82 番，不提供其他番表。',
      '底分为 8（固定）：自摸时其余三家各付 8+番；点和/抢杠和由放炮/补杠者付 8+番，其余两家各付 8；抢杠和可由房主在大厅开关。',
      '流局（牌墙摸完无人和牌）时四家分数不变；分数累计显示在大厅与结算面板。',
    ],
  },
  {
    title: '操作方式',
    items: [
      '轮到你出牌时，先点选亮起的手牌，再点“出牌”；再次点击已选手牌可取消选择。',
      '可以吃、碰、杠、和时，牌桌下方会出现对应按钮；选择“过”则放弃本次响应，超时 15 秒也会自动过。',
      '键盘可用 Tab 移动焦点、Enter/空格操作按钮、Esc 关闭对话框；手机请横屏游玩，所有主要按钮均支持触控点击。',
      '大厅与牌桌顶栏均提供音效开关，可随时开启或关闭提示音；偏好会保存在本机。',
    ],
  },
  {
    title: '模式与本地数据',
    items: [
      '单机模式：1 名真人 + 3 名人机，人机分简单、普通、困难三档，可随时在大厅切换。',
      '好友联机：创建或输入 6 位房间码/分享链接加入，支持 2–4 名真人并按需补入人机；房主管理补人机、难度、开始与解散；断线后当前标签页 60 秒内可自动重连。房间保存在服务器内存中，服务器重启后失效。',
      '单机对局会自动保存到当前浏览器（IndexedDB），刷新或下次打开可继续；对局记录与回放也仅保存在本机，最多保留 50 条。',
      '清理浏览器站点数据会删除本地存档、记录与回放；换浏览器或设备不会同步。',
    ],
  },
  {
    title: '离线与安装',
    items: [
      '通过生产站点访问并加载完成后，支持的浏览器会把应用外壳与牌面缓存到本机，断网后仍可打开并游玩单机模式。',
      '好友联机需要联网；离线时联机请求会失败并给出提示，恢复网络后可重新操作。',
      '在浏览器菜单中选择“安装应用”或“添加到主屏幕”，可以像原生应用一样以横屏独立窗口启动。',
    ],
  },
];

export function RulesDialog({ onClose }: RulesDialogProps) {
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
        className="records-dialog rules-dialog"
        data-testid="rules-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rules-title"
        ref={dialogRef}
      >
        <header className="records-header">
          <div>
            <h2 id="rules-title">规则说明</h2>
            <p className="panel-note">标准国标麻将（MCR）· 144 张含 8 花牌 · 82 番</p>
          </div>
          <div className="records-header-actions">
            <button
              type="button"
              className="secondary-btn"
              data-testid="rules-close"
              ref={closeButtonRef}
              onClick={onClose}
            >
              关闭
            </button>
          </div>
        </header>
        <div className="rules-body" data-testid="rules-body">
          {RULE_SECTIONS.map((section) => (
            <section key={section.title} className="rules-section">
              <h3>{section.title}</h3>
              <ul>
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </section>
    </div>
  );
}
