import type { RuleConfig } from './types';

export const RULE_PRESET_IDS = ['standard', 'casual', 'open'] as const;

export type RulePresetId = (typeof RULE_PRESET_IDS)[number];
export type RuleMinFan = 0 | 4 | 8;

export interface RulePresetDefinition {
  id: RulePresetId;
  name: string;
  description: string;
  minFan: RuleMinFan;
}

export const RULE_PRESETS: readonly RulePresetDefinition[] = [
  {
    id: 'standard',
    name: '标准国标',
    description: '8 番起和 · MCR 82 番 · 底分 8',
    minFan: 8,
  },
  {
    id: 'casual',
    name: '休闲 4 番',
    description: '4 番起和 · MCR 82 番 · 底分 8',
    minFan: 4,
  },
  {
    id: 'open',
    name: '无门槛',
    description: '0 番起和 · 牌型合法即可和 · 底分 8',
    minFan: 0,
  },
];

const RULE_CONFIG_KEYS = new Set(['minFan', 'allowMultipleWinners', 'allowRobbingKong']);

export function isRuleMinFan(value: unknown): value is RuleMinFan {
  return value === 0 || value === 4 || value === 8;
}

export function isValidRuleConfig(value: unknown): value is RuleConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== RULE_CONFIG_KEYS.size || keys.some((key) => !RULE_CONFIG_KEYS.has(key))) {
    return false;
  }
  return (
    isRuleMinFan(record.minFan) &&
    record.allowMultipleWinners === false &&
    typeof record.allowRobbingKong === 'boolean'
  );
}

export function getRulePresetDefinition(presetId: RulePresetId): RulePresetDefinition {
  const preset = RULE_PRESETS.find((item) => item.id === presetId);
  if (preset === undefined) {
    throw new RangeError(`不支持的规则预设：${String(presetId)}`);
  }
  return preset;
}

export function createRuleConfig(
  presetId: RulePresetId,
  options: { allowRobbingKong?: boolean } = {},
): RuleConfig {
  const preset = getRulePresetDefinition(presetId);
  return {
    minFan: preset.minFan,
    allowMultipleWinners: false,
    allowRobbingKong: options.allowRobbingKong ?? true,
  };
}

export function getRulePresetId(config: RuleConfig): RulePresetId | null {
  if (!isValidRuleConfig(config)) return null;
  const preset = RULE_PRESETS.find((item) => item.minFan === config.minFan);
  return preset?.id ?? null;
}

export function isStandardRuleConfig(config: RuleConfig): boolean {
  return (
    config.minFan === 8 && config.allowMultipleWinners === false && config.allowRobbingKong === true
  );
}

export function formatRuleConfig(config: RuleConfig): string {
  const preset = RULE_PRESETS.find((item) => item.minFan === config.minFan);
  const base =
    preset !== undefined
      ? `${preset.name} · ${preset.minFan} 番起和`
      : `未知规则 · ${config.minFan} 番起和`;
  return `${base} · ${config.allowRobbingKong ? '可抢杠和' : '不可抢杠和'}`;
}
