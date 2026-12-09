import { SevenBag } from './bag';
import { calculateLineClearScore, getDropIntervalMs } from './scoring';
import { getPieceCells, getSpawnPosition, getWallKicks } from './tetrominoes';
import {
  BOARD_COLS,
  BOARD_HIDDEN_ROWS,
  BOARD_TOTAL_ROWS,
  LINES_PER_LEVEL,
  NEXT_QUEUE_SIZE,
  type ActivePiece,
  type CalloutEvent,
  type Cell,
  type EngineEvent,
  type EngineListener,
  type GameAction,
  type GamePhase,
  type GridPoint,
  type HudSnapshot,
  type PieceKind,
  type RenderFrame,
  type Rotation,
} from './types';

const LOCK_DELAY_MS = 500;
const MAX_LOCK_RESETS = 15;
const CALLOUT_DURATION_MS = 1600;

export interface TetrisEngineOptions {
  readonly initialBestScore?: number;
  readonly rng?: () => number;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

function createEmptyRow(): Cell[] {
  return Array.from<Cell>({ length: BOARD_COLS }).fill(null);
}

function createEmptyBoard(): Cell[][] {
  return Array.from({ length: BOARD_TOTAL_ROWS }, () => createEmptyRow());
}

function rotateState(rotation: Rotation, direction: 1 | -1): Rotation {
  switch (rotation) {
    case 0:
      return direction === 1 ? 1 : 3;
    case 1:
      return direction === 1 ? 2 : 0;
    case 2:
      return direction === 1 ? 3 : 1;
    case 3:
      return direction === 1 ? 0 : 2;
    default:
      return assertNever(rotation);
  }
}

function phasesEqual(a: GamePhase, b: GamePhase): boolean {
  if (a.kind !== b.kind) {
    return false;
  }
  switch (a.kind) {
    case 'menu':
    case 'playing':
    case 'paused':
      return true;
    case 'confirm_restart':
      return b.kind === 'confirm_restart' && a.returnTo === b.returnTo;
    case 'gameover':
      return b.kind === 'gameover' && a.isNewRecord === b.isNewRecord;
    default:
      return assertNever(a);
  }
}

function calloutsEqual(a: CalloutEvent | null, b: CalloutEvent | null): boolean {
  if (a === null && b === null) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  return (
    a.id === b.id &&
    a.label === b.label &&
    a.accent === b.accent &&
    a.points === b.points
  );
}

function hudSnapshotsEqual(a: HudSnapshot, b: HudSnapshot): boolean {
  return (
    phasesEqual(a.phase, b.phase) &&
    a.stats.score === b.stats.score &&
    a.stats.bestScore === b.stats.bestScore &&
    a.stats.level === b.stats.level &&
    a.stats.lines === b.stats.lines &&
    a.stats.combo === b.stats.combo &&
    a.stats.maxCombo === b.stats.maxCombo &&
    a.stats.backToBack === b.stats.backToBack &&
    a.stats.piecesPlaced === b.stats.piecesPlaced &&
    Math.floor(a.stats.elapsedMs / 1000) === Math.floor(b.stats.elapsedMs / 1000) &&
    a.hold === b.hold &&
    a.holdLocked === b.holdLocked &&
    a.nextQueue[0] === b.nextQueue[0] &&
    a.nextQueue[1] === b.nextQueue[1] &&
    a.nextQueue[2] === b.nextQueue[2] &&
    calloutsEqual(a.callout, b.callout)
  );
}

export class TetrisEngine {
  private readonly bag: SevenBag;
  private readonly listeners = new Set<EngineListener>();

  private board: Cell[][] = createEmptyBoard();
  private active: ActivePiece | null = null;
  private phase: GamePhase = { kind: 'menu' };

  private score = 0;
  private bestScore = 0;
  private beatPreviousBest = false;
  private level = 1;
  private lines = 0;
  private comboStreak = -1;
  private maxCombo = 0;
  private backToBack = false;
  private piecesPlaced = 0;
  private elapsedMs = 0;

  private hold: PieceKind | null = null;
  private holdLocked = false;

  private callout: CalloutEvent | null = null;
  private calloutRemainingMs = 0;
  private calloutSeq = 0;

  private gravityMs = 0;
  private lockMs = 0;
  private lockResets = 0;
  private pieceId = 0;
  private gravityPaused = false;

