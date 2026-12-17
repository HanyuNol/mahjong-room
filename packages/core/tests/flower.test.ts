import { describe, expect, it } from 'vitest';
import {
  applyAction,
  assertValidGameState,
  createGame,
  createRuleConfig,
  DEFAULT_RULE_CONFIG,
  FLOWER_TILES,
  getLegalActions,
  getPlayerView,
  isFlowerTile,
  type FlowerTile,
  type GameState,
  type Tile,
} from '../src/index';
import { chiMeld, createTestState, gangMeld, tiles, type TestStateOptions } from './testUtils';

const JUNK_HAND = 'm1 m4 m7 p1 p4 p7 s1 s4 s7 z2 z3 z4 z5';

function makeDiscardState(): GameState {
  return createTestState({
    currentSeat: 0,
    hands: { 0: tiles(JUNK_HAND) },
    drawn: { 0: 'z1' },
  });
}

/** 从牌墙取出指定花牌，并把它们安排到摸牌头/补牌尾；返回补牌链最后摸到的普通牌。 */
function arrangeFlowers(
  state: GameState,
  headFlower: FlowerTile | null,
  tailFlowers: FlowerTile[],
): Tile {
  const removeFlower = (flower: FlowerTile): void => {
    const index = state.wall.indexOf(flower);
    if (index === -1) throw new Error(`牌墙缺少花牌 ${flower}`);
    state.wall.splice(index, 1);
  };
  if (headFlower !== null) removeFlower(headFlower);
  for (const flower of tailFlowers) removeFlower(flower);

  const normal = state.wall.pop();
  if (normal === undefined || isFlowerTile(normal)) {
    throw new Error('测试牌墙尾部应为普通牌');
  }
  if (headFlower !== null) state.wall.unshift(headFlower);
  state.wall.push(normal);
  for (let index = tailFlowers.length - 1; index >= 0; index -= 1) {
    state.wall.push(tailFlowers[index]!);
  }
  return normal;
}

