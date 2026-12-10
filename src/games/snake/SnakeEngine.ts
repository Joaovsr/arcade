import type { CalloutEvent, GamePhase, GridPoint } from '../../engine/types';
import {
  APPLES_PER_LEVEL,
  SNAKE_COLS,
  SNAKE_ROWS,
  type SnakeDirection,
  type SnakeEvent,
  type SnakeHudSnapshot,
  type SnakeListener,
  type SnakeRenderFrame,
} from './types';

const BASE_STEP_INTERVAL_MS = 145;
const MIN_STEP_INTERVAL_MS = 62;
const LEVEL_SPEED_DECAY = 0.915;
const CALLOUT_DURATION_MS = 1500;
const MAX_TURN_BUFFER = 2;
const STREAK_SLACK_STEPS = 6;

const DIRECTION_DELTAS: Readonly<Record<SnakeDirection, GridPoint>> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const OPPOSITE_DIRECTION: Readonly<Record<SnakeDirection, SnakeDirection>> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

export interface SnakeEngineOptions {
  readonly initialBestScore?: number;
  readonly rng?: () => number;
}

export function getSnakeStepIntervalMs(level: number): number {
  const clampedLevel = Math.max(1, Math.floor(level));
  const scaled = Math.round(BASE_STEP_INTERVAL_MS * Math.pow(LEVEL_SPEED_DECAY, clampedLevel - 1));
  return Math.max(MIN_STEP_INTERVAL_MS, scaled);
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

function createInitialSegments(): GridPoint[] {
  return [
    { x: 9, y: 9 },
    { x: 8, y: 9 },
    { x: 7, y: 9 },
  ];
}

function clonePoints(points: readonly GridPoint[]): GridPoint[] {
  return points.map((point) => ({ x: point.x, y: point.y }));
}

function pointsEqual(a: GridPoint, b: GridPoint): boolean {
  return a.x === b.x && a.y === b.y;
}

function manhattanDistance(a: GridPoint, b: GridPoint): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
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

function hudSnapshotsEqual(a: SnakeHudSnapshot, b: SnakeHudSnapshot): boolean {
  return (
    phasesEqual(a.phase, b.phase) &&
    a.stats.score === b.stats.score &&
    a.stats.bestScore === b.stats.bestScore &&
    a.stats.level === b.stats.level &&
    a.stats.apples === b.stats.apples &&
    a.stats.length === b.stats.length &&
    a.stats.applesIntoLevel === b.stats.applesIntoLevel &&
    a.stats.applesPerLevel === b.stats.applesPerLevel &&
    a.stats.streak === b.stats.streak &&
    Math.floor(a.stats.elapsedMs / 1000) === Math.floor(b.stats.elapsedMs / 1000) &&
    a.stats.stepIntervalMs === b.stats.stepIntervalMs &&
    calloutsEqual(a.callout, b.callout)
  );
}

export class SnakeEngine {
  private readonly rng: () => number;
  private readonly listeners = new Set<SnakeListener>();

  private phase: GamePhase = { kind: 'menu' };
  private segments: GridPoint[] = createInitialSegments();
  private previousSegments: GridPoint[] = createInitialSegments();
  private food: GridPoint = { x: 13, y: 9 };
  private direction: SnakeDirection = 'right';
  private turnQueue: SnakeDirection[] = [];

  private score = 0;
  private bestScore = 0;
  private beatPreviousBest = false;
  private level = 1;
  private apples = 0;
  private streak = 0;
  private elapsedMs = 0;
  private stepAccumulatorMs = 0;
  private stepId = 0;
  private autoStepPaused = false;

  private stepsSinceLastEat = 0;
  private foodSpawnDist = 4;

  private callout: CalloutEvent | null = null;
  private calloutRemainingMs = 0;
  private calloutSeq = 0;

  private lastHudSnapshot: SnakeHudSnapshot;

  constructor(options?: SnakeEngineOptions) {
    this.rng = options?.rng ?? Math.random;
    const initialBest = options?.initialBestScore;
    if (typeof initialBest === 'number' && Number.isFinite(initialBest) && initialBest > 0) {
      this.bestScore = Math.floor(initialBest);
    }
    this.lastHudSnapshot = this.buildHudSnapshot();
  }

  subscribe(listener: SnakeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getHudSnapshot(): SnakeHudSnapshot {
    return this.buildHudSnapshot();
  }

  getRenderFrame(): SnakeRenderFrame {
    const interval = getSnakeStepIntervalMs(this.level);
    const stepProgress =
      this.phase.kind === 'playing'
        ? Math.max(0, Math.min(1, this.stepAccumulatorMs / interval))
        : 1;
    return {
      segments: clonePoints(this.segments),
      previousSegments: clonePoints(this.previousSegments),
      food: { x: this.food.x, y: this.food.y },
      direction: this.direction,
      stepProgress,
      phase: this.phase.kind,
      stepId: this.stepId,
    };
  }

  start(): void {
    this.segments = createInitialSegments();
    this.previousSegments = clonePoints(this.segments);
    this.direction = 'right';
    this.turnQueue = [];
    this.score = 0;
    this.beatPreviousBest = false;
    this.level = 1;
    this.apples = 0;
    this.streak = 0;
    this.elapsedMs = 0;
    this.stepAccumulatorMs = 0;
    this.stepId += 1;
    this.autoStepPaused = false;
    this.stepsSinceLastEat = 0;
    this.callout = null;
    this.calloutRemainingMs = 0;
    this.phase = { kind: 'playing' };

    const spawned = this.spawnFood();
    if (spawned !== null) {
      this.food = spawned;
      const head = this.segments[0];
      this.foodSpawnDist = head !== undefined ? manhattanDistance(head, spawned) : 0;
    }

    this.emit({ kind: 'start' });
    this.emit({ kind: 'cue', cue: 'start' });
    this.emitHud(true);
  }

  pause(): void {
    if (this.phase.kind !== 'playing') {
      return;
    }
    this.phase = { kind: 'paused' };
    this.emitHud(false);
  }

  resume(): void {
    if (this.phase.kind !== 'paused') {
      return;
    }
    this.phase = { kind: 'playing' };
    this.emitHud(false);
  }

  togglePause(): void {
    if (this.phase.kind === 'playing') {
      this.pause();
    } else if (this.phase.kind === 'paused') {
      this.resume();
    }
  }

  requestRestart(): void {
    if (this.phase.kind === 'menu' || this.phase.kind === 'gameover') {
      this.start();
      return;
    }
    if (this.phase.kind === 'playing' || this.phase.kind === 'paused') {
      this.phase = { kind: 'confirm_restart', returnTo: this.phase.kind };
      this.emitHud(false);
    }
  }

  confirmRestart(): void {
    if (this.phase.kind !== 'confirm_restart') {
      return;
    }
    this.start();
  }

  cancelRestart(): void {
    if (this.phase.kind !== 'confirm_restart') {
      return;
    }
    this.phase = { kind: this.phase.returnTo };
    this.emitHud(false);
  }

  setBestScore(score: number): void {
    if (!Number.isFinite(score) || score < 0) {
      return;
    }
    const sanitized = Math.floor(score);
    if (sanitized > this.bestScore) {
      this.bestScore = sanitized;
      if (this.score <= this.bestScore) {
        this.beatPreviousBest = false;
      }
      this.emitHud(false);
    }
  }

  setAutoStepPaused(paused: boolean): void {
    this.autoStepPaused = paused;
  }

  setDirection(direction: SnakeDirection): void {
    if (this.phase.kind !== 'playing') {
      return;
    }
    if (this.turnQueue.length >= MAX_TURN_BUFFER) {
      return;
    }
    const lastQueued = this.turnQueue[this.turnQueue.length - 1];
    const reference = lastQueued ?? this.direction;
    if (direction === reference || OPPOSITE_DIRECTION[reference] === direction) {
      return;
    }
    this.turnQueue.push(direction);
  }

  stepNow(): void {
    if (this.phase.kind !== 'playing') {
      return;
    }
    this.stepAccumulatorMs = 0;
    this.performStep();
    this.emitHud(false);
  }

  tick(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) {
      return;
    }
    if (this.phase.kind !== 'playing') {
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

    if (!this.autoStepPaused) {
      this.stepAccumulatorMs += deltaMs;
      while (this.phase.kind === 'playing') {
        const interval = getSnakeStepIntervalMs(this.level);
        if (this.stepAccumulatorMs < interval) {
          break;
        }
        this.stepAccumulatorMs -= interval;
        this.performStep();
      }
    }

    this.emitHud(false);
  }

  private performStep(): void {
    const head = this.segments[0];
    if (head === undefined) {
      return;
    }

    const queued = this.turnQueue.shift();
    if (queued !== undefined) {
      this.direction = queued;
    }

    const delta = DIRECTION_DELTAS[this.direction];
    const nextHead: GridPoint = {
      x: head.x + delta.x,
      y: head.y + delta.y,
    };

    if (
      nextHead.x < 0 ||
      nextHead.x >= SNAKE_COLS ||
      nextHead.y < 0 ||
      nextHead.y >= SNAKE_ROWS
    ) {
      this.triggerGameOver();
      return;
    }

    const eatsFood = pointsEqual(nextHead, this.food);
    const bodyCheckLimit = eatsFood ? this.segments.length : Math.max(0, this.segments.length - 1);

    for (let i = 0; i < bodyCheckLimit; i += 1) {
      const segment = this.segments[i];
      if (segment !== undefined && pointsEqual(segment, nextHead)) {
        this.triggerGameOver();
        return;
      }
    }

    this.previousSegments = clonePoints(this.segments);
    if (eatsFood) {
      this.segments = [nextHead, ...this.segments];
    } else {
      this.segments = [nextHead, ...this.segments.slice(0, this.segments.length - 1)];
    }
    this.stepId += 1;
    this.stepsSinceLastEat += 1;

    if (!eatsFood) {
      return;
    }

    if (this.stepsSinceLastEat <= this.foodSpawnDist + STREAK_SLACK_STEPS) {
      this.streak += 1;
    } else {
      this.streak = 0;
    }

    const basePoints = 10 * this.level;
    const streakBonus = this.streak >= 2 ? (this.streak - 1) * 5 * this.level : 0;
    const points = basePoints + streakBonus;

    this.score += points;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this.beatPreviousBest = true;
    }

    this.apples += 1;
    const nextLevel = Math.floor(this.apples / APPLES_PER_LEVEL) + 1;
    const levelUp = nextLevel > this.level;
    this.level = nextLevel;

    this.stepsSinceLastEat = 0;

    if (levelUp) {
      this.setCallout(`NÍVEL ${this.level}`, 'tetris', points);
    } else if (this.streak >= 2) {
      this.setCallout(`STREAK ×${this.streak}`, 'secondary', points);
    } else {
      this.setCallout('+MAÇÃ', 'primary', points);
    }

    this.emit({
      kind: 'eat',
      cell: { x: nextHead.x, y: nextHead.y },
      points,
      levelUp,
    });
    this.emit({ kind: 'cue', cue: levelUp ? 'levelUp' : 'clear' });

    const nextFood = this.spawnFood();
    if (nextFood === null) {
      this.setCallout('TABULEIRO COMPLETO', 'tetris', 0);
      this.triggerGameOver();
      return;
    }

    this.food = nextFood;
    this.foodSpawnDist = manhattanDistance(nextHead, nextFood);
  }

  private spawnFood(): GridPoint | null {
    const occupied = new Uint8Array(SNAKE_COLS * SNAKE_ROWS);
    for (const segment of this.segments) {
      if (
        segment.x >= 0 &&
        segment.x < SNAKE_COLS &&
        segment.y >= 0 &&
        segment.y < SNAKE_ROWS
      ) {
        occupied[segment.y * SNAKE_COLS + segment.x] = 1;
      }
    }

    const freeCells: GridPoint[] = [];
    for (let y = 0; y < SNAKE_ROWS; y += 1) {
      for (let x = 0; x < SNAKE_COLS; x += 1) {
        if (occupied[y * SNAKE_COLS + x] === 0) {
          freeCells.push({ x, y });
        }
      }
    }

    if (freeCells.length === 0) {
      return null;
    }

    const rawRoll = this.rng();
    const clampedRoll = Number.isFinite(rawRoll) ? Math.max(0, Math.min(0.999999999, rawRoll)) : 0;
    const index = Math.floor(clampedRoll * freeCells.length);
    return freeCells[index] ?? freeCells[0] ?? null;
  }

  private triggerGameOver(): void {
    const isNewRecord = this.beatPreviousBest && this.score > 0;
    this.phase = { kind: 'gameover', isNewRecord };
    this.stepAccumulatorMs = 0;
    this.turnQueue = [];
    this.emit({ kind: 'cue', cue: 'gameOver' });
    this.emit({ kind: 'gameOver', isNewRecord, score: this.score });
    this.emitHud(false);
  }

  private setCallout(label: string, accent: CalloutEvent['accent'], points: number): void {
    this.calloutSeq += 1;
    this.callout = {
      id: this.calloutSeq,
      label,
      accent,
      points,
    };
    this.calloutRemainingMs = CALLOUT_DURATION_MS;
  }

  private buildHudSnapshot(): SnakeHudSnapshot {
    return {
      phase: this.phase,
      stats: {
        score: this.score,
        bestScore: this.bestScore,
        level: this.level,
        apples: this.apples,
        length: this.segments.length,
        applesIntoLevel: this.apples % APPLES_PER_LEVEL,
        applesPerLevel: APPLES_PER_LEVEL,
        streak: this.streak,
        elapsedMs: this.elapsedMs,
        stepIntervalMs: getSnakeStepIntervalMs(this.level),
      },
      callout: this.callout,
    };
  }

  private emitHud(force: boolean): void {
    const snapshot = this.buildHudSnapshot();
    if (!force && hudSnapshotsEqual(this.lastHudSnapshot, snapshot)) {
      return;
    }
    this.lastHudSnapshot = snapshot;
    this.emit({ kind: 'hud', snapshot });
  }

  private emit(event: SnakeEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
