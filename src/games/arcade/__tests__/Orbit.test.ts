import { describe, expect, it } from 'vitest';
import { Orbit } from '../Orbit';

describe('Órbita', () => {
  it('keeps the ship on screen and stops at a pointer target', () => {
    const game = new Orbit();
    game.update(1, -1, null, false);
    expect(game.x).toBe(16);
    game.update(1, 0, 250, false);
    expect(game.x).toBe(250);
    game.update(1, 1, null, false);
    expect(game.x).toBe(344);
  });

  it('loses shield segments before lives and freezes after the final hit', () => {
    const game = new Orbit();
    const segments = game.shields.length;
    for (let i = 0; i < 300 && game.shields.length === segments; i++) {
      game.update(1 / 60, 0, null, false);
    }
    expect(game.shields.length).toBeLessThan(segments);
    expect(game.secondary).toBe(3);
    for (let i = 0; i < 3600 && !game.ended; i++) game.update(1 / 60, 0, null, false);
    expect(game.ended).toBe(true);
    expect(game.secondary).toBe(0);
    game.update(1, 1, null, true);
    expect(game.x).toBe(180);
    expect(game.score).toBe(0);
    expect(game.choices()).toEqual([]);
  });

  it('clears a wave using one local decision per turn and restores the shields', () => {
    const game = new Orbit();
    const segments = game.shields.length;
    let turn = -1;
    let target = 180;
    for (let i = 0; i < 3600 && game.level === 1 && !game.ended; i++) {
      if (game.turn !== turn) {
        turn = game.turn;
        target = game.choices().sort((a, b) => b.merit - a.merit)[0]!.target;
      }
      game.update(1 / 60, 0, target, true);
    }
    expect(game.level).toBe(2);
    expect(game.score).toBe(1800);
    expect(game.shields.length).toBe(segments);
    expect(game.secondary).toBeGreaterThan(0);
  });
});
