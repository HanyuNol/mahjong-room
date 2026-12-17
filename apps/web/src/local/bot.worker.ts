import { handleBotRequest, type BotRequest, type BotResponse } from '@mahjong/ai';

interface BotWorkerScope {
  onmessage: ((event: MessageEvent<BotRequest>) => void) | null;
  postMessage(message: BotResponse): void;
}

const scope = globalThis as unknown as BotWorkerScope;

scope.onmessage = (event) => {
  scope.postMessage(handleBotRequest(event.data));
};
