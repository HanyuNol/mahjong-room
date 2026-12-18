import type { RuleConfig } from '@mahjong/core';
import type { HandAdvice } from '@mahjong/ai';
import { formatRuleConfigShort, tileName } from './viewModel';

interface HandAssistantProps {
  advice: HandAdvice;
  ruleConfig: RuleConfig;
  onOpenFanTable: () => void;
}

export function HandAssistant({ advice, ruleConfig, onOpenFanTable }: HandAssistantProps) {
  const { canWinNow, tenpai, currentShanten, ukeire, waits, recommendedDiscard } = advice;
  const bestWaitFan = waits.reduce(
    (best, wait) => (wait.meetsMinFan ? Math.max(best, wait.fan) : best),
    0,
  );
  const statusText = canWinNow
    ? advice.winNowType === 'self_draw'
      ? '可胡牌！自摸'
      : '可胡牌！点和'
    : tenpai
      ? '听牌'
      : `${Math.max(0, currentShanten)} 向听`;

  return (
    <section
      className={`hand-assistant${canWinNow ? ' hand-assistant--win' : tenpai ? ' hand-assistant--tenpai' : ''}`}
      data-testid="hand-assistant"
      aria-label="手牌助手"
    >
      <div className="assistant-line assistant-line--primary">
        <span
          className="assistant-status"
          data-testid="assistant-status"
          role="status"
          aria-live="polite"
        >
          {statusText}
          {canWinNow && advice.winNowFan !== null ? ` · ${advice.winNowFan} 番` : ''}
        </span>

        {tenpai && waits.length > 0 ? (
          <span className="assistant-waits" data-testid="assistant-waits">
            <span className="assistant-label">胡</span>
            {waits.slice(0, 4).map((wait) => (
              <span
                key={wait.tile}
                className={`assistant-wait${wait.meetsMinFan ? '' : ' assistant-wait--unmet'}`}
                data-testid={`assistant-wait-${wait.tile}`}
                title={`${tileName(wait.tile)}：剩余 ${wait.remaining} 张，预计 ${wait.fan} 番${
                  wait.meetsMinFan ? '' : `（未达 ${advice.minFan} 番起和）`
                }`}
              >
                {tileName(wait.tile)}
                <small>
                  剩{wait.remaining}·{wait.fan}番{wait.meetsMinFan ? '' : '·未达'}
                </small>
              </span>
            ))}
            {waits.length > 4 ? <span className="assistant-more">等 {waits.length} 种</span> : null}
          </span>
        ) : !canWinNow ? (
          <span className="assistant-ukeire" data-testid="assistant-ukeire">
            进张 {ukeire} 张
          </span>
        ) : null}

        {recommendedDiscard !== null && !canWinNow ? (
          <span className="assistant-recommend" data-testid="assistant-recommend">
            <span className="assistant-label">推荐打</span>
            <strong>{tileName(recommendedDiscard.tile)}</strong>
            <small data-testid="assistant-recommend-detail">
              {recommendedDiscard.shanten === 0
                ? `听牌 · 胡 ${recommendedDiscard.waits.length} 种${
                    bestWaitFan > 0 ? ` · 最高 ${bestWaitFan} 番` : ''
                  }`
                : `向听 ${recommendedDiscard.shanten} · 进张 ${recommendedDiscard.ukeire} 张`}
            </small>
          </span>
        ) : null}
      </div>

      <div className="assistant-line assistant-line--meta">
        <span className="assistant-flowers" data-testid="assistant-flowers">
          花牌 {advice.flowerCount} 张 = {advice.flowerFan} 番
        </span>
        <span className="assistant-minfan" data-testid="assistant-min-fan">
          {formatRuleConfigShort(ruleConfig)} · {advice.minFan} 番起和
        </span>
        <button
          type="button"
          className="assistant-table-btn"
          data-testid="assistant-fan-table-button"
          onClick={onOpenFanTable}
        >
          番型表（{advice.fanTableTotal}）
        </button>
      </div>
    </section>
  );
}
