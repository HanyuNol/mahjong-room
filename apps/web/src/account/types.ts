import type { OnlineHandRecord } from '@mahjong/protocol';

export interface AccountInfo {
  username: string;
  nickname: string;
  createdAt: string;
}

export interface CloudHandRecord extends OnlineHandRecord {
  id: number;
  roomCode: string;
  seat: 0 | 1 | 2 | 3;
}

export interface CloudRecordSummary {
  totalHands: number;
  wins: number;
  highestFan: number;
  netScore: number;
}

export interface CloudRecordPage {
  records: CloudHandRecord[];
  nextCursor: string | null;
  summary: CloudRecordSummary;
}

export type AccountServerErrorCode =
  | 'INVALID_REQUEST'
  | 'INVALID_USERNAME'
  | 'WEAK_PASSWORD'
  | 'USERNAME_TAKEN'
  | 'INVALID_CREDENTIALS'
  | 'UNAUTHENTICATED'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'NOT_FOUND';

export type AccountErrorCode = AccountServerErrorCode | 'NETWORK_ERROR';