describe('起手与牌墙补花', () => {
  it('标准牌局 144 张守恒、花牌不进入手牌与摸牌，起手花牌会被替换', () => {
    let totalInitialExposed = 0;
    for (let seed = 1; seed <= 20; seed += 1) {
      const game = createGame(DEFAULT_RULE_CONFIG, seed);
      const exposed = game.flowers.flat();
      totalInitialExposed += exposed.length;
      const wallFlowers = game.wall.filter((tile) => isFlowerTile(tile));
      expect([...wallFlowers, ...exposed].sort()).toEqual([...FLOWER_TILES].sort());
      expect(new Set(exposed).size).toBe(exposed.length);
      for (const seat of [0, 1, 2, 3] as const) {
        expect(game.hands[seat]).toHaveLength(13);
        expect(game.hands[seat].some((tile) => tile.startsWith('f'))).toBe(false);
        expect(game.flowers[seat]).toEqual(
          [...game.flowers[seat]].sort((a, b) => FLOWER_TILES.indexOf(a) - FLOWER_TILES.indexOf(b)),
        );
      }
      expect(game.drawnTiles[game.dealerSeat]).not.toBeNull();
      expect(game.drawnTiles[game.dealerSeat]?.startsWith('f')).toBe(false);
      expect(game.wall).toHaveLength(91 - exposed.length);
      expect(game.wall.length + 52 + 1 + exposed.length).toBe(144);
      expect(() => assertValidGameState(game)).not.toThrow();
    }
    expect(totalInitialExposed, '20 个种子中应有起手花牌被亮出并替换').toBeGreaterThan(0);
  });

  it('花牌对所有座位公开且 PlayerView 返回克隆', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles(JUNK_HAND) },
      drawn: { 0: 'm9' },
      flowers: { 0: ['f1'], 2: ['f5', 'f2'] },
    });
    const viewForSeat1 = getPlayerView(state, 1);
    expect(viewForSeat1.flowers).toEqual([['f1'], [], ['f2', 'f5'], []]);
    viewForSeat1.flowers[0]!.push('f8');
    expect(state.flowers[0]).toEqual(['f1']);
    expect(() => assertValidGameState(state)).not.toThrow();
  });

  it('摸牌头遇到花牌时亮出并从牌墙尾连续补牌，事件标明花牌公开与补牌来源', () => {
    const state = makeDiscardState();
    const expectedDrawn = arrangeFlowers(state, 'f1', ['f2', 'f3']);
    const wallBefore = state.wall.length;

    const result = applyAction(state, 0, { type: 'discard', tile: 'z1' });
    const after = result.state;

    expect(after.phase).toBe('discard');
    expect(after.currentSeat).toBe(1);
    expect(after.drawnTiles[1]).toBe(expectedDrawn);
    expect(after.drawSources[1]).toBe('flower');
    expect(after.flowers[1]).toEqual(['f1', 'f2', 'f3']);
    expect(after.wall).toHaveLength(wallBefore - 4);
    expect(result.events).toContainEqual({
      type: 'flowerExposed',
      seat: 1,
      tile: 'f1',
      visibleTo: 'public',
    });
    expect(result.events).toContainEqual({
      type: 'flowerExposed',
      seat: 1,
      tile: 'f2',
      visibleTo: 'public',
    });
    expect(result.events).toContainEqual({
      type: 'flowerExposed',
      seat: 1,
      tile: 'f3',
      visibleTo: 'public',
    });
    expect(result.events).toContainEqual({
      type: 'drawn',
      seat: 1,
      tile: expectedDrawn,
      source: 'flower',
      visibleTo: [1],
    });
    expect(
      result.events.some((event) => event.type === 'drawn' && String(event.tile) === 'f1'),
    ).toBe(false);
    expect(() => assertValidGameState(after)).not.toThrow();
  });

  it('杠后补牌遇到花牌时亮出并继续补牌，来源记 flower 且不再视为杠上补牌', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles('m5 m5 m5 m1 m2 m3 p1 p2 p3 s1 s2 s3 z1') },
      drawn: { 0: 'm5' },
    });
    const expectedDrawn = arrangeFlowers(state, null, ['f2', 'f6']);
    const wallBefore = state.wall.length;

    expect(getLegalActions(state, 0)).toContainEqual({
      type: 'selfGang',
      gangKind: 'concealed',
      tile: 'm5',
    });
    const result = applyAction(state, 0, {
      type: 'selfGang',
      gangKind: 'concealed',
      tile: 'm5',
    });
    const after = result.state;

    expect(after.phase).toBe('discard');
    expect(after.drawnTiles[0]).toBe(expectedDrawn);
    expect(after.drawSources[0]).toBe('flower');
    expect(after.flowers[0]).toEqual(['f2', 'f6']);
    expect(after.wall).toHaveLength(wallBefore - 3);
    expect(result.events).toContainEqual({
      type: 'drawn',
      seat: 0,
      tile: expectedDrawn,
      source: 'flower',
      visibleTo: [0],
    });
    expect(() => assertValidGameState(after)).not.toThrow();
  });

  it('普通杠后补牌未遇花牌时来源保持 kong', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles('m5 m5 m5 m1 m2 m3 p1 p2 p3 s1 s2 s3 z1') },
      drawn: { 0: 'm5' },
    });
    const expectedDrawn = state.wall[state.wall.length - 1]!;
    const result = applyAction(state, 0, {
      type: 'selfGang',
      gangKind: 'concealed',
      tile: 'm5',
    });
    expect(result.state.drawnTiles[0]).toBe(expectedDrawn);
    expect(result.state.drawSources[0]).toBe('kong');
    expect(result.state.flowers[0]).toEqual([]);
  });

  it('牌墙最后一张为花牌且无牌可补时按流局结束', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles(JUNK_HAND) },
      drawn: { 0: 'z1' },
      wall: ['f4'],
      exactWall: true,
    });
    const result = applyAction(state, 0, { type: 'discard', tile: 'z1' });
    const after = result.state;

    expect(after.phase).toBe('ended');
    expect(after.end).toEqual({ type: 'draw', reason: 'wall_exhausted' });
    expect(after.flowers[1]).toEqual(['f4']);
    expect(after.drawnTiles[1]).toBeNull();
    expect(after.wall).toEqual([]);
    expect(result.events).toContainEqual({
      type: 'flowerExposed',
      seat: 1,
      tile: 'f4',
      visibleTo: 'public',
    });
    expect(result.events.some((event) => event.type === 'handEnded')).toBe(true);
  });
});

