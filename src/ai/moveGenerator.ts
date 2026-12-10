import { getPieceCells, getSpawnPosition } from '../engine/tetrominoes';
import {
  BOARD_COLS,
  BOARD_HIDDEN_ROWS,
  BOARD_TOTAL_ROWS,
  BOARD_VISIBLE_ROWS,
  type ActivePiece,
  type BoardGrid,
  type Cell,
  type GameAction,
  type GridPoint,
  type PieceKind,
  type Rotation,
} from '../engine/types';
import type { AiBoardContext, CandidateMove } from './types';

const ROTATION_ORDER: readonly Rotation[] = [0, 1, 3, 2];
const MAX_CANDIDATES = 24;
const MIN_HOLD_SLOTS = 6;
const MIN_LINE_CLEAR_SLOTS = 4;
const LINE_CLEAR_REWARDS: readonly number[] = [0, 2.4, 5.4, 9.6, 18.0];

interface RawCandidate {
  readonly useHold: boolean;
  readonly piece: PieceKind;
  readonly rotation: Rotation;
  readonly targetX: number;
  readonly landingY: number;
  readonly linesCleared: number;
  readonly holesDelta: number;
  readonly totalHoles: number;
  readonly maxHeight: number;
  readonly aggregateHeight: number;
  readonly bumpiness: number;
  readonly heuristicScore: number;
}

interface BoardMetrics {
  readonly totalHoles: number;
  readonly maxHeight: number;
  readonly aggregateHeight: number;
  readonly bumpiness: number;
}

export function formatBoardAscii(grid: BoardGrid): string {
  const lines: string[] = [];
  for (let rowIndex = 0; rowIndex < BOARD_VISIBLE_ROWS; rowIndex += 1) {
    const row = grid[rowIndex];
    let rowText = '';
    for (let col = 0; col < BOARD_COLS; col += 1) {
      const cell = row?.[col];
      rowText += cell !== null && cell !== undefined ? '#' : '.';
    }
    lines.push(`${String(rowIndex).padStart(2, '0')}:${rowText}`);
  }
  return lines.join('\n');
}

function measureBoard(grid: BoardGrid): BoardMetrics {
  const heights: number[] = Array.from<number>({ length: BOARD_COLS }).fill(0);
  let totalHoles = 0;

  for (let col = 0; col < BOARD_COLS; col += 1) {
    let topOccupiedRow = -1;
    for (let rowIndex = 0; rowIndex < BOARD_VISIBLE_ROWS; rowIndex += 1) {
      const cell = grid[rowIndex]?.[col];
      if (cell !== null && cell !== undefined) {
        topOccupiedRow = rowIndex;
        break;
      }
    }

    if (topOccupiedRow !== -1) {
      heights[col] = BOARD_VISIBLE_ROWS - topOccupiedRow;
      for (let rowIndex = topOccupiedRow + 1; rowIndex < BOARD_VISIBLE_ROWS; rowIndex += 1) {
        const cell = grid[rowIndex]?.[col];
        if (cell === null || cell === undefined) {
          totalHoles += 1;
        }
      }
    }
  }

  let maxHeight = 0;
  let aggregateHeight = 0;
  let bumpiness = 0;

  for (let col = 0; col < BOARD_COLS; col += 1) {
    const height = heights[col] ?? 0;
    aggregateHeight += height;
    if (height > maxHeight) {
      maxHeight = height;
    }
    if (col > 0) {
      const prevHeight = heights[col - 1] ?? 0;
      bumpiness += Math.abs(height - prevHeight);
    }
  }

  return {
    totalHoles,
    maxHeight,
    aggregateHeight,
    bumpiness,
  };
}

function canPlaceVisible(
  grid: BoardGrid,
  cells: readonly GridPoint[],
  x: number,
  y: number,
): boolean {
  for (const cell of cells) {
    const cx = x + cell.x;
    const cy = y + cell.y;
    if (cx < 0 || cx >= BOARD_COLS || cy < -BOARD_HIDDEN_ROWS || cy >= BOARD_VISIBLE_ROWS) {
      return false;
    }
    if (cy >= 0) {
      const occupied = grid[cy]?.[cx];
      if (occupied !== null && occupied !== undefined) {
        return false;
      }
    }
  }
  return true;
}

function createEmptyRow(): Cell[] {
  return Array.from<Cell>({ length: BOARD_COLS }).fill(null);
}