  private lastHudSnapshot: HudSnapshot;

  constructor(options?: TetrisEngineOptions) {
    this.bag = new SevenBag(options?.rng);
    const initialBest = options?.initialBestScore;
    this.bestScore =
      initialBest !== undefined && Number.isFinite(initialBest)
        ? Math.max(0, Math.floor(initialBest))
        : 0;
    this.lastHudSnapshot = this.buildHudSnapshot();
  }

  subscribe(listener: EngineListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getHudSnapshot(): HudSnapshot {
    return this.buildHudSnapshot();
  }

  getRenderFrame(): RenderFrame {
    const visibleGrid = this.board.slice(BOARD_HIDDEN_ROWS).map((row) => [...row]);
    const activePiece = this.active;
    const visibleActive: ActivePiece | null =
      activePiece !== null
        ? {
            kind: activePiece.kind,
            rotation: activePiece.rotation,
            x: activePiece.x,
            y: activePiece.y - BOARD_HIDDEN_ROWS,
          }
        : null;
    const ghostY =
      activePiece !== null ? this.computeGhostY(activePiece) - BOARD_HIDDEN_ROWS : null;
    const lockProgress =
      activePiece !== null && this.isGrounded(activePiece)
        ? Math.min(1, this.lockMs / LOCK_DELAY_MS)
        : 0;

    return {
      grid: visibleGrid,
      active: visibleActive,
      ghostY,
      lockProgress,
      phase: this.phase.kind,
      pieceId: activePiece !== null ? this.pieceId : 0,
    };
  }

  start(): void {
    this.board = createEmptyBoard();
    this.bag.reset();
    this.active = null;
    this.phase = { kind: 'playing' };

    this.score = 0;
    this.beatPreviousBest = false;
    this.level = 1;
    this.lines = 0;
    this.comboStreak = -1;
    this.maxCombo = 0;
    this.backToBack = false;
    this.piecesPlaced = 0;
    this.elapsedMs = 0;

    this.hold = null;
    this.holdLocked = false;
    this.callout = null;
    this.calloutRemainingMs = 0;

    this.gravityMs = 0;
    this.lockMs = 0;
    this.lockResets = 0;
    this.pieceId = 0;
    this.gravityPaused = false;

    this.spawnPiece(this.bag.next());
    this.emit({ kind: 'start' });
    this.emitHudIfChanged();
  }

  pause(): void {
    if (this.phase.kind !== 'playing') {
      return;
    }
    this.phase = { kind: 'paused' };
    this.emitHudIfChanged();
  }

  resume(): void {
    if (this.phase.kind !== 'paused') {
      return;
    }
    this.phase = { kind: 'playing' };
    this.emitHudIfChanged();
  }

  togglePause(): void {
    if (this.phase.kind === 'playing') {
      this.pause();
    } else if (this.phase.kind === 'paused') {
      this.resume();
    }
  }

  requestRestart(): void {
    switch (this.phase.kind) {
      case 'playing':
        this.phase = { kind: 'confirm_restart', returnTo: 'playing' };
        this.emitHudIfChanged();
        return;
      case 'paused':
        this.phase = { kind: 'confirm_restart', returnTo: 'paused' };
        this.emitHudIfChanged();
        return;
      case 'menu':
      case 'gameover':
        this.start();
        return;
      case 'confirm_restart':
        return;
      default:
        assertNever(this.phase);
    }
  }

  confirmRestart(): void {
    this.start();
  }

  cancelRestart(): void {
    if (this.phase.kind !== 'confirm_restart') {
      return;
    }
    this.phase = { kind: this.phase.returnTo };
    this.emitHudIfChanged();
  }

  setGravityPaused(paused: boolean): void {
    this.gravityPaused = paused;
  }

  setBestScore(score: number): void {
    const sanitized = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
    const nextBest = Math.max(sanitized, this.score);
    if (sanitized >= this.score) {
      this.beatPreviousBest = false;
    }
    this.bestScore = nextBest;
    this.emitHudIfChanged();
  }

  dispatch(action: GameAction): void {
    switch (action) {
      case 'pause':
        this.togglePause();
        return;
      case 'moveLeft':
        if (this.phase.kind === 'playing') {
          this.tryMoveHorizontal(-1);
        }
        return;
      case 'moveRight':
        if (this.phase.kind === 'playing') {
          this.tryMoveHorizontal(1);
        }
        return;
      case 'softDrop':
        if (this.phase.kind === 'playing') {
          this.softDrop();
        }
        return;
      case 'hardDrop':
        if (this.phase.kind === 'playing') {
          this.hardDrop();
        }
        return;
      case 'rotateCW':
        if (this.phase.kind === 'playing') {
          this.tryRotate(1);
        }
        return;
      case 'rotateCCW':
        if (this.phase.kind === 'playing') {
          this.tryRotate(-1);
        }
        return;
      case 'hold':
        if (this.phase.kind === 'playing') {
          this.tryHold();
        }
        return;
      default:
        assertNever(action);
    }
  }

  tick(deltaMs: number): void {
    if (this.phase.kind !== 'playing' || this.active === null) {
      return;
    }
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
      return;
    }

    this.elapsedMs += deltaMs;

    if (this.callout !== null) {
      this.calloutRemainingMs -= deltaMs;
      if (this.calloutRemainingMs <= 0) {
        this.callout = null;
        this.calloutRemainingMs = 0;
      }
    }

    if (!this.gravityPaused) {
      if (this.isGrounded(this.active)) {
        this.gravityMs = 0;
        this.lockMs += deltaMs;
        if (this.lockMs >= LOCK_DELAY_MS) {
          this.lockActivePiece();
        }
      } else {
        this.lockMs = 0;
        this.gravityMs += deltaMs;
        const interval = getDropIntervalMs(this.level);

        while (this.gravityMs >= interval && !this.isGrounded(this.active)) {
          this.gravityMs -= interval;
          this.active = {
            kind: this.active.kind,
            rotation: this.active.rotation,
            x: this.active.x,
            y: this.active.y + 1,
          };
        }

        if (this.isGrounded(this.active)) {
          const overflowMs = this.gravityMs;
          this.gravityMs = 0;
          if (overflowMs > 0) {
            this.lockMs += overflowMs;
            if (this.lockMs >= LOCK_DELAY_MS) {
              this.lockActivePiece();
            }
          }
        }
      }
    }

    this.emitHudIfChanged();
  }

