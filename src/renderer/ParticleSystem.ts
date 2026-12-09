import { PIECE_PALETTE } from '../engine/tetrominoes';
import type { GridPoint, PieceKind } from '../engine/types';
import { traceRoundedRect } from './Tetromino';

const MAX_PARTICLES = 120;
const MAX_DELTA_MS = 64;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  ageMs: number;
  lifeMs: number;
  color: string;
  gravity: number;
  drag: number;
  rotation: number;
  vRot: number;
}

export class ParticleSystem {
  private readonly particles: Particle[] = [];

  spawnLineClear(
    rows: readonly number[],
    boardCols: number,
    cellSize: number,
    isTetris: boolean,
    accentColor: string,
  ): void {
    const boardWidth = boardCols * cellSize;
    const countPerRow = isTetris ? 14 : 9;
    const palette = isTetris
      ? [accentColor, '#22D3EE', '#A78BFA', '#F8FAFC']
      : [accentColor, '#F8FAFC'];

    for (const row of rows) {
      if (row < 0) {
        continue;
      }
      const centerY = (row + 0.5) * cellSize;
      for (let i = 0; i < countPerRow; i++) {
        const progress = (i + 0.5 + (Math.random() - 0.5) * 0.7) / countPerRow;
        const x = Math.max(0, Math.min(boardWidth, progress * boardWidth));
        const y = centerY + (Math.random() - 0.5) * cellSize * 0.55;
        const spread = (progress - 0.5) * (isTetris ? 190 : 120);
        const vx = spread + (Math.random() - 0.5) * (isTetris ? 130 : 90);
        const vy = -(isTetris ? 75 : 48) - Math.random() * (isTetris ? 140 : 80);
        const size = Math.max(2, cellSize * (isTetris ? 0.14 : 0.11) * (0.75 + Math.random() * 0.55));
        const color = palette[i % palette.length] ?? accentColor;

        this.pushParticle({
          x,
          y,
          vx,
          vy,
          size,
          ageMs: 0,
          lifeMs: (isTetris ? 480 : 340) + Math.random() * (isTetris ? 280 : 210),
          color,
          gravity: isTetris ? 340 : 280,
          drag: 0.965,
          rotation: Math.random() * Math.PI,
          vRot: (Math.random() - 0.5) * 6,
        });
      }
    }
  }

  spawnLockDust(cells: readonly GridPoint[], kind: PieceKind, cellSize: number): void {
    const palette = PIECE_PALETTE[kind];
    for (const cell of cells) {
      if (cell.y < 0) {
        continue;
      }
      for (let i = 0; i < 2; i++) {
        const x = (cell.x + 0.2 + Math.random() * 0.6) * cellSize;
        const y = (cell.y + 0.88) * cellSize;
        const vx = (Math.random() - 0.5) * 68;
        const vy = -18 - Math.random() * 44;
        const size = Math.max(1.5, cellSize * 0.085 * (0.8 + Math.random() * 0.45));

        this.pushParticle({
          x,
          y,
          vx,
          vy,
          size,
          ageMs: 0,
          lifeMs: 220 + Math.random() * 140,
          color: i === 0 ? palette.light : palette.fill,
          gravity: 210,
          drag: 0.94,
          rotation: Math.random() * Math.PI,
          vRot: (Math.random() - 0.5) * 4,
        });
      }
    }
  }

  update(deltaMs: number): void {
    if (deltaMs <= 0 || this.particles.length === 0) {
      return;
    }

    const clamped = Math.min(deltaMs, MAX_DELTA_MS);
    const dt = clamped / 1000;
    const dragStep = dt * 60;

    let writeIndex = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (p === undefined) {
        continue;
      }
      p.ageMs += clamped;
      if (p.ageMs >= p.lifeMs) {
        continue;
      }

      const damping = Math.pow(p.drag, dragStep);
      p.vx *= damping;
      p.vy = p.vy * damping + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.vRot * dt;

      this.particles[writeIndex] = p;
      writeIndex += 1;
    }

    this.particles.length = writeIndex;
  }

  render(ctx: CanvasRenderingContext2D): void {
    if (this.particles.length === 0) {
      return;
    }

    ctx.save();
    for (const p of this.particles) {
      const t = Math.min(1, p.ageMs / p.lifeMs);
      const alpha = (1 - t) * (1 - t);
      if (alpha <= 0.01) {
        continue;
      }
      const scale = 1 - t * 0.35;
      const drawSize = Math.max(1, p.size * scale);
      const half = drawSize / 2;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      traceRoundedRect(ctx, -half, -half, drawSize, drawSize, Math.max(0.75, drawSize * 0.25));
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  clear(): void {
    this.particles.length = 0;
  }

  private pushParticle(particle: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(particle);
  }
}
