export const BOARD_COLS = 10;
export const BOARD_VISIBLE_ROWS = 20;
export const BOARD_HIDDEN_ROWS = 2;
export const BOARD_TOTAL_ROWS = BOARD_VISIBLE_ROWS + BOARD_HIDDEN_ROWS;
export const NEXT_QUEUE_SIZE = 3;
export const LINES_PER_LEVEL = 10;

export const PIECE_KINDS = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];
export type Rotation = 0 | 1 | 2 | 3;
export type Cell = PieceKind | null;
export type BoardGrid = readonly (readonly Cell[])[];

export interface GridPoint {
  readonly x: number;
  readonly y: number;
}

export interface ActivePiece {
  readonly kind: PieceKind;
  readonly rotation: Rotation;
  readonly x: number;
  readonly y: number;
}

export interface GameStats {
  readonly score: number;
  readonly bestScore: number;
  readonly level: number;
  readonly lines: number;
  readonly linesIntoLevel: number;
  readonly linesPerLevel: number;
  readonly combo: number;
  readonly maxCombo: number;
  readonly backToBack: boolean;
  readonly piecesPlaced: number;
  readonly elapsedMs: number;
}

export type GamePhase =
  | { readonly kind: 'menu' }
  | { readonly kind: 'playing' }
  | { readonly kind: 'paused' }
  | { readonly kind: 'confirm_restart'; readonly returnTo: 'playing' | 'paused' }
  | { readonly kind: 'gameover'; readonly isNewRecord: boolean };

export type GameAction =
  | 'moveLeft'
  | 'moveRight'
  | 'softDrop'
  | 'hardDrop'
  | 'rotateCW'
  | 'rotateCCW'
  | 'hold'
  | 'pause';

export type ClearKind = 'single' | 'double' | 'triple' | 'tetris';

export interface CalloutEvent {
  readonly id: number;
  readonly label: string;
  readonly accent: 'primary' | 'secondary' | 'tetris';
  readonly points: number;
}

export interface HudSnapshot {
  readonly phase: GamePhase;
  readonly stats: GameStats;
  readonly hold: PieceKind | null;
  readonly holdLocked: boolean;
  readonly nextQueue: readonly [PieceKind, PieceKind, PieceKind];
  readonly callout: CalloutEvent | null;
}

export interface RenderFrame {
  readonly grid: BoardGrid;
  readonly active: ActivePiece | null;
  readonly ghostY: number | null;
  readonly lockProgress: number;
  readonly phase: GamePhase['kind'];
  readonly pieceId: number;
}

export type EngineEvent =
  | { readonly kind: 'hud'; readonly snapshot: HudSnapshot }
  | { readonly kind: 'move' }
  | { readonly kind: 'rotate' }
  | { readonly kind: 'softDrop' }
  | { readonly kind: 'hardDrop'; readonly cells: readonly GridPoint[]; readonly piece: PieceKind; readonly distance: number }
  | { readonly kind: 'lock'; readonly cells: readonly GridPoint[]; readonly piece: PieceKind }
  | { readonly kind: 'lineClear'; readonly rows: readonly number[]; readonly clearKind: ClearKind; readonly combo: number; readonly backToBack: boolean; readonly points: number }
  | { readonly kind: 'levelUp'; readonly level: number }
  | { readonly kind: 'hold'; readonly piece: PieceKind }
  | { readonly kind: 'gameOver'; readonly isNewRecord: boolean; readonly score: number }
  | { readonly kind: 'start' };

export type EngineListener = (event: EngineEvent) => void;
