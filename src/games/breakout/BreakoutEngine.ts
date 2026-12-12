import type { CalloutEvent, GamePhase } from '../../engine/types';
import {
  BALL_BASE_SPEED,
  BALL_MAX_SPEED,
  BALL_RADIUS,
  BRICK_COLS,
  BRICK_GAP_X,
  BRICK_GAP_Y,
  BRICK_HEIGHT,
  BRICK_MARGIN_X,
  BRICK_ROWS,
  BRICK_TOP_Y,
  BRICK_WIDTH,
  INITIAL_LIVES,
  PADDLE_BASE_WIDTH,
  PADDLE_HEIGHT,
  PADDLE_MAX_SPEED,
  PADDLE_MIN_WIDTH,
  PADDLE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type BreakoutBall,
  type BreakoutBrick,
  type BreakoutEvent,
  type BreakoutHudSnapshot,
  type BreakoutPaddle,
  type BreakoutRenderFrame,
  type BreakoutStats,
} from './types';

export interface BreakoutEngineOptions {
  readonly initialBestScore?: number;
  readonly rng?: () => number;
}

const MAX_TICK_MS = 100;
const MAX_SUBSTEP_MS = 4;
const MAX_BOUNCE_ANGLE_RAD = (64 * Math.PI) / 180;
const MIN_VERTICAL_RATIO = 0.28;

