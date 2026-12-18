import { schema, t, type SchemaType } from '@colyseus/schema';

export const SeatState = schema(
  {
    kind: t.string().default('empty'),
    name: t.string().default(''),
    connected: t.boolean().default(false),
    difficulty: t.string().default(''),
  },
  'SeatState',
);
export type SeatState = SchemaType<typeof SeatState>;

export const PrivateSeatView = schema(
  {
    seat: t.number().default(-1).view(),
    json: t.string().default('null').view(),
    reconnectToken: t.string().default('').view(),
  },
  'PrivateSeatView',
);
export type PrivateSeatView = SchemaType<typeof PrivateSeatView>;

export const MahjongRoomState = schema(
  {
    code: t.string().default(''),
    status: t.string().default('lobby'),
    hostSeat: t.number().default(-1),
    seats: t.array(SeatState),
    round: t.number().default(0),
    nextDealerSeat: t.number().default(0),
    ruleMinFan: t.number().default(8),
    ruleAllowRobbingKong: t.boolean().default(true),
    turnDeadlineAt: t.number().default(0),
    turnTimeoutMs: t.number().default(20000),
    handHistoryJson: t.string().default('[]'),
    revision: t.number().default(0),
    privateViews: t.array(PrivateSeatView),
  },
  'MahjongRoomState',
);
export type MahjongRoomState = SchemaType<typeof MahjongRoomState>;

export function createInitialRoomState(): MahjongRoomState {
  const state = new MahjongRoomState();
  for (let index = 0; index < 4; index += 1) {
    state.seats.push(new SeatState());
    state.privateViews.push(new PrivateSeatView());
  }
  return state;
}
