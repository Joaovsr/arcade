import { getPieceCells } from '../engine/tetrominoes';
import {
  BOARD_COLS,
  BOARD_VISIBLE_ROWS,
  type ActivePiece,
  type EngineEvent,
  type RenderFrame,
} from '../engine/types';
import type { EffectsIntensity } from '../storage/types';
import { drawGhostPiece } from './GhostPiece';
import { ParticleSystem } from './ParticleSystem';
import { drawBlock, drawPiece, traceRoundedRect } from './Tetromino';

export interface BoardThemeColors {
  readonly boardBg: string;
  readonly gridLine: string;
  readonly accentPrimary: string;
  readonly accentSecondary: string;
}

export interface BoardRenderOptions {
  readonly showGhost: boolean;
  readonly particles: boolean;
  readonly effectsIntensity: EffectsIntensity;
  readonly reducedMotion: boolean;
  readonly themeColors: BoardThemeColors;
}

interface LockFlash {
  readonly x: number;
  readonly y: number;
  ageMs: number;
  readonly durationMs: number;
}

interface LineClearFlash {
  readonly rows: readonly number[];
  readonly isTetris: boolean;
  ageMs: number;
  readonly durationMs: number;
}

interface DropBump {
  ageMs: number;
  readonly durationMs: number;
  readonly amplitude: number;
}

const DEFAULT_OPTIONS: BoardRenderOptions = {
  showGhost: true,
  particles: true,
  effectsIntensity: 'normal',
  reducedMotion: false,
  themeColors: {
    boardBg: '#090D16',
    gridLine: 'rgba(148, 163, 184, 0.08)',
    accentPrimary: '#22D3EE',
    accentSecondary: '#A78BFA',
  },
};

const MAX_DELTA_MS = 64;

export class BoardRenderer {
  private options: BoardRenderOptions;
  private readonly particleSystem = new ParticleSystem();
  private lockFlashes: LockFlash[] = [];
  private lineClears: LineClearFlash[] = [];
  private dropBump: DropBump | null = null;
  private tetrisPulseAgeMs = 0;
  private tetrisPulseDurationMs = 0;
  private aiTarget: ActivePiece | null = null;

  constructor(options?: BoardRenderOptions) {
    this.options = options ?? DEFAULT_OPTIONS;
  }

  setOptions(options: BoardRenderOptions): void {
    this.options = options;
    if (!this.canRenderParticles()) {
      this.particleSystem.clear();
    }
    if (this.options.reducedMotion || this.options.effectsIntensity === 'off') {
      this.dropBump = null;
      this.tetrisPulseDurationMs = 0;
      this.tetrisPulseAgeMs = 0;
    }
    if (this.options.effectsIntensity === 'off') {
      this.lockFlashes = [];
      this.lineClears = [];
    }
  }

  setAiTarget(target: ActivePiece | null): void {
    this.aiTarget = target;
  }

  resetEffects(): void {
    this.particleSystem.clear();
    this.lockFlashes = [];
    this.lineClears = [];
    this.dropBump = null;
    this.tetrisPulseAgeMs = 0;
    this.tetrisPulseDurationMs = 0;
  }

