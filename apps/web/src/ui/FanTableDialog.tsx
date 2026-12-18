import { useEffect, useMemo } from 'react';
import { MCR_FAN_TABLE, type FanItem, type RuleConfig } from '@mahjong/core';
import { useFocusTrap } from './useFocusTrap';
import { formatRuleConfigLabel } from './viewModel';

interface FanTableDialogProps {
  ruleConfig: RuleConfig;
  onClose: () => void;
}

interface FanGroup {
  fan: number;
  items: FanItem[];
}

// eslint-disable-next-line react-refresh/only-export-components
export function groupFanTable(items: readonly FanItem[] = MCR_FAN_TABLE): FanGroup[] {
  const groups = new Map<number, FanItem[]>();
  for (const item of items) {
    const list = groups.get(item.fan) ?? [];
    list.push(item);
    groups.set(item.fan, list);
  }
  return [...groups.entries()]
    .map(([fan, groupItems]) => ({ fan, items: groupItems }))
    .sort((a, b) => b.fan - a.fan);
}

export function FanTableDialog({ ruleConfig, onClose }: FanTableDialogProps) {
  const dialogRef = useFocusTrap<HTMLElement>(true);
  const groups = useMemo(() => groupFanTable(), []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fan-table-backdrop"
      data-testid="fan-table-dialog"
      onMouseDown={(event) => {
        event.preventDefault();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="fan-table-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fan-table-title"
        ref={dialogRef}
      >
        <header className="fan-table-head">
          <div>
            <h2 id="fan-table-title">番型表</h2>
            <p className="fan-table-summary" data-testid="fan-table-summary">
              {formatRuleConfigLabel(ruleConfig)} · 底分 8 · 花牌每张 1 番
            </p>
          </div>
          <button
            type="button"
            className="secondary-btn compact-btn fan-table-close"
            data-testid="fan-table-close"
            onClick={onClose}
          >
            关闭
          </button>
        </header>
        <div className="fan-table-body">
          <p className="fan-table-total" data-testid="fan-table-total">
            国标番型共 <strong>{MCR_FAN_TABLE.length}</strong> 种 · 按番数分为{' '}
            <strong>{groups.length}</strong> 档 · 当前门槛 <strong>{ruleConfig.minFan} 番</strong>
          </p>
          <div className="fan-table-groups">
            {groups.map((group) => (
              <section
                key={group.fan}
                className="fan-table-group"
                data-testid={`fan-group-${group.fan}`}
                aria-label={`${group.fan} 番共 ${group.items.length} 种`}
              >
                <h3>
                  {group.fan} 番 <small>{group.items.length} 种</small>
                </h3>
                <ul>
                  {group.items.map((item) => (
                    <li key={item.id}>{item.name}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