describe('花牌计分与门槛', () => {
  it('补花后成和只计自摸、不计杠上开花（来源 flower）', () => {
    const state = createTestState({
      currentSeat: 0,
      hands: { 0: tiles('m1 m2 m3 m4 m5 m6 m7 m8 m9 m5') },
      drawn: { 0: 'm5' },
      drawSources: { 0: 'flower' },
      melds: { 0: [gangMeld('z1', 'concealed', null)] },
      wall: ['p9', 's9'],
    });
    expect(getLegalActions(state, 0)).toContainEqual({ type: 'selfHu' });
    const ended = applyAction(state, 0, { type: 'selfHu' }).state;
    const names = ended.settlement?.winner?.fanItems.map((item) => item.name) ?? [];
    expect(names).not.toContain('杠上开花');
    expect(names.length).toBeGreaterThan(0);
    expect(() => assertValidGameState(ended)).not.toThrow();
  });

  it('花牌分计入起和门槛、结算番数与 MCR 支付', () => {
    const DEAD_HAND = tiles('m4 m7 p4 p7 s1 s2 s3 s4 z2 z3 z4 z5 z6');
    const base: TestStateOptions = {
      currentSeat: 0,
      hands: {
        0: tiles('m4 m5 m6 p4 p5 p6 s1 s2 s3 z2 z3 z4 z5'),
        1: tiles('s4 s5 s6 z1'),
        2: DEAD_HAND,
        3: DEAD_HAND,
      },
      drawn: { 0: 'z1' },
      melds: {
        1: [
          chiMeld(['m1', 'm2', 'm3'], 'm3', 0),
          chiMeld(['p1', 'p2', 'p3'], 'p3', 0),
          chiMeld(['s7', 's8', 's9'], 's9', 0),
        ],
      },
      wall: ['m9'],
    };

    const withoutFlower = createTestState(base);
    withoutFlower.config = createRuleConfig('casual');
    const noClaim = applyAction(withoutFlower, 0, { type: 'discard', tile: 'z1' }).state;
    expect(noClaim.phase).toBe('discard');
    expect(noClaim.pendingClaims).toBeNull();

    const withFlower = createTestState({ ...base, flowers: { 1: ['f1'] } });
    withFlower.config = createRuleConfig('casual');
    const claim = applyAction(withFlower, 0, { type: 'discard', tile: 'z1' }).state;
    expect(claim.phase).toBe('claim');
    expect(claim.pendingClaims?.eligibleSeats).toEqual([1]);
    expect(getLegalActions(claim, 1)).toContainEqual({
      type: 'claim',
      claim: { kind: 'hu' },
    });

    const ended = applyAction(claim, 1, { type: 'claim', claim: { kind: 'hu' } }).state;
    expect(() => assertValidGameState(ended)).not.toThrow();
    const winner = ended.settlement?.winner;
    expect(winner?.totalFan).toBe(4);
    expect(winner?.fanItems.find((item) => item.name === '花牌')).toMatchObject({
      name: '花牌',
      fan: 1,
    });
    expect(ended.settlement?.scoreChanges).toEqual([-12, 28, -8, -8]);
  });
});
