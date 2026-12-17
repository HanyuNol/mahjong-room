declare module 'gb-mahjong-js/lib/api/index.js' {
  export interface GbFanOccurrence {
    fanId: number;
    score: number;
    matchedPacks: number[];
  }

  export interface GbFanResult {
    isHu: boolean;
    totalFan: number;
    fanIds: number[];
    fans: GbFanOccurrence[];
    decomposition: unknown;
  }

  const api: {
    countFan(input: string, options?: Record<string, unknown>): GbFanResult;
  };

  export default api;
}

declare module 'gb-mahjong-js/lib/core/constants.js' {
  const constants: {
    FAN_NAME: Record<number, string>;
    FAN_SCORE: number[];
    FAN_HUAPAI: number;
    [key: string]: unknown;
  };
  export default constants;
}

declare module 'gb-mahjong-js/lib/test-data/generated-unit-test-cases.json' {
  const data: {
    fanCases: Array<{
      input: string;
      expectedNames: string[];
      altExpectedNames?: string[] | null;
    }>;
  };
  export default data;
}
