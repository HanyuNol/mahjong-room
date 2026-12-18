import type { Action } from '@mahjong/core';
import type { ActionButton } from './viewModel';

interface ActionBarProps {
  buttons: readonly ActionButton[];
  showDiscard: boolean;
  discardDisabled: boolean;
  onDiscard: () => void;
  onAction: (action: Action) => void;
  disabled: boolean;
  waitingText: string | null;
  highlightHu?: boolean;
}

export function ActionBar({
  buttons,
  showDiscard,
  discardDisabled,
  onDiscard,
  onAction,
  disabled,
  waitingText,
  highlightHu = false,
}: ActionBarProps) {
  if (waitingText !== null) {
    return (
      <div className="action-bar action-bar--waiting" data-testid="action-bar">
        <p className="action-wait" data-testid="action-wait" role="status" aria-live="polite">
          {waitingText}
        </p>
      </div>
    );
  }

  return (
    <div className="action-bar" data-testid="action-bar" role="group" aria-label="可用操作">
      {buttons.map((button) => (
        <button
          key={button.id}
          type="button"
          className={`action-btn action-btn--${button.kind}${button.isHu ? ' action-btn--hu' : ''}${highlightHu && button.isHu ? ' action-btn--hu-pulse' : ''}`}
          data-testid={button.testId}
          data-action-kind={button.kind}
          aria-label={button.ariaLabel}
          disabled={disabled}
          onClick={() => onAction(button.action)}
        >
          <span className="action-btn-label">{button.label}</span>
          {button.detail !== null ? (
            <span className="action-btn-detail">{button.detail}</span>
          ) : null}
        </button>
      ))}
      {showDiscard ? (
        <button
          type="button"
          className="action-btn action-btn--discard"
          data-testid="discard-button"
          disabled={disabled || discardDisabled}
          onClick={onDiscard}
        >
          出牌
        </button>
      ) : null}
      {buttons.length === 0 && !showDiscard ? (
        <p className="action-wait" role="status" aria-live="polite">
          等待操作
        </p>
      ) : null}
    </div>
  );
}