function simulatePlacement(
  grid: BoardGrid,
  piece: PieceKind,
  cells: readonly GridPoint[],
  targetX: number,
  landingY: number,
): { readonly board: BoardGrid; readonly linesCleared: number } {
  const fullBoard: Cell[][] = [];
  for (let row = 0; row < BOARD_HIDDEN_ROWS; row += 1) {
    fullBoard.push(createEmptyRow());
  }
  for (let row = 0; row < BOARD_VISIBLE_ROWS; row += 1) {
    const sourceRow = grid[row];
    const clonedRow: Cell[] = Array.from({ length: BOARD_COLS }, (_, col): Cell => {
      const cell = sourceRow?.[col];
      return cell ?? null;
    });
    fullBoard.push(clonedRow);
  }

  for (const cell of cells) {
    const boardX = targetX + cell.x;
    const boardY = landingY + cell.y + BOARD_HIDDEN_ROWS;
    const targetRow = fullBoard[boardY];
    if (targetRow !== undefined && boardX >= 0 && boardX < BOARD_COLS) {
      targetRow[boardX] = piece;
    }
  }

  const remainingRows: Cell[][] = [];
  let linesCleared = 0;
  for (let row = 0; row < BOARD_TOTAL_ROWS; row += 1) {
    const currentRow = fullBoard[row];
    if (currentRow !== undefined && currentRow.every((cell) => cell !== null)) {
      linesCleared += 1;
    } else if (currentRow !== undefined) {
      remainingRows.push(currentRow);
    }
  }

  const freshRows = Array.from({ length: linesCleared }, () => createEmptyRow());
  const nextFullBoard = [...freshRows, ...remainingRows];
  return {
    board: nextFullBoard.slice(BOARD_HIDDEN_ROWS),
    linesCleared,
  };
}

function computeHeuristicScore(params: {
  readonly linesCleared: number;
  readonly holesDelta: number;
  readonly totalHoles: number;
  readonly maxHeight: number;
  readonly aggregateHeight: number;
  readonly bumpiness: number;
  readonly landingY: number;
  readonly useHold: boolean;
}): number {
  const lineReward =
    LINE_CLEAR_REWARDS[params.linesCleared] ?? params.linesCleared * 4.5;
  const dangerPenalty = params.maxHeight >= 13 ? (params.maxHeight - 12) * 0.85 : 0;
  const landingHeight = Math.max(0, BOARD_VISIBLE_ROWS - params.landingY);
  const holdBias = params.useHold ? -0.05 : 0;

  const rawScore =
    lineReward -
    params.aggregateHeight * 0.51 -
    params.totalHoles * 3.6 -
    params.holesDelta * 4.2 -
    params.bumpiness * 0.28 -
    params.maxHeight * 0.35 -
    dangerPenalty -
    landingHeight * 0.12 +
    holdBias;

  return Math.round(rawScore * 100) / 100;
}

function buildPlacementKey(
  cells: readonly GridPoint[],
  targetX: number,
  landingY: number,
): string {
  return cells
    .map((cell) => `${targetX + cell.x},${landingY + cell.y}`)
    .sort()
    .join('|');
}

function generateForPiece(
  grid: BoardGrid,
  piece: PieceKind,
  useHold: boolean,
  holesBefore: number,
): RawCandidate[] {
  const seenPlacements = new Set<string>();
  const results: RawCandidate[] = [];

  for (const rotation of ROTATION_ORDER) {
    const cells = getPieceCells(piece, rotation);
    let minCellX = Infinity;
    let maxCellX = -Infinity;
    let minCellY = Infinity;
    for (const cell of cells) {
      if (cell.x < minCellX) minCellX = cell.x;
      if (cell.x > maxCellX) maxCellX = cell.x;
      if (cell.y < minCellY) minCellY = cell.y;
    }

    const minTargetX = -minCellX;
    const maxTargetX = BOARD_COLS - 1 - maxCellX;
    const startY = -BOARD_HIDDEN_ROWS - minCellY;

    for (let targetX = minTargetX; targetX <= maxTargetX; targetX += 1) {
      if (!canPlaceVisible(grid, cells, targetX, startY)) {
        continue;
      }

      let landingY = startY;
      while (canPlaceVisible(grid, cells, targetX, landingY + 1)) {
        landingY += 1;
      }

      const hasVisibleCell = cells.some((cell) => landingY + cell.y >= 0);
      if (!hasVisibleCell) {
        continue;
      }

      const key = buildPlacementKey(cells, targetX, landingY);
      if (seenPlacements.has(key)) {
        continue;
      }
      seenPlacements.add(key);

      const simulated = simulatePlacement(grid, piece, cells, targetX, landingY);
      const metrics = measureBoard(simulated.board);
      const holesDelta = metrics.totalHoles - holesBefore;
      const heuristicScore = computeHeuristicScore({
        linesCleared: simulated.linesCleared,
        holesDelta,
        totalHoles: metrics.totalHoles,
        maxHeight: metrics.maxHeight,
        aggregateHeight: metrics.aggregateHeight,
        bumpiness: metrics.bumpiness,
        landingY,
        useHold,
      });

      results.push({
        useHold,
        piece,
        rotation,
        targetX,
        landingY,
        linesCleared: simulated.linesCleared,
        holesDelta,
        totalHoles: metrics.totalHoles,
        maxHeight: metrics.maxHeight,
        aggregateHeight: metrics.aggregateHeight,
        bumpiness: metrics.bumpiness,
        heuristicScore,
      });
    }
  }

  return results;
}

