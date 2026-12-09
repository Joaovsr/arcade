import { getPieceCells, PIECE_PALETTE } from '../engine/tetrominoes';
import { BOARD_VISIBLE_ROWS, type ActivePiece } from '../engine/types';
import { traceRoundedRect } from './Tetromino';

export function drawGhostPiece(
  ctx: CanvasRenderingContext2D,
  piece: ActivePiece,
  ghostY: number,
  cellSize: number,
): void {
  const palette = PIECE_PALETTE[piece.kind];
  const cells = getPieceCells(piece.kind, piece.rotation);
  const inset = cellSize >= 8 ? 1.5 : 0.75;
  const bw = Math.max(2, cellSize - inset * 2);
  const radius = Math.min(bw / 2, Math.max(2, Math.round(cellSize * 0.16)));
  const strokeWidth = Math.max(1, Math.min(1.75, cellSize * 0.055));

  ctx.save();
  ctx.lineWidth = strokeWidth;

  for (const cell of cells) {
    const gx = piece.x + cell.x;
    const gy = ghostY + cell.y;
    if (gy < 0 || gy >= BOARD_VISIBLE_ROWS) {
      continue;
    }

    const bx = gx * cellSize + inset;
    const by = gy * cellSize + inset;

    traceRoundedRect(ctx, bx, by, bw, bw, radius);
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = palette.fill;
    ctx.fill();

    ctx.globalAlpha = 0.54;
    ctx.strokeStyle = palette.fill;
    ctx.stroke();
  }

  ctx.restore();
}
