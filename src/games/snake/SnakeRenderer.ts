import type { GridPoint } from '../../engine/types';
import type { BoardThemeColors } from '../../renderer/BoardRenderer';
import { ParticleSystem } from '../../renderer/ParticleSystem';
import { traceRoundedRect } from '../../renderer/Tetromino';
import type { EffectsIntensity } from '../../storage/types';
import {
  SNAKE_COLS,
  SNAKE_ROWS,
  type SnakeAiTarget,
  type SnakeDirection,
  type SnakeEvent,
  type SnakeRenderFrame,
} from './types';

export interface SnakeRenderOptions {
  readonly particles: boolean;
  readonly effectsIntensity: EffectsIntensity;
  readonly reducedMotion: boolean;
  readonly themeColors: BoardThemeColors;
}

interface EatRipple {
  readonly x: number;
  readonly y: number;
  readonly levelUp: boolean;
  ageMs: number;
  readonly durationMs: number;
}

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

interface SegmentPoint {
  readonly x: number;
  readonly y: number;
}

const DEFAULT_OPTIONS: SnakeRenderOptions = {
  particles: true,
  effectsIntensity: 'normal',
  reducedMotion: false,
  themeColors: {
    boardBg: '#090D16',
    gridLine: 'rgba(148, 163, 184, 0.08)',
    accentPrimary: '#A78BFA',
    accentSecondary: '#22D3EE',
  },
};

const MAX_DELTA_MS = 64;
const AI_CYAN = '#22D3EE';

const HEAD_FILL: Rgb = { r: 74, g: 222, b: 128 };
const TAIL_FILL: Rgb = { r: 34, g: 211, b: 238 };
const HEAD_LIGHT: Rgb = { r: 187, g: 247, b: 208 };
const TAIL_LIGHT: Rgb = { r: 165, g: 243, b: 252 };
const HEAD_DARK: Rgb = { r: 21, g: 128, b: 61 };
const TAIL_DARK: Rgb = { r: 14, g: 116, b: 144 };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerpRgb(from: Rgb, to: Rgb, t: number): string {
  const k = clamp(t, 0, 1);
  const r = Math.round(from.r + (to.r - from.r) * k);
  const g = Math.round(from.g + (to.g - from.g) * k);
  const b = Math.round(from.b + (to.b - from.b) * k);
  return `rgb(${r}, ${g}, ${b})`;
}

function isInBounds(point: GridPoint): boolean {
  return (
    point.x >= 0 &&
    point.x < SNAKE_COLS &&
    point.y >= 0 &&
    point.y < SNAKE_ROWS
  );
}

export class SnakeRenderer {
  private options: SnakeRenderOptions;
  private readonly particleSystem = new ParticleSystem();
  private eatRipples: EatRipple[] = [];
  private levelPulseAgeMs = 0;
  private levelPulseDurationMs = 0;
  private elapsedMs = 0;
  private aiTarget: SnakeAiTarget | null = null;

  constructor(options?: SnakeRenderOptions) {
    this.options = options ?? DEFAULT_OPTIONS;
  }

  setOptions(options: SnakeRenderOptions): void {
    this.options = options;
    if (!this.canRenderParticles()) {
      this.particleSystem.clear();
    }
    if (this.options.reducedMotion || this.options.effectsIntensity === 'off') {
      this.levelPulseAgeMs = 0;
      this.levelPulseDurationMs = 0;
    }
    if (this.options.effectsIntensity === 'off') {
      this.eatRipples = [];
    }
  }

  setAiTarget(target: SnakeAiTarget | null): void {
    this.aiTarget = target;
  }

  resetEffects(): void {
    this.particleSystem.clear();
    this.eatRipples = [];
    this.levelPulseAgeMs = 0;
    this.levelPulseDurationMs = 0;
  }

