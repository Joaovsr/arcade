import type { GameId, GameMeta } from '../platform/types';
import { BOARD_COLS, BOARD_VISIBLE_ROWS } from '../engine/types';
import { SNAKE_COLS, SNAKE_ROWS } from './snake/types';

export const GAME_REGISTRY: readonly GameMeta[] = [
  {
    id: 'tetris',
    name: 'Tetris',
    wordmark: 'TETRIS',
    tagline: 'Empilhamento de precisão com rotação SRS, 7-bag e agente IA em tempo real.',
    boardCols: BOARD_COLS,
    boardRows: BOARD_VISIBLE_ROWS,
    gridLabel: '10×20',
    aiCapability: 'IA peça a peça',
    accentColor: '#A78BFA',
  },
  {
    id: 'snake',
    name: 'Snake',
    wordmark: 'SNAKE',
    tagline: 'Velocidade progressiva em grade 18×18 com planejamento de rotas completas por IA.',
    boardCols: SNAKE_COLS,
    boardRows: SNAKE_ROWS,
    gridLabel: '18×18',
    aiCapability: 'IA por rota completa',
    accentColor: '#22D3EE',
  },
  {
    id: 'breakout',
    name: 'Breakout',
    wordmark: 'BREAKOUT',
    tagline: 'Quebrador de tijolos com física de ângulos, fases e mira preditiva por IA.',
    boardCols: 12,
    boardRows: 16,
    gridLabel: 'Arcade',
    aiCapability: 'IA por trajetória',
    accentColor: '#F59E0B',
  },
  {
    id: 'pong',
    levelLabel: 'Rebotes',
    name: 'Rali Neon',
    wordmark: 'RALI NEON',
    boardCols: 12,
    boardRows: 16,
    aiCapability: 'IA por devolução',
    tagline: 'Enfrente uma IA adaptativa e atravesse o portal para dobrar os pontos.',
    gridLabel: '1v1',
    accentColor: '#22D3EE',
  },
  {
    id: '2048',
    levelLabel: 'Maior',
    name: 'Fusão 2048',
    wordmark: 'FUSÃO 2048',
    boardCols: 12,
    boardRows: 12,
    aiCapability: 'IA por movimento',
    tagline: 'Combine peças iguais e encadeie fusões até chegar a 2048.',
    gridLabel: '4×4',
    accentColor: '#34D399',
  },
  {
    id: 'invaders',
    levelLabel: 'Onda',
    name: 'Órbita',
    wordmark: 'ÓRBITA',
    boardCols: 12,
    boardRows: 16,
    aiCapability: 'IA por alvo',
    tagline: 'Defenda a órbita contra ondas de drones com escudos destrutíveis.',
    gridLabel: 'Ondas',
    accentColor: '#F472B6',
  },
];

export function getGameMeta(id: GameId): GameMeta {
  return GAME_REGISTRY.find((game) => game.id === id) ?? GAME_REGISTRY[0]!;
}
