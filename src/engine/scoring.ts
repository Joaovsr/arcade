import type { ClearKind } from './types';

const MIN_DROP_INTERVAL_MS = 45;

export function getDropIntervalMs(level: number): number {
  const effectiveLevel = Number.isFinite(level) ? Math.max(1, Math.floor(level)) : 1;
  const base = Math.max(0.05, 0.8 - (effectiveLevel - 1) * 0.007);
  const interval = Math.pow(base, effectiveLevel - 1) * 1000;
  return Math.max(MIN_DROP_INTERVAL_MS, Math.round(interval));
}

export interface LineClearScoreInput {
  readonly linesCleared: number;
  readonly level: number;
  readonly combo: number;
  readonly backToBack: boolean;
}

export interface LineClearScoreResult {
  readonly points: number;
  readonly clearKind: ClearKind;
  readonly nextBackToBack: boolean;
  readonly label: string;
}

export function calculateLineClearScore(args: LineClearScoreInput): LineClearScoreResult {
  const effectiveLevel = Number.isFinite(args.level) ? Math.max(1, Math.floor(args.level)) : 1;
  const effectiveCombo = Number.isFinite(args.combo) ? Math.max(0, Math.floor(args.combo)) : 0;

  let clearKind: ClearKind;
  let basePoints: number;
  let baseLabel: string;

  if (args.linesCleared >= 4) {
    clearKind = 'tetris';
    basePoints = 800;
    baseLabel = 'TETRIS';
  } else if (args.linesCleared === 3) {
    clearKind = 'triple';
    basePoints = 500;
    baseLabel = 'TRIPLE';
  } else if (args.linesCleared === 2) {
    clearKind = 'double';
    basePoints = 300;
    baseLabel = 'DOUBLE';
  } else {
    clearKind = 'single';
    basePoints = 100;
    baseLabel = 'SINGLE';
  }

  const isTetris = clearKind === 'tetris';
  const isBackToBackBonus = isTetris && args.backToBack;
  const scaledBase = basePoints * effectiveLevel;
  const clearPoints = isBackToBackBonus ? Math.round(scaledBase * 1.5) : scaledBase;
  const comboBonus = effectiveCombo > 0 ? 50 * effectiveCombo * effectiveLevel : 0;

  return {
    points: clearPoints + comboBonus,
    clearKind,
    nextBackToBack: isTetris,
    label: isBackToBackBonus ? 'B2B TETRIS' : baseLabel,
  };
}