  onSnakeEvent(event: SnakeEvent, cellSize: number): void {
    const scale = this.getEffectScale();

    switch (event.kind) {
      case 'eat': {
        if (scale > 0 && isInBounds(event.cell)) {
          this.eatRipples.push({
            x: event.cell.x,
            y: event.cell.y,
            levelUp: event.levelUp,
            ageMs: 0,
            durationMs: event.levelUp ? 360 : 250,
          });
          if (event.levelUp && !this.options.reducedMotion) {
            this.levelPulseAgeMs = 0;
            this.levelPulseDurationMs = 460;
          }
        }
        if (this.canRenderParticles() && isInBounds(event.cell)) {
          this.particleSystem.spawnLockDust(
            [event.cell, event.cell, event.cell],
            'Z',
            cellSize,
          );
          this.particleSystem.spawnLockDust(
            [event.cell, event.cell],
            'S',
            cellSize,
          );
          if (event.levelUp) {
            this.particleSystem.spawnLockDust([event.cell], 'I', cellSize);
          }
        }
        break;
      }
      case 'start':
        this.resetEffects();
        break;
      case 'hud':
      case 'cue':
      case 'gameOver':
        break;
    }
  }

  render(
    ctx: CanvasRenderingContext2D,
    frame: SnakeRenderFrame,
    cellSize: number,
    deltaMs: number,
  ): void {
    const dt = Math.max(0, Math.min(deltaMs, MAX_DELTA_MS));
    this.advanceEffects(dt);

    const boardWidth = SNAKE_COLS * cellSize;
    const boardHeight = SNAKE_ROWS * cellSize;
    const effectScale = this.getEffectScale();
    const glowIntensity = this.getGlowIntensity();

    ctx.save();
    ctx.fillStyle = this.options.themeColors.boardBg;
    ctx.fillRect(0, 0, boardWidth, boardHeight);

    this.renderLevelPulse(ctx, boardWidth, boardHeight, effectScale);

    ctx.beginPath();
    ctx.rect(0, 0, boardWidth, boardHeight);
    ctx.clip();

    this.renderGrid(ctx, boardWidth, boardHeight, cellSize);
    this.renderEatRipples(ctx, cellSize, effectScale);

    if (this.aiTarget !== null && frame.phase === 'playing') {
      this.renderAiTarget(ctx, this.aiTarget, frame.segments[0] ?? null, cellSize);
    }

    if (isInBounds(frame.food)) {
      this.renderFood(ctx, frame.food, cellSize, glowIntensity, effectScale);
    }

    if (frame.segments.length > 0) {
      this.renderSnake(ctx, frame, cellSize, glowIntensity);
    }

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
    return this.options.effectsIntensity === 'subtle' ? 0.25 : 0.48;
  }

  private advanceEffects(dt: number): void {
    if (dt <= 0) {
      return;
    }

    this.elapsedMs += dt;

    if (this.eatRipples.length > 0) {
      let writeIndex = 0;
      for (let i = 0; i < this.eatRipples.length; i++) {
        const ripple = this.eatRipples[i];
        if (ripple === undefined) {
          continue;
        }
        ripple.ageMs += dt;
        if (ripple.ageMs < ripple.durationMs) {
          this.eatRipples[writeIndex] = ripple;
          writeIndex += 1;
        }
      }
      this.eatRipples.length = writeIndex;
    }

    if (this.levelPulseDurationMs > 0) {
      this.levelPulseAgeMs += dt;
      if (this.levelPulseAgeMs >= this.levelPulseDurationMs) {
        this.levelPulseAgeMs = 0;
        this.levelPulseDurationMs = 0;
      }
    }

    if (this.canRenderParticles()) {
      this.particleSystem.update(dt);
    }
  }

  private renderLevelPulse(
    ctx: CanvasRenderingContext2D,
    boardWidth: number,
    boardHeight: number,
    effectScale: number,
  ): void {
    if (
      this.levelPulseDurationMs <= 0 ||
      this.options.reducedMotion ||
      effectScale <= 0
    ) {
      return;
    }

    const t = Math.min(1, this.levelPulseAgeMs / this.levelPulseDurationMs);
    const alpha = Math.sin(t * Math.PI) * (1 - t * 0.45) * 0.18 * effectScale;
    if (alpha <= 0.005) {
      return;
    }

    ctx.save();
    const grad = ctx.createLinearGradient(0, 0, boardWidth, boardHeight);
    grad.addColorStop(0, '#4ADE80');
    grad.addColorStop(0.5, AI_CYAN);
    grad.addColorStop(1, '#4ADE80');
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

    for (let x = 1; x < SNAKE_COLS; x++) {
      const px = Math.floor(x * cellSize) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, boardHeight);
    }

