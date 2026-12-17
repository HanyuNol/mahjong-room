import type { Action, PlayerView } from '@mahjong/core';
import type { BotRequest, BotResponse } from '@mahjong/ai';
import type { BotDifficulty } from '@mahjong/room';
import type { LocalBotRunner, LocalRoomSession, LocalStorageLike } from '../src/local';

export interface MemoryStorage extends LocalStorageLike {
  data: Map<string, string>;
}

export function createMemoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
  };
}

export async function waitFor(
  predicate: () => boolean,
  timeoutMs = 10000,
  message = '等待条件超时',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(message);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

export function firstLegalHumanAction(view: PlayerView): Action {
  const win = view.legalActions.find(
    (action) => action.type === 'selfHu' || (action.type === 'claim' && action.claim.kind === 'hu'),
  );
  if (win) return win;
  const pass = view.legalActions.find(
    (action) => action.type === 'claim' && action.claim.kind === 'pass',
  );
  if (pass) return pass;
  const discard = view.legalActions.find((action) => action.type === 'discard');
  if (discard) return discard;
  return view.legalActions[0]!;
}

export function fillAllBots(session: LocalRoomSession, difficulty: BotDifficulty = 'easy'): void {
  const snapshot = session.getSnapshot();
  snapshot.seats.forEach((seat, index) => {
    if (seat.kind === 'empty') {
      session.fillBot(index as 0 | 1 | 2 | 3, difficulty);
    }
  });
}

export async function playHandToSettled(
  session: LocalRoomSession,
  policy: (view: PlayerView) => Action = firstLegalHumanAction,
  timeoutMs = 15000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (session.getSnapshot().status !== 'settled') {
    const snapshot = session.getSnapshot();
    if (snapshot.status === 'playing' && snapshot.awaitingHuman) {
      const view = snapshot.playerView;
      if (view === null) throw new Error('awaitingHuman 时缺少 playerView');
      session.submitHumanAction(policy(view));
    }
    if (Date.now() > deadline) {
      throw new Error('牌局未在限定时间内结算');
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

export interface ScriptedRunner extends LocalBotRunner {
  requests: BotRequest[];
  timeouts: number[];
  disposed: boolean;
}

export function createScriptedRunner(
  handler: (request: BotRequest, iterator: number) => Promise<BotResponse> | BotResponse,
): ScriptedRunner {
  const runner: ScriptedRunner = {
    requests: [],
    timeouts: [],
    disposed: false,
    request(request, timeoutMs): Promise<BotResponse> {
      const iterator = runner.requests.length;
      runner.requests.push(request);
      runner.timeouts.push(timeoutMs);
      try {
        return Promise.resolve(handler(request, iterator));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('runner 异常'));
      }
    },
    dispose(): void {
      runner.disposed = true;
    },
  };
  return runner;
}