const ROW_PALETTE: readonly { readonly color: string; readonly points: number }[] = [
  { color: '#FB7185', points: 60 },
  { color: '#F97316', points: 50 },
  { color: '#FACC15', points: 40 },
  { color: '#34D399', points: 30 },
  { color: '#22D3EE', points: 20 },
  { color: '#A78BFA', points: 10 },
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getLevelSpeed(level: number): number {
  return Math.min(BALL_MAX_SPEED, BALL_BASE_SPEED + (level - 1) * 28);
}

function getLevelPaddleWidth(level: number): number {
  return Math.max(PADDLE_MIN_WIDTH, PADDLE_BASE_WIDTH - (level - 1) * 4);
}

function buildLevelBricks(level: number): BreakoutBrick[] {
  const pattern = (level - 1) % 4;
  const bricks: BreakoutBrick[] = [];
  let nextId = 1;

  for (let row = 0; row < BRICK_ROWS; row += 1) {
    const palette = ROW_PALETTE[row % ROW_PALETTE.length]!;
    for (let col = 0; col < BRICK_COLS; col += 1) {
      let include = true;
      let hp = 1;

      if (pattern === 0) {
        include = true;
        hp = level > 1 && row === 0 ? 2 : 1;
      } else if (pattern === 1) {
        include = col !== 2 && col !== 7;
        hp = row <= 1 && col >= 3 && col <= 6 ? 2 : 1;
      } else if (pattern === 2) {
        const distFromCenter = Math.abs(col - 4.5);
        include = distFromCenter <= row + 2.5;
        hp = row === 0 || (row === 2 && distFromCenter <= 1.5) ? 2 : 1;
      } else {
        include = (row + col) % 2 === 0 || row <= 1;
        hp = row === 0 ? 2 : 1;
      }

      if (!include) {
        continue;
      }

      const x = BRICK_MARGIN_X + col * (BRICK_WIDTH + BRICK_GAP_X);
      const y = BRICK_TOP_Y + row * (BRICK_HEIGHT + BRICK_GAP_Y);

      bricks.push({
        id: nextId,
        row,
        col,
        x,
        y,
        width: BRICK_WIDTH,
        height: BRICK_HEIGHT,
        hp,
        maxHp: hp,
        color: palette.color,
        points: palette.points,
      });
      nextId += 1;
    }
  }

  return bricks;
}

export class BreakoutEngine {
  private readonly rng: () => number;
  private readonly listeners = new Set<(event: BreakoutEvent) => void>();

  private phase: GamePhase = { kind: 'menu' };
  private bricks: BreakoutBrick[] = buildLevelBricks(1);
  private paddleWidth = PADDLE_BASE_WIDTH;
  private paddleX = WORLD_WIDTH / 2;
  private ballX = WORLD_WIDTH / 2;
  private ballY = PADDLE_Y - BALL_RADIUS - 1;
  private ballVx = 0;
  private ballVy = 0;
  private ballSpeed = BALL_BASE_SPEED;
  private ballDocked = true;

  private moveAxis: -1 | 0 | 1 = 0;
  private targetPaddleX: number | null = null;
  private physicsPausedForAi = false;

  private score = 0;
  private bestScore: number;
  private level = 1;
  private bricksBroken = 0;
  private bricksTotal = 0;
  private lives = INITIAL_LIVES;
  private combo = 0;
  private elapsedMs = 0;
  private callout: CalloutEvent | null = null;
  private calloutSeq = 0;
  private volleyId = 0;

  constructor(options?: BreakoutEngineOptions) {
    this.bestScore = Math.max(0, options?.initialBestScore ?? 0);
    this.rng = options?.rng ?? Math.random;
    this.bricksTotal = this.bricks.length;
    this.resetBallToPaddle();
  }

  subscribe(listener: (event: BreakoutEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setBestScore(bestScore: number): void {
    this.bestScore = Math.max(this.bestScore, bestScore);
    this.emitHud();
  }

  setPhysicsPausedForAi(paused: boolean): void {
    this.physicsPausedForAi = paused;
  }

  setMoveAxis(axis: -1 | 0 | 1): void {
    this.moveAxis = axis;
    if (axis !== 0) {
      this.targetPaddleX = null;
    }
  }

  setPaddlePositionImmediate(worldX: number): void {
    if (this.phase.kind !== 'playing') {
      return;
    }
    const half = this.paddleWidth / 2;
    this.paddleX = clamp(worldX, half, WORLD_WIDTH - half);
    this.targetPaddleX = null;
    if (this.ballDocked) {
      this.ballX = this.paddleX;
      this.ballY = PADDLE_Y - BALL_RADIUS - 1;
    }
  }

  setTargetPaddleX(worldX: number | null): void {
    if (worldX === null) {
      this.targetPaddleX = null;
      return;
    }
    const half = this.paddleWidth / 2;
    this.targetPaddleX = clamp(worldX, half, WORLD_WIDTH - half);
  }

  start(): void {
    this.phase = { kind: 'playing' };
    this.level = 1;
    this.score = 0;
    this.bricksBroken = 0;
    this.lives = INITIAL_LIVES;
    this.combo = 0;
    this.elapsedMs = 0;
    this.callout = null;
    this.moveAxis = 0;
    this.targetPaddleX = null;
    this.physicsPausedForAi = false;
    this.volleyId = 0;

    this.bricks = buildLevelBricks(1);
    this.bricksTotal = this.bricks.length;
    this.paddleWidth = getLevelPaddleWidth(1);
    this.paddleX = WORLD_WIDTH / 2;
    this.ballSpeed = getLevelSpeed(1);
    this.resetBallToPaddle();

    this.emit({ kind: 'start' });
    this.emit({ kind: 'cue', cue: 'start' });
    this.emitHud();
  }

  launchBall(angleOverrideRad?: number): boolean {
    if (this.phase.kind !== 'playing' || !this.ballDocked) {
      return false;
    }
    const angle =
      angleOverrideRad !== undefined
        ? clamp(angleOverrideRad, -MAX_BOUNCE_ANGLE_RAD, MAX_BOUNCE_ANGLE_RAD)
        : (this.rng() * 0.56 - 0.28) + (this.rng() < 0.5 ? -0.18 : 0.18);

    this.ballDocked = false;
    this.ballVx = Math.sin(angle) * this.ballSpeed;
    this.ballVy = -Math.cos(angle) * this.ballSpeed;
    this.volleyId += 1;
    this.emit({ kind: 'cue', cue: 'rotate' });
    this.emitHud();
    return true;
  }

  pause(): void {
    if (this.phase.kind !== 'playing') {
      return;
    }
    this.moveAxis = 0;
    this.phase = { kind: 'paused' };
    this.emitHud();
  }

  resume(): void {
    if (this.phase.kind !== 'paused') {
      return;
    }
    this.phase = { kind: 'playing' };
    this.emitHud();
  }

  togglePause(): void {
    if (this.phase.kind === 'playing') {
      this.pause();
    } else if (this.phase.kind === 'paused') {
      this.resume();
    }
  }

  requestRestart(): void {
    if (this.phase.kind === 'playing' || this.phase.kind === 'paused') {
      this.moveAxis = 0;
      this.phase = { kind: 'confirm_restart', returnTo: this.phase.kind };
      this.emitHud();
      return;
    }
    this.start();
  }

  confirmRestart(): void {
    this.start();
  }

  cancelRestart(): void {
    if (this.phase.kind !== 'confirm_restart') {
      return;
    }
    this.phase = { kind: this.phase.returnTo };
    this.emitHud();
  }

  tick(deltaMs: number): void {
    if (this.phase.kind !== 'playing' || this.physicsPausedForAi) {
      return;
    }

    const clampedMs = Math.min(Math.max(0, deltaMs), MAX_TICK_MS);
    if (clampedMs === 0) {
      return;
    }

    const prevSeconds = Math.floor(this.elapsedMs / 1000);
    this.elapsedMs += clampedMs;
    const nextSeconds = Math.floor(this.elapsedMs / 1000);

    let remaining = clampedMs;
    let hudDirty = nextSeconds !== prevSeconds;

    while (remaining > 0 && this.phase.kind === 'playing') {
      const stepMs = Math.min(remaining, MAX_SUBSTEP_MS);
      remaining -= stepMs;
      if (this.stepPhysics(stepMs / 1000)) {
        hudDirty = true;
      }
    }

    if (hudDirty && this.phase.kind === 'playing') {
      this.emitHud();
    }
  }

  getHudSnapshot(): BreakoutHudSnapshot {
    return {
      phase: this.phase,
      stats: this.buildStats(),
      callout: this.callout,
      ballDocked: this.ballDocked,
    };
  }

  getRenderFrame(): BreakoutRenderFrame {
    const paddle: BreakoutPaddle = {
      x: this.paddleX,
      y: PADDLE_Y,
      width: this.paddleWidth,
      height: PADDLE_HEIGHT,
    };
    const ball: BreakoutBall = {
      x: this.ballX,
      y: this.ballY,
      vx: this.ballVx,
      vy: this.ballVy,
      radius: BALL_RADIUS,
      speed: this.ballSpeed,
      docked: this.ballDocked,
    };
    return {
      bricks: this.bricks,
      ball,
      paddle,
      phase: this.phase.kind,
      level: this.level,
      lives: this.lives,
      volleyId: this.volleyId,
    };
  }

  private stepPhysics(dtSec: number): boolean {
    let hudDirty = false;
    const halfPaddle = this.paddleWidth / 2;

    if (this.moveAxis !== 0) {
      this.paddleX = clamp(
        this.paddleX + this.moveAxis * PADDLE_MAX_SPEED * dtSec,
        halfPaddle,
        WORLD_WIDTH - halfPaddle,
      );
    } else if (this.targetPaddleX !== null) {
      const diff = this.targetPaddleX - this.paddleX;
      const maxDelta = PADDLE_MAX_SPEED * dtSec;
      if (Math.abs(diff) <= maxDelta) {
        this.paddleX = clamp(this.targetPaddleX, halfPaddle, WORLD_WIDTH - halfPaddle);
      } else {
        this.paddleX = clamp(
          this.paddleX + Math.sign(diff) * maxDelta,
          halfPaddle,
          WORLD_WIDTH - halfPaddle,
        );
      }
    }

    if (this.ballDocked) {
      this.ballX = this.paddleX;
      this.ballY = PADDLE_Y - BALL_RADIUS - 1;
      return hudDirty;
    }

    const prevY = this.ballY;
    this.ballX += this.ballVx * dtSec;
    this.ballY += this.ballVy * dtSec;

    if (this.ballX - BALL_RADIUS <= 0) {
      this.ballX = BALL_RADIUS;
      this.ballVx = Math.abs(this.ballVx);
      this.emit({ kind: 'cue', cue: 'move' });
    } else if (this.ballX + BALL_RADIUS >= WORLD_WIDTH) {
      this.ballX = WORLD_WIDTH - BALL_RADIUS;
      this.ballVx = -Math.abs(this.ballVx);
      this.emit({ kind: 'cue', cue: 'move' });
    }

    if (this.ballY - BALL_RADIUS <= 0) {
      this.ballY = BALL_RADIUS;
      this.ballVy = Math.abs(this.ballVy);
      this.volleyId += 1;
      this.emit({ kind: 'cue', cue: 'move' });
    }

    const paddleLeft = this.paddleX - halfPaddle;
    const paddleRight = this.paddleX + halfPaddle;
    const paddleTop = PADDLE_Y;
    const paddleBottom = PADDLE_Y + PADDLE_HEIGHT;

    if (
      this.ballVy > 0 &&
      prevY + BALL_RADIUS <= paddleBottom &&
      this.ballY + BALL_RADIUS >= paddleTop &&
      this.ballY - BALL_RADIUS <= paddleBottom &&
      this.ballX + BALL_RADIUS >= paddleLeft &&
      this.ballX - BALL_RADIUS <= paddleRight
    ) {
      const hitOffset = clamp((this.ballX - this.paddleX) / halfPaddle, -1, 1);
      const bounceAngle = hitOffset * MAX_BOUNCE_ANGLE_RAD;
      this.ballY = paddleTop - BALL_RADIUS - 0.5;
      this.ballVx = Math.sin(bounceAngle) * this.ballSpeed;
      this.ballVy = -Math.cos(bounceAngle) * this.ballSpeed;
      this.combo = 0;
      this.emit({ kind: 'paddleHit', x: this.ballX, y: paddleTop });
      this.emit({ kind: 'cue', cue: 'softDrop' });
      hudDirty = true;
    }

    if (this.resolveBrickCollision()) {
      hudDirty = true;
    }

    if (this.ballY - BALL_RADIUS > WORLD_HEIGHT) {
      this.handleLifeLost();
      return true;
    }

    return hudDirty;
  }

  private resolveBrickCollision(): boolean {
    for (let i = 0; i < this.bricks.length; i += 1) {
      const brick = this.bricks[i]!;
      const closestX = clamp(this.ballX, brick.x, brick.x + brick.width);
      const closestY = clamp(this.ballY, brick.y, brick.y + brick.height);
      const dx = this.ballX - closestX;
      const dy = this.ballY - closestY;
      const distSq = dx * dx + dy * dy;

      if (distSq > BALL_RADIUS * BALL_RADIUS) {
        continue;
      }

      const overlapLeft = this.ballX + BALL_RADIUS - brick.x;
      const overlapRight = brick.x + brick.width - (this.ballX - BALL_RADIUS);
      const overlapTop = this.ballY + BALL_RADIUS - brick.y;
      const overlapBottom = brick.y + brick.height - (this.ballY - BALL_RADIUS);
      const minOverlapX = Math.min(overlapLeft, overlapRight);
      const minOverlapY = Math.min(overlapTop, overlapBottom);

      if (minOverlapX < minOverlapY) {
        this.ballVx = -this.ballVx;
        this.ballX += overlapLeft < overlapRight ? -minOverlapX : minOverlapX;
      } else {
        this.ballVy = -this.ballVy;
        this.ballY += overlapTop < overlapBottom ? -minOverlapY : minOverlapY;
      }

      this.normalizeBallVelocity();

      const nextHp = brick.hp - 1;
      const destroyed = nextHp <= 0;

      if (destroyed) {
        this.bricks = [...this.bricks.slice(0, i), ...this.bricks.slice(i + 1)];
        this.bricksBroken += 1;
        this.combo += 1;
        const comboBonus = Math.min(4, Math.floor((this.combo - 1) / 3));
        const earned = brick.points * (1 + comboBonus * 0.25);
        this.score += Math.round(earned);
        if (this.score > this.bestScore) {
          this.bestScore = this.score;
        }
        this.ballSpeed = Math.min(BALL_MAX_SPEED, this.ballSpeed + 2.5);
        this.normalizeBallVelocity();

        if (this.combo >= 4 && this.combo % 2 === 0) {
          this.calloutSeq += 1;
          this.callout = {
            id: this.calloutSeq,
            label: `COMBO ×${this.combo}`,
            points: Math.round(earned),
            accent: this.combo >= 8 ? 'tetris' : 'secondary',
          };
        }

        this.emit({
          kind: 'brickHit',
          x: brick.x,
          y: brick.y,
          width: brick.width,
          height: brick.height,
          color: brick.color,
          destroyed: true,
          combo: this.combo,
        });
        this.emit({ kind: 'cue', cue: this.combo >= 6 ? 'tetris' : 'clear' });
      } else {
        const updatedBrick: BreakoutBrick = { ...brick, hp: nextHp };
        this.bricks = [...this.bricks.slice(0, i), updatedBrick, ...this.bricks.slice(i + 1)];
        this.score += 15;
        if (this.score > this.bestScore) {
          this.bestScore = this.score;
        }
        this.emit({
          kind: 'brickHit',
          x: brick.x,
          y: brick.y,
          width: brick.width,
          height: brick.height,
          color: brick.color,
          destroyed: false,
          combo: this.combo,
        });
        this.emit({ kind: 'cue', cue: 'hold' });
      }

      if (this.ballVy > 0) {
        this.volleyId += 1;
      }

      if (this.bricks.length === 0) {
        this.advanceLevel();
      }

      return true;
    }

    return false;
  }

  private normalizeBallVelocity(): void {
    const mag = Math.hypot(this.ballVx, this.ballVy);
    if (mag < 1e-6) {
      this.ballVx = this.ballSpeed * 0.35;
      this.ballVy = -this.ballSpeed * 0.93;
      return;
    }
    let nx = this.ballVx / mag;
    let ny = this.ballVy / mag;
    if (Math.abs(ny) < MIN_VERTICAL_RATIO) {
      const signY = ny >= 0 ? 1 : -1;
      const signX = nx >= 0 ? 1 : -1;
      ny = signY * MIN_VERTICAL_RATIO;
      nx = signX * Math.sqrt(1 - ny * ny);
    }
    this.ballVx = nx * this.ballSpeed;
    this.ballVy = ny * this.ballSpeed;
  }

  private advanceLevel(): void {
    const bonus = 250 * this.level;
    this.score += bonus;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
    }
    this.level += 1;
    this.combo = 0;
    this.paddleWidth = getLevelPaddleWidth(this.level);
    this.ballSpeed = getLevelSpeed(this.level);
    this.bricks = buildLevelBricks(this.level);
    this.bricksTotal = this.bricks.length;
    this.resetBallToPaddle();

    this.calloutSeq += 1;
    this.callout = {
      id: this.calloutSeq,
      label: `FASE ${this.level}`,
      points: bonus,
      accent: 'tetris',
    };

    this.emit({ kind: 'levelClear', nextLevel: this.level });
    this.emit({ kind: 'cue', cue: 'levelUp' });
  }

  private handleLifeLost(): void {
    this.lives = Math.max(0, this.lives - 1);
    this.combo = 0;
    this.emit({ kind: 'lifeLost', livesRemaining: this.lives });

    if (this.lives <= 0) {
      const isNewRecord = this.score > 0 && this.score >= this.bestScore;
      this.phase = { kind: 'gameover', isNewRecord };
      this.emit({ kind: 'gameOver', isNewRecord, score: this.score });
      this.emit({ kind: 'cue', cue: 'gameOver' });
      this.emitHud();
      return;
    }

    this.emit({ kind: 'cue', cue: 'impact' });
    this.resetBallToPaddle();
    this.emitHud();
  }

  private resetBallToPaddle(): void {
    const half = this.paddleWidth / 2;
    this.paddleX = clamp(this.paddleX, half, WORLD_WIDTH - half);
    this.ballDocked = true;
    this.ballX = this.paddleX;
    this.ballY = PADDLE_Y - BALL_RADIUS - 1;
    this.ballVx = 0;
    this.ballVy = 0;
  }

  private buildStats(): BreakoutStats {
    return {
      score: this.score,
      bestScore: this.bestScore,
      level: this.level,
      bricksBroken: this.bricksBroken,
      bricksRemaining: this.bricks.length,
      bricksTotal: this.bricksTotal,
      lives: this.lives,
      combo: this.combo,
      elapsedMs: this.elapsedMs,
    };
  }

  private emitHud(): void {
    this.emit({ kind: 'hud', snapshot: this.getHudSnapshot() });
  }

  private emit(event: BreakoutEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
