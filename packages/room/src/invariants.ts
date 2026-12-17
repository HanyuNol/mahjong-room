import { isValidRuleConfig } from '@mahjong/core';
import { isValidRoomCode, normalizeRoomCode } from './codes';
import { isValidName } from './names';
import type { RoomState } from './types';
import { SEAT_INDICES, isSeatIndex } from './util';

/**
 * 校验 RoomState 的领域不变量：房间码、4 座占用、房主合法性、昵称/id 唯一、
 * 阶段与 game/settlement 一致性、轮庄字段与规则配置基本类型。
 */
export function assertValidRoomState(state: RoomState): void {
  if (
    typeof state.code !== 'string' ||
    !isValidRoomCode(state.code) ||
    normalizeRoomCode(state.code) !== state.code
  ) {
    throw new Error('房间码不合法或未规范化');
  }
  if (!['lobby', 'playing', 'settled', 'closed'].includes(state.status)) {
    throw new Error(`未知房间状态：${String(state.status)}`);
  }
  if (!Array.isArray(state.seats) || state.seats.length !== 4) {
    throw new Error('房间必须固定有 4 个座位');
  }
  if (!isSeatIndex(state.nextDealerSeat)) {
    throw new Error('下一局庄家座位不合法');
  }
  if (!Number.isInteger(state.round) || state.round < 0) {
    throw new Error('局数必须为非负整数');
  }
  if (!isValidRuleConfig(state.ruleConfig)) {
    throw new Error('规则配置不合法');
  }

  const playerIds = new Set<string>();
  const humanNames = new Set<string>();
  const botIds = new Set<string>();
  let humanCount = 0;

  for (const seat of SEAT_INDICES) {
    const occupant = state.seats[seat];
    if (occupant.kind === 'empty') continue;
    if (occupant.kind === 'human') {
      if (typeof occupant.playerId !== 'string' || occupant.playerId.trim().length === 0) {
        throw new Error(`座位 ${seat} 的真人缺少 playerId`);
      }
      if (!isValidName(occupant.name)) {
        throw new Error(`座位 ${seat} 的真人昵称不合法`);
      }
      if (typeof occupant.connected !== 'boolean') {
        throw new Error(`座位 ${seat} 的真人连接状态不合法`);
      }
      if (playerIds.has(occupant.playerId)) {
        throw new Error(`真人 playerId 重复：${occupant.playerId}`);
      }
      if (humanNames.has(occupant.name)) {
        throw new Error(`真人昵称重复：${occupant.name}`);
      }
      playerIds.add(occupant.playerId);
      humanNames.add(occupant.name);
      humanCount += 1;
      continue;
    }
    if (occupant.kind === 'bot') {
      if (typeof occupant.botId !== 'string' || occupant.botId.trim().length === 0) {
        throw new Error(`座位 ${seat} 的人机缺少 botId`);
      }
      if (!isValidName(occupant.name)) {
        throw new Error(`座位 ${seat} 的人机昵称不合法`);
      }
      if (
        occupant.difficulty !== 'easy' &&
        occupant.difficulty !== 'normal' &&
        occupant.difficulty !== 'hard'
      ) {
        throw new Error(`座位 ${seat} 的人机难度不合法`);
      }
      if (botIds.has(occupant.botId)) {
        throw new Error(`人机 botId 重复：${occupant.botId}`);
      }
      botIds.add(occupant.botId);
      continue;
    }
    throw new Error(`座位 ${seat} 的占用状态未知`);
  }

  if (state.status === 'closed') {
    if (humanCount !== 0) {
      throw new Error('已关闭房间不应还有真人');
    }
    if (state.hostSeat !== null) {
      throw new Error('已关闭房间的 hostSeat 必须为 null');
    }
    if (state.game !== null) {
      throw new Error('已关闭房间不应保留 game');
    }
    return;
  }

  if (humanCount === 0) {
    throw new Error('未关闭的房间至少需要一名真人');
  }
  if (state.hostSeat === null || !isSeatIndex(state.hostSeat)) {
    throw new Error('未关闭房间必须有合法房主座位');
  }
  if (state.seats[state.hostSeat].kind !== 'human') {
    throw new Error('房主必须坐在真人座位');
  }

  if (state.status === 'lobby') {
    if (state.game !== null) {
      throw new Error('大厅阶段不应存在 game');
    }
    return;
  }

  if (state.game === null) {
    throw new Error(`${state.status} 阶段必须有 game`);
  }
  if (state.round < 1) {
    throw new Error('已开局房间的局数必须至少为 1');
  }
  if (state.status === 'playing') {
    if (state.seats.some((seat) => seat.kind === 'empty')) {
      throw new Error('playing 阶段四个座位必须全部坐满');
    }
    if (state.game.phase === 'ended' || state.game.settlement !== null) {
      throw new Error('playing 阶段的牌局不应已结束');
    }
    if (state.game.dealerSeat !== state.nextDealerSeat) {
      throw new Error('playing 阶段 nextDealerSeat 应与当前 game.dealerSeat 一致');
    }
    return;
  }
  if (state.game.phase !== 'ended' || state.game.settlement === null) {
    throw new Error('settled 阶段的牌局必须已结束并有 settlement');
  }
  if (state.nextDealerSeat !== state.game.settlement.nextDealerSeat) {
    throw new Error('settled 阶段 nextDealerSeat 应等于结算的 nextDealerSeat');
  }
}