  private tryMoveHorizontal(dx: -1 | 1): void {
    const piece = this.active;
    if (piece === null) {
      return;
    }
    const nextX = piece.x + dx;
    if (!this.canPlace(piece.kind, piece.rotation, nextX, piece.y)) {
      return;
    }

    const wasGrounded = this.isGrounded(piece);
    this.active = {
      kind: piece.kind,
      rotation: piece.rotation,
      x: nextX,
      y: piece.y,
    };

    if (!this.isGrounded(this.active)) {
      this.lockMs = 0;
    } else if ((wasGrounded || this.lockMs > 0) && this.lockResets < MAX_LOCK_RESETS) {
      this.lockMs = 0;
      this.lockResets += 1;
    }

    this.emit({ kind: 'move' });
  }

  private tryRotate(direction: 1 | -1): void {
    const piece = this.active;
    if (piece === null) {
      return;
    }
    const nextRot = rotateState(piece.rotation, direction);
    const kicks = getWallKicks(piece.kind, piece.rotation, nextRot);

    for (const kick of kicks) {
      const nextX = piece.x + kick.x;
      const nextY = piece.y + kick.y;
      if (this.canPlace(piece.kind, nextRot, nextX, nextY)) {
        const wasGrounded = this.isGrounded(piece);
        this.active = {
          kind: piece.kind,
          rotation: nextRot,
          x: nextX,
          y: nextY,
        };

        if (!this.isGrounded(this.active)) {
          this.lockMs = 0;
        } else if ((wasGrounded || this.lockMs > 0) && this.lockResets < MAX_LOCK_RESETS) {
          this.lockMs = 0;
          this.lockResets += 1;
        }

        this.emit({ kind: 'rotate' });
        return;
      }
    }
  }

  private softDrop(): void {
    const piece = this.active;
    if (piece === null) {
      return;
    }
    if (!this.canPlace(piece.kind, piece.rotation, piece.x, piece.y + 1)) {
      return;
    }

    this.active = {
      kind: piece.kind,
      rotation: piece.rotation,
      x: piece.x,
      y: piece.y + 1,
    };
    this.gravityMs = 0;
    this.lockMs = 0;
    this.addScore(1);
    this.emit({ kind: 'softDrop' });
    this.emitHudIfChanged();
  }

