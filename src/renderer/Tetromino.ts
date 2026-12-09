import { getPieceCells, PIECE_PALETTE } from '../engine/tetrominoes';
import { BOARD_VISIBLE_ROWS, type ActivePiece, type PieceKind } from '../engine/types';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

export function drawBlock(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  kind: PieceKind,
  options?: { alpha?: number; glowIntensity?: number; highlightBoost?: number },
): void {
  const palette = PIECE_PALETTE[kind];
  const alpha = clamp(options?.alpha ?? 1, 0, 1);
  const glowIntensity = clamp(options?.glowIntensity ?? 0, 0, 1);
  const highlightBoost = clamp(options?.highlightBoost ?? 0, 0, 1);

  const inset = size >= 8 ? 1 : 0.5;
  const bx = x + inset;
  const by = y + inset;
  const bw = Math.max(2, size - inset * 2);
  const bh = bw;
  const radius = Math.min(bw / 2, Math.max(2, Math.round(size * 0.16)));

  ctx.save();
  if (alpha < 1) {
    ctx.globalAlpha *= alpha;
  }

  if (glowIntensity > 0.01) {
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = Math.round(size * 0.42 * glowIntensity);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  }

  const bodyGradient = ctx.createLinearGradient(bx, by, bx, by + bh);
  bodyGradient.addColorStop(0, palette.light);
  bodyGradient.addColorStop(0.18, palette.fill);
  bodyGradient.addColorStop(0.84, palette.fill);
  bodyGradient.addColorStop(1, palette.dark);

  traceRoundedRect(ctx, bx, by, bw, bh, radius);
  ctx.fillStyle = bodyGradient;
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';

  ctx.save();
  traceRoundedRect(ctx, bx, by, bw, bh, radius);
  ctx.clip();

  const sheen = ctx.createLinearGradient(bx, by, bx, by + bh * 0.42);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(bx, by, bw, bh * 0.42);

  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.beginPath();
  ctx.moveTo(bx + 0.5, by + bh - 0.5);
  ctx.lineTo(bx + 0.5, by + 0.5);
  ctx.lineTo(bx + bw - 0.5, by + 0.5);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.beginPath();
  ctx.moveTo(bx + bw - 0.5, by + 0.5);
  ctx.lineTo(bx + bw - 0.5, by + bh - 0.5);
  ctx.lineTo(bx + 0.5, by + bh - 0.5);
  ctx.stroke();

  if (highlightBoost > 0.005) {
    ctx.fillStyle = `rgba(255, 255, 255, ${clamp(highlightBoost * 0.65, 0, 0.65)})`;
    ctx.fillRect(bx, by, bw, bh);
  }

  ctx.restore();
  ctx.restore();
}

export function drawPiece(
  ctx: CanvasRenderingContext2D,
  piece: ActivePiece,
  cellSize: number,
  options?: { glowIntensity?: number; lockProgress?: number },
): void {
  const cells = getPieceCells(piece.kind, piece.rotation);
  const lockProgress = clamp(options?.lockProgress ?? 0, 0, 1);
  const glowIntensity = options?.glowIntensity ?? 0.4;
  const highlightBoost = lockProgress > 0 ? lockProgress * 0.28 : 0;

  for (const cell of cells) {
    const gx = piece.x + cell.x;
    const gy = piece.y + cell.y;
    if (gy < 0 || gy >= BOARD_VISIBLE_ROWS) {
      continue;
    }
    drawBlock(ctx, gx * cellSize, gy * cellSize, cellSize, piece.kind, {
      glowIntensity,
      highlightBoost,
    });
  }
}
