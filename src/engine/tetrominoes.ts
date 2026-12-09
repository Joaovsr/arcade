import type { GridPoint, PieceKind, Rotation } from './types';

export interface PiecePalette {
  readonly fill: string;
  readonly light: string;
  readonly dark: string;
  readonly glow: string;
}

export const PIECE_PALETTE: Readonly<Record<PieceKind, PiecePalette>> = {
  I: {
    fill: '#22D3EE',
    light: '#67E8F9',
    dark: '#0E7490',
    glow: 'rgba(34, 211, 238, 0.35)',
  },
  O: {
    fill: '#FACC15',
    light: '#FEF08A',
    dark: '#A16207',
    glow: 'rgba(250, 204, 21, 0.32)',
  },
  T: {
    fill: '#A78BFA',
    light: '#DDD6FE',
    dark: '#6D28D9',
    glow: 'rgba(167, 139, 250, 0.38)',
  },
  S: {
    fill: '#4ADE80',
    light: '#BBF7D0',
    dark: '#15803D',
    glow: 'rgba(74, 222, 128, 0.32)',
  },
  Z: {
    fill: '#F87171',
    light: '#FECACA',
    dark: '#B91C1C',
    glow: 'rgba(248, 113, 113, 0.34)',
  },
  J: {
    fill: '#60A5FA',
    light: '#BFDBFE',
    dark: '#1D4ED8',
    glow: 'rgba(96, 165, 250, 0.34)',
  },
  L: {
    fill: '#FB923C',
    light: '#FED7AA',
    dark: '#C2410C',
    glow: 'rgba(251, 146, 60, 0.34)',
  },
};

type RotationTable = readonly [
  readonly GridPoint[],
  readonly GridPoint[],
  readonly GridPoint[],
  readonly GridPoint[],
];

export const PIECE_SHAPES: Readonly<Record<PieceKind, RotationTable>> = {
  I: [
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }],
    [{ x: 2, y: 0 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 2, y: 3 }],
    [{ x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 1, y: 3 }],
  ],
  O: [
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
  ],
  T: [
    [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }],
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }],
    [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }],
  ],
  S: [
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }],
    [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }],
    [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }],
  ],
  Z: [
    [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }],
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }],
    [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 2 }],
  ],
  J: [
    [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }],
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }],
  ],
  L: [
    [{ x: 2, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }],
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 0, y: 2 }],
    [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }],
  ],
};

type TransitionKey = `${Rotation}>${Rotation}`;

const JLSTZ_WALL_KICKS: Readonly<Record<TransitionKey, readonly GridPoint[]>> = {
  '0>1': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -1, y: -1 }, { x: 0, y: 2 }, { x: -1, y: 2 }],
  '1>0': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: -2 }, { x: 1, y: -2 }],
  '1>2': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: -2 }, { x: 1, y: -2 }],
  '2>1': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -1, y: -1 }, { x: 0, y: 2 }, { x: -1, y: 2 }],
  '2>3': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: -1 }, { x: 0, y: 2 }, { x: 1, y: 2 }],
  '3>2': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -1, y: 1 }, { x: 0, y: -2 }, { x: -1, y: -2 }],
  '3>0': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -1, y: 1 }, { x: 0, y: -2 }, { x: -1, y: -2 }],
  '0>3': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: -1 }, { x: 0, y: 2 }, { x: 1, y: 2 }],
  '0>0': [{ x: 0, y: 0 }],
  '1>1': [{ x: 0, y: 0 }],
  '2>2': [{ x: 0, y: 0 }],
  '3>3': [{ x: 0, y: 0 }],
  '0>2': [{ x: 0, y: 0 }],
  '2>0': [{ x: 0, y: 0 }],
  '1>3': [{ x: 0, y: 0 }],
  '3>1': [{ x: 0, y: 0 }],
};

const I_WALL_KICKS: Readonly<Record<TransitionKey, readonly GridPoint[]>> = {
  '0>1': [{ x: 0, y: 0 }, { x: -2, y: 0 }, { x: 1, y: 0 }, { x: -2, y: 1 }, { x: 1, y: -2 }],
  '1>0': [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: -1, y: 0 }, { x: 2, y: -1 }, { x: -1, y: 2 }],
  '1>2': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: 2, y: 0 }, { x: -1, y: -2 }, { x: 2, y: 1 }],
  '2>1': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: -2, y: 0 }, { x: 1, y: 2 }, { x: -2, y: -1 }],
  '2>3': [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: -1, y: 0 }, { x: 2, y: -1 }, { x: -1, y: 2 }],
  '3>2': [{ x: 0, y: 0 }, { x: -2, y: 0 }, { x: 1, y: 0 }, { x: -2, y: 1 }, { x: 1, y: -2 }],
  '3>0': [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: -2, y: 0 }, { x: 1, y: 2 }, { x: -2, y: -1 }],
  '0>3': [{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: 2, y: 0 }, { x: -1, y: -2 }, { x: 2, y: 1 }],
  '0>0': [{ x: 0, y: 0 }],
  '1>1': [{ x: 0, y: 0 }],
  '2>2': [{ x: 0, y: 0 }],
  '3>3': [{ x: 0, y: 0 }],
  '0>2': [{ x: 0, y: 0 }],
  '2>0': [{ x: 0, y: 0 }],
  '1>3': [{ x: 0, y: 0 }],
  '3>1': [{ x: 0, y: 0 }],
};

export function getPieceCells(kind: PieceKind, rotation: Rotation): readonly GridPoint[] {
  return PIECE_SHAPES[kind][rotation];
}

export function getWallKicks(
  kind: PieceKind,
  from: Rotation,
  to: Rotation,
): readonly GridPoint[] {
  if (kind === 'O') {
    return [{ x: 0, y: 0 }];
  }
  const key: TransitionKey = `${from}>${to}`;
  return kind === 'I' ? I_WALL_KICKS[key] : JLSTZ_WALL_KICKS[key];
}

export function getSpawnPosition(kind: PieceKind): GridPoint {
  return { x: 3, y: kind === 'I' ? 1 : 2 };
}