  onEngineEvent(event: EngineEvent, cellSize: number): void {
    const scale = this.getEffectScale();

    switch (event.kind) {
      case 'lock': {
        if (scale > 0) {
          for (const cell of event.cells) {
            if (cell.y >= 0 && cell.y < BOARD_VISIBLE_ROWS && cell.x >= 0 && cell.x < BOARD_COLS) {
              this.lockFlashes.push({
                x: cell.x,
                y: cell.y,
                ageMs: 0,
                durationMs: 180,
              });
            }
          }
        }
        if (this.canRenderParticles()) {
          this.particleSystem.spawnLockDust(event.cells, event.piece, cellSize);
        }
        break;
      }
      case 'hardDrop': {
        if (scale > 0) {
          for (const cell of event.cells) {
            if (cell.y >= 0 && cell.y < BOARD_VISIBLE_ROWS && cell.x >= 0 && cell.x < BOARD_COLS) {
              this.lockFlashes.push({
                x: cell.x,
                y: cell.y,
                ageMs: 0,
                durationMs: 220,
              });
            }
          }
          if (!this.options.reducedMotion) {
            const amplitude = Math.min(5.5, (2 + event.distance * 0.18) * scale);
            this.dropBump = {
              ageMs: 0,
              durationMs: 135,
              amplitude,
            };
          }
        }
        if (this.canRenderParticles()) {
          this.particleSystem.spawnLockDust(event.cells, event.piece, cellSize);
        }
        break;
      }
      case 'lineClear': {
        const isTetris = event.clearKind === 'tetris';
        if (scale > 0) {
          this.lineClears.push({
            rows: event.rows,
            isTetris,
            ageMs: 0,
            durationMs: isTetris ? 420 : 260,
          });
          if (isTetris && !this.options.reducedMotion) {
            this.tetrisPulseAgeMs = 0;
            this.tetrisPulseDurationMs = 460;
          }
        }
        if (this.canRenderParticles()) {
          const accentColor = isTetris
            ? this.options.themeColors.accentSecondary
            : this.options.themeColors.accentPrimary;
          this.particleSystem.spawnLineClear(
            event.rows,
            BOARD_COLS,
            cellSize,
            isTetris,
            accentColor,
          );
        }
        break;
      }
      case 'start':
        this.resetEffects();
        break;
      case 'hud':
      case 'move':
      case 'rotate':
      case 'softDrop':
      case 'levelUp':
      case 'hold':
      case 'gameOver':
        break;
    }
  }

  render(
    ctx: CanvasRenderingContext2D,
    frame: RenderFrame,
    cellSize: number,
    deltaMs: number,
  ): void {
    const dt = Math.max(0, Math.min(deltaMs, MAX_DELTA_MS));
    this.advanceEffects(dt);

    const boardWidth = BOARD_COLS * cellSize;
    const boardHeight = BOARD_VISIBLE_ROWS * cellSize;
    const effectScale = this.getEffectScale();
    const glowIntensity = this.getGlowIntensity();
    const bumpY = this.computeBumpOffset();

    ctx.save();
    ctx.fillStyle = this.options.themeColors.boardBg;
    ctx.fillRect(0, 0, boardWidth, boardHeight);

    this.renderTetrisBoardPulse(ctx, boardWidth, boardHeight, effectScale);

    ctx.beginPath();
    ctx.rect(0, 0, boardWidth, boardHeight);
    ctx.clip();

    if (bumpY !== 0) {
      ctx.translate(0, bumpY);
    }

    this.renderGrid(ctx, boardWidth, boardHeight, cellSize);
    this.renderLockedCells(ctx, frame, cellSize, glowIntensity, effectScale);

    if (
      this.options.showGhost &&
      frame.active !== null &&
      frame.ghostY !== null &&
      frame.ghostY !== frame.active.y
    ) {
      drawGhostPiece(ctx, frame.active, frame.ghostY, cellSize);
    }

    if (this.aiTarget !== null && frame.phase === 'playing') {
      this.renderAiTarget(ctx, this.aiTarget, cellSize);
    }

    if (frame.active !== null) {
      drawPiece(ctx, frame.active, cellSize, {
        glowIntensity,
        lockProgress: frame.lockProgress,
      });
    }

    this.renderLineClearFlashes(ctx, boardWidth, cellSize, effectScale);

    if (this.canRenderParticles()) {
      this.particleSystem.render(ctx);
    }

    ctx.restore();
  }

  private canRenderParticles(): boolean {
    return (
      this.options.particles &&
      !this.options.reducedMotion &&
      this.options.effectsIntensity !== 'off'
    );
  }

  private getEffectScale(): number {
    if (this.options.effectsIntensity === 'off') {
      return 0;
    }
    return this.options.effectsIntensity === 'subtle' ? 0.55 : 1;
  }