  private hardDrop(): void {
    const piece = this.active;
    if (piece === null) {
      return;
    }

    const targetY = this.computeGhostY(piece);
    const distance = Math.max(0, targetY - piece.y);
    const landedPiece: ActivePiece = {
      kind: piece.kind,
      rotation: piece.rotation,
      x: piece.x,
      y: targetY,
    };
    this.active = landedPiece;

    if (distance > 0) {
      this.addScore(distance * 2);
    }

    const visibleCells = this.getVisibleCells(landedPiece);
    this.emit({
      kind: 'hardDrop',
      cells: visibleCells,
      piece: landedPiece.kind,
      distance,
    });

    this.lockActivePiece();
  }

  private tryHold(): void {
    const piece = this.active;
    if (piece === null || this.holdLocked) {
      return;
    }

    const heldPiece = piece.kind;
    const swapTarget = this.hold ?? this.bag.next();
    this.hold = heldPiece;
    this.holdLocked = true;
    this.gravityMs = 0;
    this.lockMs = 0;
    this.lockResets = 0;

    this.emit({ kind: 'hold', piece: heldPiece });
    this.spawnPiece(swapTarget);
    this.emitHudIfChanged();
  }

  private lockActivePiece(): void {
    const piece = this.active;
    if (piece === null) {
      return;
    }

    const absoluteCells = this.getAbsoluteCells(piece);
    let allAboveVisible = true;

    for (const cell of absoluteCells) {
      if (cell.y >= BOARD_HIDDEN_ROWS) {
        allAboveVisible = false;
      }
      const row = this.board[cell.y];
      if (row !== undefined && cell.x >= 0 && cell.x < BOARD_COLS) {
        row[cell.x] = piece.kind;
      }
    }

    this.piecesPlaced += 1;
    this.holdLocked = false;
    this.gravityMs = 0;
    this.lockMs = 0;
    this.lockResets = 0;

    const visibleCells = absoluteCells.map((cell) => ({
      x: cell.x,
      y: cell.y - BOARD_HIDDEN_ROWS,
    }));
    this.emit({
      kind: 'lock',
      cells: visibleCells,
      piece: piece.kind,
    });

    const clearedRows: number[] = [];
    for (let rowIndex = 0; rowIndex < BOARD_TOTAL_ROWS; rowIndex += 1) {
      const row = this.board[rowIndex];
      if (row !== undefined && row.every((cell) => cell !== null)) {
        clearedRows.push(rowIndex);
      }
    }

    if (clearedRows.length > 0) {
      const clearedSet = new Set(clearedRows);
      const remainingRows = this.board.filter((_, index) => !clearedSet.has(index));
      const freshRows = Array.from({ length: clearedRows.length }, () => createEmptyRow());
      this.board = [...freshRows, ...remainingRows];

      this.comboStreak += 1;
      const combo = this.comboStreak;
      if (combo > this.maxCombo) {
        this.maxCombo = combo;
      }

      const wasBackToBack = this.backToBack;
      const scoreResult = calculateLineClearScore({
        linesCleared: clearedRows.length,
        level: this.level,
        combo,
        backToBack: wasBackToBack,
      });
      const isBackToBackClear = scoreResult.clearKind === 'tetris' && wasBackToBack;
      this.backToBack = scoreResult.nextBackToBack;
      this.addScore(scoreResult.points);

      this.lines += clearedRows.length;
      const previousLevel = this.level;
      this.level = Math.floor(this.lines / LINES_PER_LEVEL) + 1;

      this.calloutSeq += 1;
      const accent: CalloutEvent['accent'] =
        scoreResult.clearKind === 'tetris'
          ? 'tetris'
          : scoreResult.clearKind === 'triple' || combo > 0
            ? 'secondary'
            : 'primary';
      this.callout = {
        id: this.calloutSeq,
        label: scoreResult.label,
        accent,
        points: scoreResult.points,
      };
      this.calloutRemainingMs = CALLOUT_DURATION_MS;

      this.emit({
        kind: 'lineClear',
        rows: clearedRows.map((row) => row - BOARD_HIDDEN_ROWS),
        clearKind: scoreResult.clearKind,
        combo,
        backToBack: isBackToBackClear,
        points: scoreResult.points,
      });

      if (this.level > previousLevel) {
        this.emit({ kind: 'levelUp', level: this.level });
      }
    } else {
      this.comboStreak = -1;
    }

    if (allAboveVisible) {
      this.triggerGameOver();
      this.emitHudIfChanged();
      return;
    }

    this.spawnPiece(this.bag.next());
    this.emitHudIfChanged();
  }

