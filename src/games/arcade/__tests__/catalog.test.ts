import { expect, it } from 'vitest';
import { parseRemoteCommand, parseRemoteHostState } from '../../../platform/remoteProtocol';
import { GAME_IDS } from '../../../platform/types';
import { GAME_REGISTRY } from '../../registry';

it('lets a remote controller select every playable game', () => {
  expect(GAME_REGISTRY.map(game => game.id)).toEqual(GAME_IDS);
  for (const gameId of GAME_IDS) {
    const command = { kind: 'select-game', gameId };
    expect(parseRemoteCommand(command)).toEqual(command);
  }
  expect(parseRemoteCommand({ kind: 'select-game', gameId: 'unknown' })).toBeNull();
});

it('preserves the zero return count before the first serve', () => {
  const state = {
    view: 'pong', phase: 'playing', score: 0, level: 0, secondaryLabel: 'CPU',
    secondaryValue: 0, aiEnabled: false, ballDocked: true,
  };
  expect(parseRemoteHostState(state)).toEqual(state);
  expect(parseRemoteHostState({ ...state, view: 'invaders' })?.level).toBe(1);
});
