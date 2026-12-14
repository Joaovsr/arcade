import { describe, expect, it } from 'vitest';
import { Fusion } from '../Fusion';

describe('Fusão 2048', () => {
  it('preserves the board, preview and streak on a blocked swipe', () => {
    const game = new Fusion(() => 0);
    expect(game.move('left')).toBe(true);
    expect(game.cells.slice(0, 4)).toEqual([4, 2, 0, 0]);
    expect(game.move('left')).toBe(false);
    expect(game).toMatchObject({ next: 2, turn: 1, combo: 1, score: 4 });
    expect(game.choices().map(choice => choice.target).sort()).toEqual(['down', 'right']);
  });

  it('merges each tile only once and awards a multiplier on consecutive merges', () => {
    const game = new Fusion(() => 0.99);
    game.cells = [2, 2, 2, 2, ...Array(12).fill(0)];
    expect(game.next).toBe(4);
    game.move('left');
    expect(game.cells.slice(0, 4)).toEqual([4, 4, 0, 0]);
    expect(game.cells[15]).toBe(4);
    expect(game.score).toBe(8);
    game.move('right');
    expect(game).toMatchObject({ combo: 2, score: 24, level: 8 });
    game.move('up');
    expect(game.combo).toBe(0);
  });

  it('ends on the last empty space only if no adjacent pair can merge', () => {
    const game = new Fusion(() => 0);
    game.cells = [4, 8, 4, 4, 8, 4, 8, 4, 4, 8, 4, 8, 8, 4, 8, 4];
    game.move('left');
    expect(game.ended).toBe(false);
    game.cells = [4, 8, 2, 2, 8, 4, 8, 4, 4, 8, 4, 8, 8, 4, 8, 4];
    game.move('left');
    expect(game.ended).toBe(true);
    expect(game.won).toBe(false);
    expect(game.choices()).toEqual([]);
  });

  it('prioritizes a winning move and stops at 2048', () => {
    const game = new Fusion(() => 0);
    game.cells[0] = game.cells[4] = 1024;
    const best = game.choices().sort((a, b) => b.merit - a.merit)[0]!;
    game.move(best.target);
    expect(game).toMatchObject({ won: true, ended: true, level: 2048 });
    expect(game.move('left')).toBe(false);
    expect(game.turn).toBe(1);
  });

  it('can play a full seeded game from the opening pair to 2048', () => {
    let seed = 1;
    const game = new Fusion(() => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    });
    for (let i = 0; i < 2000 && !game.ended; i++) {
      const best = game.choices().sort((a, b) => b.merit - a.merit)[0]!;
      if (!game.move(best.target)) throw new Error('IA escolheu uma jogada bloqueada');
    }
    expect(game.won).toBe(true);
  });
});