  private getGlowIntensity(): number {
    if (this.options.effectsIntensity === 'off') {
      return 0;
    }
    return this.options.effectsIntensity === 'subtle' ? 0.25 : 0.45;
  }

  private advanceEffects(dt: number): void {
    if (dt <= 0) {
      return;
    }

    if (this.lockFlashes.length > 0) {
      let writeIndex = 0;
      for (let i = 0; i < this.lockFlashes.length; i++) {
        const flash = this.lockFlashes[i];
        if (flash === undefined) {
          continue;
        }
        flash.ageMs += dt;
        if (flash.ageMs < flash.durationMs) {
          this.lockFlashes[writeIndex] = flash;
          writeIndex += 1;
        }
      }
      this.lockFlashes.length = writeIndex;
    }

    if (this.lineClears.length > 0) {
      let writeIndex = 0;
      for (let i = 0; i < this.lineClears.length; i++) {
        const clear = this.lineClears[i];
        if (clear === undefined) {
          continue;
        }
        clear.ageMs += dt;
        if (clear.ageMs < clear.durationMs) {
          this.lineClears[writeIndex] = clear;
          writeIndex += 1;
        }
      }
      this.lineClears.length = writeIndex;
    }

    if (this.dropBump !== null) {
      this.dropBump.ageMs += dt;
      if (this.dropBump.ageMs >= this.dropBump.durationMs) {
        this.dropBump = null;
      }
    }

    if (this.tetrisPulseDurationMs > 0) {
      this.tetrisPulseAgeMs += dt;
      if (this.tetrisPulseAgeMs >= this.tetrisPulseDurationMs) {
        this.tetrisPulseAgeMs = 0;
        this.tetrisPulseDurationMs = 0;
      }
    }

    if (this.canRenderParticles()) {
      this.particleSystem.update(dt);
    }
  }

  private computeBumpOffset(): number {
    if (
      this.dropBump === null ||
      this.options.reducedMotion ||
      this.options.effectsIntensity === 'off'
    ) {
      return 0;
    }
    const t = Math.min(1, this.dropBump.ageMs / this.dropBump.durationMs);
    return this.dropBump.amplitude * Math.sin(t * Math.PI) * Math.pow(1 - t, 1.3);
  }