  private spawnPiece(kind: PieceKind): void {
    const spawn = getSpawnPosition(kind);
    const candidateYs = [spawn.y, spawn.y - 1];
    for (const candidateY of candidateYs) {
      if (this.canPlace(kind, 0, spawn.x, candidateY)) {
        this.pieceId += 1;
        this.active = {
          kind,
          rotation: 0,
          x: spawn.x,
          y: candidateY,
        };
        this.gravityMs = 0;
        this.lockMs = 0;
        this.lockResets = 0;
        return;
      }
    }
    this.triggerGameOver();
  }

  private triggerGameOver(): void {
    const isNewRecord = this.beatPreviousBest && this.score > 0;
    this.active = null;
    this.phase = { kind: 'gameover', isNewRecord };
    this.emit({
      kind: 'gameOver',
      isNewRecord,
      score: this.score,
    });
  }

  private addScore(points: number): void {
    if (points <= 0) {
      return;
    }
    this.score += points;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this.beatPreviousBest = true;
    }
  }

  private canPlace(kind: PieceKind, rotation: Rotation, x: number, y: number): boolean {
    const cells = getPieceCells(kind, rotation);
    for (const cell of cells) {
      const boardX = x + cell.x;
      const boardY = y + cell.y;
      if (boardX < 0 || boardX >= BOARD_COLS || boardY < 0 || boardY >= BOARD_TOTAL_ROWS) {
        return false;
      }
      const row = this.board[boardY];
      if (row === undefined || row[boardX] !== null) {
        return false;
      }
    }
    return true;
  }

  private isGrounded(piece: ActivePiece): boolean {
    return !this.canPlace(piece.kind, piece.rotation, piece.x, piece.y + 1);
  }

  private computeGhostY(piece: ActivePiece): number {
    let ghostY = piece.y;
    while (this.canPlace(piece.kind, piece.rotation, piece.x, ghostY + 1)) {
      ghostY += 1;
    }
    return ghostY;
  }

  private getAbsoluteCells(piece: ActivePiece): readonly GridPoint[] {
    return getPieceCells(piece.kind, piece.rotation).map((cell) => ({
      x: piece.x + cell.x,
      y: piece.y + cell.y,
    }));
  }

  private getVisibleCells(piece: ActivePiece): readonly GridPoint[] {
    return this.getAbsoluteCells(piece).map((cell) => ({
      x: cell.x,
      y: cell.y - BOARD_HIDDEN_ROWS,
    }));
  }

  private getNextQueue(): readonly [PieceKind, PieceKind, PieceKind] {
    const preview = this.bag.peek(NEXT_QUEUE_SIZE);
    const first = preview[0] ?? 'I';
    const second = preview[1] ?? 'O';
    const third = preview[2] ?? 'T';
    return [first, second, third];
  }

  private buildHudSnapshot(): HudSnapshot {
    return {
      phase: this.phase,
      stats: {
        score: this.score,
        bestScore: this.bestScore,
        level: this.level,
        lines: this.lines,
        linesIntoLevel: this.lines % LINES_PER_LEVEL,
        linesPerLevel: LINES_PER_LEVEL,
        combo: Math.max(0, this.comboStreak),
        maxCombo: this.maxCombo,
        backToBack: this.backToBack,
        piecesPlaced: this.piecesPlaced,
        elapsedMs: this.elapsedMs,
      },
      hold: this.hold,
      holdLocked: this.holdLocked,
      nextQueue: this.getNextQueue(),
      callout: this.callout,
    };
  }

  private emitHudIfChanged(): void {
    const nextSnapshot = this.buildHudSnapshot();
    if (!hudSnapshotsEqual(this.lastHudSnapshot, nextSnapshot)) {
      this.lastHudSnapshot = nextSnapshot;
      this.emit({ kind: 'hud', snapshot: nextSnapshot });
    }
  }

  private emit(event: EngineEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
