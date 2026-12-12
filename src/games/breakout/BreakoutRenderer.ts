import type { BoardThemeColors } from '../../renderer/BoardRenderer';
import {
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type BreakoutAiTarget,
  type BreakoutEvent,
  type BreakoutPoint,
  type BreakoutRenderFrame,
} from './types';

export interface BreakoutRendererOptions {
  readonly particles: boolean;
  readonly effectsIntensity: 'off' | 'subtle' | 'normal';
  readonly reducedMotion: boolean;
  readonly themeColors: BoardThemeColors;
}

interface ShardParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

const DEFAULT_THEME_COLORS: BoardThemeColors = {
  boardBg: '#0E111A',
  gridLine: 'rgba(139, 145, 163, 0.08)',
  accentPrimary: '#A78BFA',
  accentSecondary: '#22D3EE',
};

const MAX_TRAIL_POINTS = 7;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export class BreakoutRenderer {
  private options: BreakoutRendererOptions = {
    particles: true,
    effectsIntensity: 'normal',
    reducedMotion: false,
    themeColors: DEFAULT_THEME_COLORS,
  };

  private aiTarget: BreakoutAiTarget | null = null;
  private particles: ShardParticle[] = [];
  private trail: BreakoutPoint[] = [];
  private paddleFlashMs = 0;
  private lifeFlashMs = 0;
  private elapsedMs = 0;

  setOptions(next: Partial<BreakoutRendererOptions>): void {
    this.options = {
      ...this.options,
      ...next,
      themeColors: next.themeColors ?? this.options.themeColors,
    };
  }

  setAiTarget(target: BreakoutAiTarget | null): void {
    this.aiTarget = target;
  }

  resetEffects(): void {
    this.particles = [];
    this.trail = [];
    this.paddleFlashMs = 0;
    this.lifeFlashMs = 0;
  }

  onBreakoutEvent(event: BreakoutEvent): void {
    if (event.kind === 'start') {
      this.resetEffects();
      return;
    }

    if (event.kind === 'paddleHit') {
      this.paddleFlashMs = 150;
      return;
    }

    if (event.kind === 'lifeLost') {
      this.lifeFlashMs = 240;
      this.trail = [];
      return;
    }

    if (event.kind === 'brickHit') {
      if (
        !this.options.particles ||
        this.options.effectsIntensity === 'off' ||
        this.options.reducedMotion
      ) {
        return;
      }
      const count = event.destroyed
        ? this.options.effectsIntensity === 'subtle'
          ? 6
          : 11
        : 4;
      const cx = event.x + event.width / 2;
      const cy = event.y + event.height / 2;
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
        const speed = 70 + Math.random() * 140;
        this.particles.push({
          x: cx + (Math.random() - 0.5) * event.width * 0.5,
          y: cy + (Math.random() - 0.5) * event.height * 0.4,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 20,
          size: event.destroyed ? 3 + Math.random() * 3.5 : 2.5,
          color: event.color,
          life: 0,
          maxLife: 240 + Math.random() * 200,
        });
      }
    }
  }

  render(
    ctx: CanvasRenderingContext2D,
    frame: BreakoutRenderFrame,
    cssWidth: number,
    cssHeight: number,
    deltaMs: number,
  ): void {
    this.elapsedMs += deltaMs;
    this.updateEffects(frame, deltaMs);

    const scaleX = cssWidth / WORLD_WIDTH;
    const scaleY = cssHeight / WORLD_HEIGHT;

    ctx.save();
    ctx.fillStyle = this.options.themeColors.boardBg;
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    ctx.scale(scaleX, scaleY);

    this.drawBackdropGrid(ctx);
    this.drawBricks(ctx, frame);

    if (this.aiTarget !== null && frame.phase === 'playing') {
      this.drawAiOverlay(ctx, frame, this.aiTarget);
    }

    this.drawPaddle(ctx, frame);
    this.drawBallTrail(ctx, frame);
    this.drawBall(ctx, frame);
    this.drawParticles(ctx);

    if (this.lifeFlashMs > 0) {
      const alpha = (this.lifeFlashMs / 240) * 0.24;
      ctx.fillStyle = `rgba(248, 113, 113, ${alpha.toFixed(3)})`;
      ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    }

    ctx.restore();
  }

  private updateEffects(frame: BreakoutRenderFrame, deltaMs: number): void {
    if (this.paddleFlashMs > 0) {
      this.paddleFlashMs = Math.max(0, this.paddleFlashMs - deltaMs);
    }
    if (this.lifeFlashMs > 0) {
      this.lifeFlashMs = Math.max(0, this.lifeFlashMs - deltaMs);
    }

    if (!this.options.reducedMotion && frame.phase === 'playing' && !frame.ball.docked) {
      const last = this.trail[this.trail.length - 1];
      if (
        last === undefined ||
        Math.hypot(frame.ball.x - last.x, frame.ball.y - last.y) >= 3
      ) {
        this.trail.push({ x: frame.ball.x, y: frame.ball.y });
        if (this.trail.length > MAX_TRAIL_POINTS) {
          this.trail.shift();
        }
      }
    } else if (frame.ball.docked) {
      this.trail = [];
    }

    const dtSec = deltaMs / 1000;
    const nextParticles: ShardParticle[] = [];
    for (const p of this.particles) {
      p.life += deltaMs;
      if (p.life < p.maxLife) {
        p.x += p.vx * dtSec;
        p.y += p.vy * dtSec;
        p.vy += 320 * dtSec;
        nextParticles.push(p);
      }
    }
    this.particles = nextParticles;
  }

  private drawBackdropGrid(ctx: CanvasRenderingContext2D): void {
    ctx.strokeStyle = this.options.themeColors.gridLine;
    ctx.lineWidth = 1;
    const step = 40;
    ctx.beginPath();
    for (let x = step; x < WORLD_WIDTH; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, WORLD_HEIGHT);
    }
    for (let y = step; y < WORLD_HEIGHT; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(WORLD_WIDTH, y + 0.5);
    }
    ctx.stroke();

    ctx.strokeStyle = this.options.themeColors.gridLine;
    ctx.beginPath();
    ctx.moveTo(16, 598);
    ctx.lineTo(WORLD_WIDTH - 16, 598);
    ctx.stroke();
  }

  private drawBricks(ctx: CanvasRenderingContext2D, frame: BreakoutRenderFrame): void {
    for (const brick of frame.bricks) {
      drawRoundedRect(ctx, brick.x, brick.y, brick.width, brick.height, 4.5);
      ctx.fillStyle = brick.color;
      ctx.fill();

      drawRoundedRect(ctx, brick.x + 2, brick.y + 2, brick.width - 4, 4, 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fill();

      if (brick.maxHp >= 2) {
        drawRoundedRect(
          ctx,
          brick.x + 1.2,
          brick.y + 1.2,
          brick.width - 2.4,
          brick.height - 2.4,
          4,
        );
        ctx.strokeStyle =
          brick.hp >= 2 ? 'rgba(255, 255, 255, 0.68)' : 'rgba(15, 23, 42, 0.52)';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        if (brick.hp === 1) {
          ctx.beginPath();
          ctx.moveTo(brick.x + brick.width * 0.34, brick.y + 2);
          ctx.lineTo(brick.x + brick.width * 0.52, brick.y + brick.height * 0.55);
          ctx.lineTo(brick.x + brick.width * 0.64, brick.y + brick.height - 2);
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      }
    }
  }

  private drawAiOverlay(
    ctx: CanvasRenderingContext2D,
    frame: BreakoutRenderFrame,
    target: BreakoutAiTarget,
  ): void {
    const cyan = this.options.themeColors.accentSecondary;

    if (target.pathPoints.length >= 2) {
      ctx.save();
      ctx.beginPath();
      const first = target.pathPoints[0]!;
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < target.pathPoints.length; i += 1) {
        const pt = target.pathPoints[i]!;
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.strokeStyle = cyan;
      ctx.globalAlpha = 0.62;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      const last = target.pathPoints[target.pathPoints.length - 1]!;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(last.x, last.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = cyan;
      ctx.globalAlpha = 0.85;
      ctx.fill();
      ctx.restore();
    }

    const halfW = frame.paddle.width / 2;
    const x = target.targetPaddleX - halfW;
    const y = frame.paddle.y - 3;
    const pulse = this.options.reducedMotion ? 0.72 : 0.55 + Math.sin(this.elapsedMs * 0.008) * 0.2;

    ctx.save();
    drawRoundedRect(ctx, x, y, frame.paddle.width, frame.paddle.height + 6, 8);
    ctx.strokeStyle = cyan;
    ctx.globalAlpha = pulse;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.restore();
  }

  private drawPaddle(ctx: CanvasRenderingContext2D, frame: BreakoutRenderFrame): void {
    const { paddle } = frame;
    const x = paddle.x - paddle.width / 2;
    const y = paddle.y;

    const grad = ctx.createLinearGradient(x, y, x + paddle.width, y);
    grad.addColorStop(0, this.options.themeColors.accentPrimary);
    grad.addColorStop(1, this.options.themeColors.accentSecondary);

    drawRoundedRect(ctx, x, y, paddle.width, paddle.height, paddle.height / 2);
    ctx.fillStyle = grad;
    ctx.fill();

    drawRoundedRect(ctx, x + 6, y + 2.2, Math.max(8, paddle.width - 12), 3, 1.5);
    ctx.fillStyle =
      this.paddleFlashMs > 0 ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.36)';
    ctx.fill();
  }

  private drawBallTrail(ctx: CanvasRenderingContext2D, frame: BreakoutRenderFrame): void {
    if (this.trail.length < 2) {
      return;
    }
    const accent = this.options.themeColors.accentSecondary;
    for (let i = 0; i < this.trail.length - 1; i += 1) {
      const pt = this.trail[i]!;
      const ratio = (i + 1) / this.trail.length;
      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, frame.ball.radius * (0.45 + ratio * 0.45), 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.globalAlpha = ratio * 0.24;
      ctx.fill();
      ctx.restore();
    }
  }

  private drawBall(ctx: CanvasRenderingContext2D, frame: BreakoutRenderFrame): void {
    const { ball } = frame;

    ctx.save();
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.radius + 4, 0, Math.PI * 2);
    ctx.fillStyle = this.options.themeColors.accentSecondary;
    ctx.globalAlpha = 0.2;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2);
    const isLight = this.options.themeColors.boardBg.toUpperCase() === '#FFFFFF';
    ctx.fillStyle = isLight ? '#0F172A' : '#F8FAFC';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(ball.x - ball.radius * 0.28, ball.y - ball.radius * 0.28, ball.radius * 0.3, 0, Math.PI * 2);
    ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.9)';
    ctx.fill();
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      drawRoundedRect(ctx, p.x - p.size / 2, p.y - p.size / 2, p.size, p.size, 1.2);
      ctx.fill();
      ctx.restore();
    }
  }
}
