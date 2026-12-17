import { replayFileName, serializeReplayExport, type LocalReplayRecord } from '../local';

/** 触发浏览器下载回放 JSON（仅客户端/本地模式使用）。 */
export function downloadReplay(record: LocalReplayRecord): void {
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }
  const blob = new Blob([serializeReplayExport(record)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = replayFileName(record);
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