    for (let y = 1; y < SNAKE_ROWS; y++) {
      const py = Math.floor(y * cellSize) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(boardWidth, py);
    }

    ctx.stroke();
    ctx.restore();
  }

  private renderEatRipples(
    ctx: CanvasRenderingContext2D,
    cellSize: number,
    effectScale: number,
  ): void {
    if (effectScale <= 0 || this.eatRipples.length === 0) {
      return;
    }

    ctx.save();
    for (const ripple of this.eatRipples) {
      const t = clamp(ripple.ageMs / ripple.durationMs, 0, 1);
      const alpha = (1 - t) * (1 - t) * 0.55 * effectScale;
      if (alpha <= 0.01) {
        continue;
      }

      const cx = (ripple.x + 0.5) * cellSize;
      const cy = (ripple.y + 0.5) * cellSize;

      if (this.options.reducedMotion) {
        const inset = cellSize * 0.14;
        const size = Math.max(2, cellSize - inset * 2);
        ctx.globalAlpha = alpha * 0.5;
        ctx.fillStyle = ripple.levelUp ? '#4ADE80' : '#F87171';
        traceRoundedRect(
          ctx,
          ripple.x * cellSize + inset,
          ripple.y * cellSize + inset,
          size,
          size,
          Math.max(2, size * 0.24),
        );
        ctx.fill();
        continue;
      }

      const expand = cellSize * (0.65 + t * (ripple.levelUp ? 1.15 : 0.8));
      const half = expand / 2;
      const radius = Math.min(half, Math.max(3, expand * 0.28));

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = ripple.levelUp ? '#4ADE80' : '#F87171';
      ctx.lineWidth = Math.max(1.2, cellSize * 0.075 * (1 - t * 0.4));
      traceRoundedRect(ctx, cx - half, cy - half, expand, expand, radius);
      ctx.stroke();
    }
    ctx.restore();
  }

  private renderAiTarget(
    ctx: CanvasRenderingContext2D,
    target: SnakeAiTarget,
    head: GridPoint | null,
    cellSize: number,
  ): void {
    ctx.save();
    ctx.strokeStyle = AI_CYAN;
    ctx.fillStyle = AI_CYAN;

    if (target.path.length > 0) {
      const dashLen = Math.max(2.5, cellSize * 0.18);
      const gapLen = Math.max(2.5, cellSize * 0.16);
      const dotRadius = Math.max(1.5, cellSize * 0.095);

      ctx.beginPath();
      let hasStarted = false;
      if (head !== null && isInBounds(head)) {
        ctx.moveTo((head.x + 0.5) * cellSize, (head.y + 0.5) * cellSize);
        hasStarted = true;
      }

      for (const node of target.path) {
        if (!isInBounds(node)) {
          continue;
        }
        const cx = (node.x + 0.5) * cellSize;
        const cy = (node.y + 0.5) * cellSize;
        if (!hasStarted) {
          ctx.moveTo(cx, cy);
          hasStarted = true;
        } else {
          ctx.lineTo(cx, cy);
        }
      }

      if (hasStarted) {
        ctx.globalAlpha = 0.48;
        ctx.lineWidth = Math.max(1.15, cellSize * 0.065);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash([dashLen, gapLen]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      for (let i = 0; i < target.path.length; i++) {
        const node = target.path[i];
        if (node === undefined || !isInBounds(node)) {
          continue;
        }
        const cx = (node.x + 0.5) * cellSize;
        const cy = (node.y + 0.5) * cellSize;
        const isLast = i === target.path.length - 1;
        ctx.globalAlpha = isLast ? 0.72 : 0.42;
        ctx.beginPath();
        ctx.arc(cx, cy, isLast ? dotRadius * 1.2 : dotRadius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (isInBounds(target.nextHead)) {
      const inset = cellSize >= 8 ? 1.5 : 0.75;
      const bw = Math.max(2, cellSize - inset * 2);
      const bx = target.nextHead.x * cellSize + inset;
      const by = target.nextHead.y * cellSize + inset;
      const radius = Math.min(bw / 2, Math.max(2, Math.round(cellSize * 0.16)));
      const dashLen = Math.max(2.5, cellSize * 0.16);
      const gapLen = Math.max(2, cellSize * 0.12);
      const tickLen = Math.max(3, Math.min(6, cellSize * 0.24));
      const outlineWidth = Math.max(1, Math.min(1.5, cellSize * 0.055));
      const tickWidth = Math.max(1.25, Math.min(2, cellSize * 0.075));

      traceRoundedRect(ctx, bx, by, bw, bw, radius);
      ctx.globalAlpha = 0.11;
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

  private renderFood(
    ctx: CanvasRenderingContext2D,
    food: GridPoint,
    cellSize: number,
    glowIntensity: number,
    effectScale: number,
  ): void {
    const pulse =
      !this.options.reducedMotion && effectScale > 0
        ? 1 + Math.sin(this.elapsedMs * 0.0056) * 0.045 * effectScale
        : 1;

    const baseSize = Math.max(4, cellSize * 0.74 * pulse);
    const cx = (food.x + 0.5) * cellSize;
    const cy = (food.y + 0.5) * cellSize;
    const bx = cx - baseSize / 2;
    const by = cy - baseSize / 2;
    const radius = Math.min(baseSize / 2, Math.max(3, baseSize * 0.34));

    ctx.save();

    if (glowIntensity > 0.01) {
      ctx.shadowColor = 'rgba(248, 113, 113, 0.52)';
      ctx.shadowBlur = Math.round(cellSize * 0.52 * glowIntensity);
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }

    const gemGradient = ctx.createLinearGradient(bx, by, bx + baseSize, by + baseSize);
    gemGradient.addColorStop(0, '#FCA5A5');
    gemGradient.addColorStop(0.28, '#F87171');
    gemGradient.addColorStop(0.82, '#EF4444');
    gemGradient.addColorStop(1, '#B91C1C');

    traceRoundedRect(ctx, bx, by, baseSize, baseSize, radius);
    ctx.fillStyle = gemGradient;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';

    ctx.save();
    traceRoundedRect(ctx, bx, by, baseSize, baseSize, radius);
    ctx.clip();

    const specularSize = Math.max(2, baseSize * 0.3);
    ctx.fillStyle = '#FECACA';
    ctx.globalAlpha = 0.78;
    traceRoundedRect(
      ctx,
      bx + baseSize * 0.16,
      by + baseSize * 0.14,
      specularSize,
      specularSize * 0.62,
      Math.max(1, specularSize * 0.3),
    );
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(254, 202, 202, 0.52)';
    ctx.beginPath();
    ctx.moveTo(bx + 0.5, by + baseSize - 0.5);
    ctx.lineTo(bx + 0.5, by + 0.5);
    ctx.lineTo(bx + baseSize - 0.5, by + 0.5);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(127, 29, 29, 0.42)';
    ctx.beginPath();
    ctx.moveTo(bx + baseSize - 0.5, by + 0.5);
    ctx.lineTo(bx + baseSize - 0.5, by + baseSize - 0.5);
    ctx.lineTo(bx + 0.5, by + baseSize - 0.5);
    ctx.stroke();

    ctx.restore();
    ctx.restore();
  }

  private renderSnake(
    ctx: CanvasRenderingContext2D,
    frame: SnakeRenderFrame,
    cellSize: number,
    glowIntensity: number,
  ): void {
    const progress =
      this.options.reducedMotion || frame.phase !== 'playing'
        ? 1
        : clamp(frame.stepProgress, 0, 1);

    const points = this.computeInterpolatedPoints(frame, progress);
    const total = points.length;
    if (total === 0) {
      return;
    }

    const baseInset = cellSize >= 10 ? Math.max(1.25, cellSize * 0.085) : 0.75;
    const denom = Math.max(1, total - 1);

    for (let i = total - 1; i >= 1; i--) {
      const curr = points[i];
      const next = points[i - 1];
      if (curr === undefined || next === undefined) {
        continue;
      }
      const dist = Math.hypot(next.x - curr.x, next.y - curr.y);
      if (dist > 1.25) {
        continue;
      }

      const midRatio = (i - 0.5) / denom;
      const taper = i === total - 1 ? baseInset + cellSize * 0.05 : baseInset;
      const inset = Math.min(cellSize * 0.24, taper);
      const bw = Math.max(2, cellSize - inset * 2);

      const x1 = curr.x * cellSize + inset;
      const y1 = curr.y * cellSize + inset;
      const x2 = next.x * cellSize + inset;
      const y2 = next.y * cellSize + inset;

      const minX = Math.min(x1, x2);
      const minY = Math.min(y1, y2);
      const maxX = Math.max(x1 + bw, x2 + bw);
      const maxY = Math.max(y1 + bw, y2 + bw);
      const w = maxX - minX;
      const h = maxY - minY;
      const radius = Math.min(w / 2, h / 2, Math.max(2, bw * 0.28));

      ctx.save();
      const connGrad = ctx.createLinearGradient(minX, minY, minX, maxY);
      connGrad.addColorStop(0, lerpRgb(HEAD_LIGHT, TAIL_LIGHT, midRatio));
      connGrad.addColorStop(0.22, lerpRgb(HEAD_FILL, TAIL_FILL, midRatio));
      connGrad.addColorStop(0.84, lerpRgb(HEAD_FILL, TAIL_FILL, midRatio));
      connGrad.addColorStop(1, lerpRgb(HEAD_DARK, TAIL_DARK, midRatio));
      traceRoundedRect(ctx, minX, minY, w, h, radius);
      ctx.fillStyle = connGrad;
      ctx.fill();
      ctx.restore();
    }

    for (let i = total - 1; i >= 0; i--) {
      const pt = points[i];
      if (pt === undefined) {
        continue;
      }
      const ratio = i / denom;
      const isHead = i === 0;
      const isTail = i === total - 1 && total > 1;
      const inset = isHead
        ? Math.max(0.9, baseInset * 0.78)
        : isTail
          ? Math.min(cellSize * 0.24, baseInset + cellSize * 0.055)
          : baseInset;

      const bx = pt.x * cellSize + inset;
      const by = pt.y * cellSize + inset;
      const bw = Math.max(2, cellSize - inset * 2);
      const radius = Math.min(
        bw / 2,
        Math.max(2, Math.round(bw * (isHead ? 0.3 : isTail ? 0.36 : 0.24))),
      );

      this.drawSegment(ctx, bx, by, bw, radius, ratio, isHead, glowIntensity);

      if (isHead) {
        this.drawHeadEyes(ctx, bx, by, bw, frame.direction);
      }
    }
  }

  private computeInterpolatedPoints(
    frame: SnakeRenderFrame,
    progress: number,
  ): SegmentPoint[] {
    const result: SegmentPoint[] = [];
    const prevLast =
      frame.previousSegments[frame.previousSegments.length - 1] ?? null;

    for (let i = 0; i < frame.segments.length; i++) {
      const curr = frame.segments[i];
      if (curr === undefined) {
        continue;
      }
      if (progress >= 1) {
        result.push({ x: curr.x, y: curr.y });
        continue;
      }

      const prev = frame.previousSegments[i] ?? prevLast ?? curr;
      const manhattan = Math.abs(curr.x - prev.x) + Math.abs(curr.y - prev.y);
      if (manhattan > 1) {
        result.push({ x: curr.x, y: curr.y });
      } else {
        result.push({
          x: prev.x + (curr.x - prev.x) * progress,
          y: prev.y + (curr.y - prev.y) * progress,
        });
      }
    }

    return result;
  }

  private drawSegment(
    ctx: CanvasRenderingContext2D,
    bx: number,
    by: number,
    bw: number,
    radius: number,
    ratio: number,
    isHead: boolean,
    glowIntensity: number,
  ): void {
    const light = lerpRgb(HEAD_LIGHT, TAIL_LIGHT, ratio);
    const fill = lerpRgb(HEAD_FILL, TAIL_FILL, ratio);
    const dark = lerpRgb(HEAD_DARK, TAIL_DARK, ratio);

    ctx.save();

    if (isHead && glowIntensity > 0.01) {
      ctx.shadowColor = 'rgba(74, 222, 128, 0.44)';
      ctx.shadowBlur = Math.round(bw * 0.48 * glowIntensity);
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }

    const bodyGrad = ctx.createLinearGradient(bx, by, bx, by + bw);
    bodyGrad.addColorStop(0, light);
    bodyGrad.addColorStop(0.2, fill);
    bodyGrad.addColorStop(0.84, fill);
    bodyGrad.addColorStop(1, dark);

    traceRoundedRect(ctx, bx, by, bw, bw, radius);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';

    ctx.save();
    traceRoundedRect(ctx, bx, by, bw, bw, radius);
    ctx.clip();

    const sheen = ctx.createLinearGradient(bx, by, bx, by + bw * 0.42);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(bx, by, bw, bw * 0.42);

    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.beginPath();
    ctx.moveTo(bx + 0.5, by + bw - 0.5);
    ctx.lineTo(bx + 0.5, by + 0.5);
    ctx.lineTo(bx + bw - 0.5, by + 0.5);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.beginPath();
    ctx.moveTo(bx + bw - 0.5, by + 0.5);
    ctx.lineTo(bx + bw - 0.5, by + bw - 0.5);
    ctx.lineTo(bx + 0.5, by + bw - 0.5);
    ctx.stroke();

    ctx.restore();
    ctx.restore();
  }

  private drawHeadEyes(
    ctx: CanvasRenderingContext2D,
    bx: number,
    by: number,
    bw: number,
    direction: SnakeDirection,
  ): void {
    const cx = bx + bw / 2;
    const cy = by + bw / 2;
    const forward = bw * 0.19;
    const spread = bw * 0.21;
    const eyeRadius = Math.max(1.4, bw * 0.115);

    let dx = 0;
    let dy = 0;
    let px = 0;
    let py = 0;

    switch (direction) {
      case 'right':
        dx = 1;
        py = 1;
        break;
      case 'left':
        dx = -1;
        py = 1;
        break;
      case 'up':
        dy = -1;
        px = 1;
        break;
      case 'down':
        dy = 1;
        px = 1;
        break;
    }

    const eye1X = cx + dx * forward - px * spread;
    const eye1Y = cy + dy * forward - py * spread;
    const eye2X = cx + dx * forward + px * spread;
    const eye2Y = cy + dy * forward + py * spread;

    ctx.save();
    ctx.fillStyle = '#090B11';
    ctx.beginPath();
    ctx.arc(eye1X, eye1Y, eyeRadius, 0, Math.PI * 2);
    ctx.arc(eye2X, eye2Y, eyeRadius, 0, Math.PI * 2);
    ctx.fill();

    if (eyeRadius >= 2) {
      const glintRadius = Math.max(0.65, eyeRadius * 0.34);
      const gx = dx * eyeRadius * 0.25 - eyeRadius * 0.15;
      const gy = dy * eyeRadius * 0.25 - eyeRadius * 0.18;
      ctx.fillStyle = 'rgba(248, 250, 252, 0.78)';
      ctx.beginPath();
      ctx.arc(eye1X + gx, eye1Y + gy, glintRadius, 0, Math.PI * 2);
      ctx.arc(eye2X + gx, eye2Y + gy, glintRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
