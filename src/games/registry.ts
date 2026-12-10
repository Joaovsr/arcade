import type { GameId, GameMeta } from '../platform/types';
import { BOARD_COLS, BOARD_VISIBLE_ROWS } from '../engine/types';
import { SNAKE_COLS, SNAKE_ROWS } from './snake/types';

export const GAME_REGISTRY: readonly GameMeta[] = [
  {
    id: 'tetris',
    name: 'Tetris',
    wordmark: 'TETRIS',
    tagline: 'Precisão clássica em uma grade minimalista.',
    boardCols: BOARD_COLS,
    boardRows: BOARD_VISIBLE_ROWS,
  },
  {
    id: 'snake',
    name: 'Snake',
    wordmark: 'SNAKE',
    tagline: 'Velocidade progressiva e controle cirúrgico em 18×18.',
    boardCols: SNAKE_COLS,
    boardRows: SNAKE_ROWS,
  },
];

export function getGameMeta(id: GameId): GameMeta {
  return GAME_REGISTRY.find((game) => game.id === id) ?? GAME_REGISTRY[0]!;
}
