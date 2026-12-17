import { useCallback, useSyncExternalStore } from 'react';

export interface SnapshotSource<TSnapshot> {
  getSnapshot(): TSnapshot;
  subscribe(listener: (snapshot: TSnapshot) => void): () => void;
}

/** 用 useSyncExternalStore 订阅房间快照；不复制状态，不轮询。 */
export function useRoomSnapshot<TSnapshot>(source: SnapshotSource<TSnapshot>): TSnapshot {
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source]);
  const getSnapshot = useCallback(() => source.getSnapshot(), [source]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