function compareRawCandidates(a: RawCandidate, b: RawCandidate): number {
  if (b.heuristicScore !== a.heuristicScore) {
    return b.heuristicScore - a.heuristicScore;
  }
  if (b.linesCleared !== a.linesCleared) {
    return b.linesCleared - a.linesCleared;
  }
  if (a.totalHoles !== b.totalHoles) {
    return a.totalHoles - b.totalHoles;
  }
  if (a.useHold !== b.useHold) {
    return a.useHold ? 1 : -1;
  }
  if (a.rotation !== b.rotation) {
    return a.rotation - b.rotation;
  }
  return a.targetX - b.targetX;
}

function selectDiverseTopCandidates(sorted: readonly RawCandidate[]): RawCandidate[] {
  if (sorted.length <= MAX_CANDIDATES) {
    return [...sorted];
  }

  const selected = new Set<RawCandidate>();
  const addFrom = (items: readonly RawCandidate[], limit: number): void => {
    let added = 0;
    for (const item of items) {
      if (selected.size >= MAX_CANDIDATES || added >= limit) {
        break;
      }
      if (!selected.has(item)) {
        selected.add(item);
        added += 1;
      }
    }
  };

  const lineClears = [...sorted]
    .filter((candidate) => candidate.linesCleared > 0)
    .sort((a, b) => {
      if (b.linesCleared !== a.linesCleared) {
        return b.linesCleared - a.linesCleared;
      }
      return compareRawCandidates(a, b);
    });
  const holdOptions = sorted.filter((candidate) => candidate.useHold);
  const directOptions = sorted.filter((candidate) => !candidate.useHold);

  addFrom(lineClears, MIN_LINE_CLEAR_SLOTS);
  if (holdOptions.length > 0) {
    addFrom(holdOptions, MIN_HOLD_SLOTS);
  }
  addFrom(directOptions, MAX_CANDIDATES - selected.size);
  addFrom(sorted, MAX_CANDIDATES - selected.size);

  return [...selected].sort(compareRawCandidates);
}

export interface CandidateGenerationOptions {
  readonly mode?: 'heuristic' | 'blind';
  readonly rng?: () => number;
}

function shuffleInPlace<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
    const j = Math.floor(clamped * (i + 1));
    const left = items[i];
    const right = items[j];
    if (left !== undefined && right !== undefined) {
      items[i] = right;
      items[j] = left;
    }
  }
}

export function generateCandidateMoves(
  context: AiBoardContext,
  options: CandidateGenerationOptions = {},
): CandidateMove[] {
  const holesBefore = measureBoard(context.grid).totalHoles;
  const allCandidates: RawCandidate[] = generateForPiece(
    context.grid,
    context.active.kind,
    false,
    holesBefore,
  );

  if (!context.holdLocked) {
    const swapPiece = context.hold ?? context.nextQueue[0];
    if (swapPiece !== context.active.kind) {
      allCandidates.push(...generateForPiece(context.grid, swapPiece, true, holesBefore));
    }
  }

  if (options.mode === 'blind') {
    shuffleInPlace(allCandidates, options.rng ?? Math.random);
    return allCandidates.map((candidate, index) => ({
      id: index + 1,
      ...candidate,
    }));
  }

  allCandidates.sort(compareRawCandidates);
  const capped = selectDiverseTopCandidates(allCandidates);

  return capped.map((candidate, index) => ({
    id: index + 1,
    ...candidate,
  }));
}

export function buildActionPlan(
  current: ActivePiece,
  target: CandidateMove,
  needsHold: boolean,
): GameAction[] {
  const actions: GameAction[] = [];
  let startRotation: Rotation = current.rotation;
  let startX = current.x;

  if (needsHold) {
    actions.push('hold');
    startRotation = 0;
    startX = getSpawnPosition(target.piece).x;
  }

  const rotationDelta = (target.rotation - startRotation + 4) % 4;
  if (rotationDelta === 1) {
    actions.push('rotateCW');
  } else if (rotationDelta === 2) {
    actions.push('rotateCW', 'rotateCW');
  } else if (rotationDelta === 3) {
    actions.push('rotateCCW');
  }

  const dx = target.targetX - startX;
  const horizontalAction: GameAction = dx < 0 ? 'moveLeft' : 'moveRight';
  const horizontalSteps = Math.abs(dx);
  for (let step = 0; step < horizontalSteps; step += 1) {
    actions.push(horizontalAction);
  }

  actions.push('hardDrop');
  return actions;
}