  private renderTetrisBoardPulse(
    ctx: CanvasRenderingContext2D,
    boardWidth: number,
    boardHeight: number,
    effectScale: number,
  ): void {
    if (
      this.tetrisPulseDurationMs <= 0 ||
      this.options.reducedMotion ||
      effectScale <= 0
    ) {
      return;
    }

    const t = Math.min(1, this.tetrisPulseAgeMs / this.tetrisPulseDurationMs);
    const alpha = Math.sin(t * Math.PI) * (1 - t * 0.45) * 0.22 * effectScale;
    if (alpha <= 0.005) {
      return;
    }

    ctx.save();
    const grad = ctx.createLinearGradient(0, 0, boardWidth, boardHeight);
    grad.addColorStop(0, this.options.themeColors.accentSecondary);
    grad.addColorStop(0.5, this.options.themeColors.accentPrimary);
    grad.addColorStop(1, this.options.themeColors.accentSecondary);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, boardWidth, boardHeight);
    ctx.restore();
  }

  private renderGrid(
    ctx: CanvasRenderingContext2D,
    boardWidth: number,
    boardHeight: number,
    cellSize: number,
  ): void {
    ctx.save();
    ctx.strokeStyle = this.options.themeColors.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();

    for (let x = 1; x < BOARD_COLS; x++) {
      const px = Math.floor(x * cellSize) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, boardHeight);
    }

    for (let y = 1; y < BOARD_VISIBLE_ROWS; y++) {
      const py = Math.floor(y * cellSize) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(boardWidth, py);
    }

    ctx.stroke();
    ctx.restore();
  }

  private renderAiTarget(
    ctx: CanvasRenderingContext2D,
    target: ActivePiece,
    cellSize: number,
  ): void {
    const cells = getPieceCells(target.kind, target.rotation);
    const color = this.options.themeColors.accentSecondary || '#22D3EE';
    const inset = cellSize >= 8 ? 1.5 : 0.75;
    const bw = Math.max(2, cellSize - inset * 2);
    const radius = Math.min(bw / 2, Math.max(2, Math.round(cellSize * 0.14)));
    const dashLen = Math.max(2.5, cellSize * 0.16);
    const gapLen = Math.max(2, cellSize * 0.12);
    const tickLen = Math.max(3, Math.min(6, cellSize * 0.22));
    const outlineWidth = Math.max(1, Math.min(1.5, cellSize * 0.05));
    const tickWidth = Math.max(1.25, Math.min(2, cellSize * 0.065));

    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = color;

    for (const cell of cells) {
      const gx = target.x + cell.x;
      const gy = target.y + cell.y;
      if (gy < 0 || gy >= BOARD_VISIBLE_ROWS || gx < 0 || gx >= BOARD_COLS) {
        continue;
      }

      const bx = gx * cellSize + inset;
      const by = gy * cellSize + inset;

      traceRoundedRect(ctx, bx, by, bw, bw, radius);
      ctx.globalAlpha = 0.1;
      ctx.fill();

      ctx.globalAlpha = 0.78;
      ctx.lineWidth = outlineWidth;
      ctx.setLineDash([dashLen, gapLen]);
      traceRoundedRect(ctx, bx, by, bw, bw, radius);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.globalAlpha = 0.96;
      ctx.lineWidth = tickWidth;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bx, by + tickLen);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx + tickLen, by);

      ctx.moveTo(bx + bw - tickLen, by);
      ctx.lineTo(bx + bw, by);
      ctx.lineTo(bx + bw, by + tickLen);

      ctx.moveTo(bx + bw, by + bw - tickLen);
      ctx.lineTo(bx + bw, by + bw);
      ctx.lineTo(bx + bw - tickLen, by + bw);

      ctx.moveTo(bx + tickLen, by + bw);
      ctx.lineTo(bx, by + bw);
      ctx.lineTo(bx, by + bw - tickLen);
      ctx.stroke();
    }

    ctx.restore();
  }

  private renderLockedCells(
    ctx: CanvasRenderingContext2D,
    frame: RenderFrame,
    cellSize: number,
    glowIntensity: number,
    effectScale: number,
  ): void {
    const flashBoostByCell = new Map<number, number>();
    if (effectScale > 0 && this.lockFlashes.length > 0) {
      for (const flash of this.lockFlashes) {
        const key = flash.y * BOARD_COLS + flash.x;
        const progress = 1 - Math.min(1, flash.ageMs / flash.durationMs);
        const boost = progress * progress * 0.58 * effectScale;
        const existing = flashBoostByCell.get(key) ?? 0;
        if (boost > existing) {
          flashBoostByCell.set(key, boost);
        }
      }
    }

    const lockedGlow = glowIntensity * 0.52;

    for (let y = 0; y < BOARD_VISIBLE_ROWS; y++) {
      const row = frame.grid[y];
      if (row === undefined) {
        continue;
      }
      for (let x = 0; x < BOARD_COLS; x++) {
        const cell = row[x];
        if (cell === null || cell === undefined) {
          continue;
        }
        const highlightBoost = flashBoostByCell.get(y * BOARD_COLS + x) ?? 0;
        drawBlock(ctx, x * cellSize, y * cellSize, cellSize, cell, {
          glowIntensity: lockedGlow,
          highlightBoost,
        });
      }
    }

    if (effectScale > 0 && flashBoostByCell.size > 0) {
      const inset = cellSize >= 8 ? 1 : 0.5;
      const bw = Math.max(2, cellSize - inset * 2);
      const radius = Math.min(bw / 2, Math.max(2, Math.round(cellSize * 0.16)));

      ctx.save();
      for (const [key, boost] of flashBoostByCell) {
        if (boost <= 0.02) {
          continue;
        }
        const y = Math.floor(key / BOARD_COLS);
        const x = key % BOARD_COLS;
        ctx.globalAlpha = boost * 0.45;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.25;
        traceRoundedRect(ctx, x * cellSize + inset, y * cellSize + inset, bw, bw, radius);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private renderLineClearFlashes(
    ctx: CanvasRenderingContext2D,
    boardWidth: number,
    cellSize: number,
    effectScale: number,
  ): void {
    if (effectScale <= 0 || this.lineClears.length === 0) {
      return;
    }

    ctx.save();
    for (const clear of this.lineClears) {
      const t = Math.min(1, clear.ageMs / clear.durationMs);
      const alpha = Math.pow(1 - t, 1.35) * effectScale;
      if (alpha <= 0.005) {
        continue;
      }

      for (const row of clear.rows) {
        if (row < 0 || row >= BOARD_VISIBLE_ROWS) {
          continue;
        }
        const ry = row * cellSize;

        if (this.options.reducedMotion) {
          ctx.globalAlpha = alpha * (clear.isTetris ? 0.42 : 0.3);
          ctx.fillStyle = clear.isTetris
            ? this.options.themeColors.accentSecondary
            : this.options.themeColors.accentPrimary;
          ctx.fillRect(0, ry, boardWidth, cellSize);
          continue;
        }

        if (clear.isTetris) {
          const baseGrad = ctx.createLinearGradient(0, ry, boardWidth, ry);
          baseGrad.addColorStop(0, this.options.themeColors.accentSecondary);
          baseGrad.addColorStop(0.5, '#F8FAFC');
          baseGrad.addColorStop(1, this.options.themeColors.accentPrimary);
          ctx.globalAlpha = alpha * 0.56;
          ctx.fillStyle = baseGrad;
          ctx.fillRect(0, ry, boardWidth, cellSize);

          const sweepWidth = boardWidth * 0.48;
          const sweepCenter = (t * 1.5 - 0.25) * boardWidth;
          const sweepGrad = ctx.createLinearGradient(
            sweepCenter - sweepWidth / 2,
            ry,
            sweepCenter + sweepWidth / 2,
            ry,
          );
          sweepGrad.addColorStop(0, 'rgba(167, 139, 250, 0)');
          sweepGrad.addColorStop(0.35, 'rgba(34, 211, 238, 0.85)');
          sweepGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.98)');
          sweepGrad.addColorStop(0.65, 'rgba(167, 139, 250, 0.85)');
          sweepGrad.addColorStop(1, 'rgba(34, 211, 238, 0)');
          ctx.globalAlpha = alpha * 0.88;
          ctx.fillStyle = sweepGrad;
          ctx.fillRect(0, ry, boardWidth, cellSize);
        } else {
          const baseGrad = ctx.createLinearGradient(0, ry, boardWidth, ry);
          baseGrad.addColorStop(0, this.options.themeColors.accentPrimary);
          baseGrad.addColorStop(0.5, '#FFFFFF');
          baseGrad.addColorStop(1, this.options.themeColors.accentPrimary);
          ctx.globalAlpha = alpha * 0.42;
          ctx.fillStyle = baseGrad;
          ctx.fillRect(0, ry, boardWidth, cellSize);

          const sweepWidth = boardWidth * 0.36;
          const sweepCenter = (t * 1.4 - 0.2) * boardWidth;
          const sweepGrad = ctx.createLinearGradient(
            sweepCenter - sweepWidth / 2,
            ry,
            sweepCenter + sweepWidth / 2,
            ry,
          );
          sweepGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
          sweepGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.92)');
          sweepGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.globalAlpha = alpha * 0.72;
          ctx.fillStyle = sweepGrad;
          ctx.fillRect(0, ry, boardWidth, cellSize);
        }
      }
    }
    ctx.restore();
  }
}
