import { describe, expect, it } from 'vitest';
import { Rally } from '../Rally';

describe('Rali Neon', () => {
  it('waits for a serve, limits paddle travel and offers no actions in flight toward the CPU', () => {
    const game = new Rally();
    game.update(2, -1, null, false);
    expect(game.x).toBeGreaterThan(0);
    expect(game.x).toBeLessThan(90);
    expect(game.docked).toBe(true);
    const serve = game.turn;
    game.update(1 / 60, 0, null, true);
    expect(game.docked).toBe(false);
    expect(game.choices()).toEqual([]);
    expect(game.turn).toBe(serve);
  });

  it.each([[0, 1], [2.7, 2]] as const)('counts the gate bonus on a missed return after waiting %ss', (wait, points) => {
    const game = new Rally();
    game.update(wait, 0, null, false);
    game.update(1 / 60, 0, null, true);
    for (let i = 0; i < 80 && !game.docked; i++) {
      const landing = game.choices()[0]?.target ?? 180;
      game.update(0.1, 0, landing > 180 ? 0 : 360, false);
    }
    expect(game.secondary).toBe(points);
    expect(game.docked).toBe(true);
  });

  it('plays through a match with one local decision per turn and stops at nine', () => {
    const game = new Rally();
    let turn = -1;
    let target = 0;
    let returned = false;
    for (let frame = 0; frame < 60 * 240 && !game.ended; frame++) {
      if (turn !== game.turn) {
        turn = game.turn;
        target = game.choices().sort((a, b) => b.merit - a.merit)[0]!.target;
      }
      game.update(1 / 60, 0, target, true);
      if (game.level >= 2) returned = true;
    }
    expect(returned).toBe(true);
    expect(game.score).toBe(9);
    expect(game.won).toBe(true);
    expect(game.ended).toBe(true);
    expect(game.choices()).toEqual([]);
    const result = [game.score, game.secondary, game.turn];
    game.update(10, 1, null, true);
    expect([game.score, game.secondary, game.turn]).toEqual(result);
  });
});
