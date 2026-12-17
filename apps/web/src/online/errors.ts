import type { ProtocolErrorCode } from '@mahjong/protocol';

export class OnlineCommandError extends Error {
  readonly code: ProtocolErrorCode;

  constructor(code: ProtocolErrorCode, message: string) {
    super(message);
    this.name = 'OnlineCommandError';
    this.code = code;
  }
}

function hasChinese(value: string): boolean {
  return /[\u4e00-\u9fff]/.test(value);
}

function extractChineseMessage(message: string): string | null {
  const match = message.match(/[\u4e00-\u9fff][\s\S]*/);
  if (match === null) return null;
  const trimmed = match[0].replace(/[\s"'）)）]+$/u, '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

function codeForChineseMessage(message: string): ProtocolErrorCode {
  if (message.includes('重连')) return 'RECONNECT_EXPIRED';
  if (message.includes('同名')) return 'NAME_TAKEN';
  if (message.includes('昵称')) return 'INVALID_NAME';
  if (message.includes('房间码')) return 'INVALID_ROOM_CODE';
  if (message.includes('房间已满') || message.includes('没有空座')) return 'ROOM_FULL';
  if (message.includes('无法加入') || message.includes('已开始') || message.includes('已结算')) {
    return 'ROOM_IN_PROGRESS';
  }
  if (message.includes('房间已关闭')) return 'ROOM_CLOSED';
  if (message.includes('协议版本')) return 'PROTOCOL_VERSION_MISMATCH';
  if (message.includes('房主')) return 'NOT_HOST';
  if (message.includes('座位')) return 'SEAT_TAKEN';
  return 'ILLEGAL_ACTION';
}

/** 把 Colyseus SDK 的连接/加入异常转成中文 OnlineCommandError。 */
export function mapJoinError(error: unknown): OnlineCommandError {
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  const chinese = extractChineseMessage(rawMessage);
  if (chinese !== null) {
    return new OnlineCommandError(codeForChineseMessage(chinese), chinese);
  }
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes('not found') ||
    lower.includes('no rooms') ||
    lower.includes('no available') ||
    lower.includes('匹配') ||
    lower.includes('does not exist')
  ) {
    return new OnlineCommandError('ROOM_NOT_FOUND', '房间不存在或已关闭');
  }
  if (lower.includes('full') || lower.includes('locked')) {
    return new OnlineCommandError('ROOM_FULL', '房间已满或已开始，无法加入');
  }
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return new OnlineCommandError('REQUEST_TIMEOUT', '连接服务器超时，请重试');
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network error') ||
    lower.includes('offline')
  ) {
    return new OnlineCommandError(
      'CONNECTION_ERROR',
      '无法连接服务器：当前离线或网络不可用，请检查网络后重试',
    );
  }
  if (hasChinese(rawMessage) && rawMessage.trim().length > 0) {
    return new OnlineCommandError('ILLEGAL_ACTION', rawMessage.trim());
  }
  return new OnlineCommandError(
    'CONNECTION_ERROR',
    rawMessage.trim().length > 0
      ? `连接服务器失败：${rawMessage.trim()}`
      : '连接服务器失败，请确认服务器已启动后重试',
  );
}

export function mapRequestError(error: unknown): OnlineCommandError {
  if (error instanceof OnlineCommandError) return error;
  const message = error instanceof Error ? error.message : String(error ?? '');
  const lower = message.toLowerCase();
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return new OnlineCommandError('REQUEST_TIMEOUT', '请求超时，请重试');
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network error') ||
    lower.includes('offline')
  ) {
    return new OnlineCommandError('CONNECTION_ERROR', '网络不可用，请检查网络后重试');
  }
  if (
    lower.includes('connection is not open') ||
    lower.includes('connection closed') ||
    lower.includes('room connection') ||
    lower.includes('has left') ||
    lower.includes('socket')
  ) {
    return new OnlineCommandError('CONNECTION_ERROR', '与房间的连接已断开');
  }
  const chinese = extractChineseMessage(message);
  if (chinese !== null) {
    return new OnlineCommandError(codeForChineseMessage(chinese), chinese);
  }
  return new OnlineCommandError(
    'CONNECTION_ERROR',
    message.trim().length > 0 ? message.trim() : '请求失败，请重试',
  );
}
