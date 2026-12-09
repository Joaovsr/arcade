import { useEffect, useRef } from 'react';
import { getPieceCells } from '../engine/tetrominoes';
import type { PieceKind } from '../engine/types';
import { drawBlock } from '../renderer/Tetromino';

interface TetrominoPreviewProps {
  readonly kind: PieceKind | null;
  readonly cellSize?: number;
  readonly width?: number;
  readonly height?: number;
  readonly dimmed?: boolean;
}

export function TetrominoPreview({
  kind,
  cellSize = 16,
  width = 84,
  height = 48,
  dimmed = false,
}: TetrominoPreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!kind) {
      return;
    }

    const cells = getPieceCells(kind, 0);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const cell of cells) {
      if (cell.x < minX) minX = cell.x;
      if (cell.x > maxX) maxX = cell.x;
      if (cell.y < minY) minY = cell.y;
      if (cell.y > maxY) maxY = cell.y;
    }

    const pieceCols = maxX - minX + 1;
    const pieceRows = maxY - minY + 1;
    const fittedSize = Math.min(
      cellSize,
      Math.floor((width - 6) / pieceCols),
      Math.floor((height - 6) / pieceRows),
    );
    const totalW = pieceCols * fittedSize;
    const totalH = pieceRows * fittedSize;
    const offsetX = Math.round((width - totalW) / 2);
    const offsetY = Math.round((height - totalH) / 2);

    for (const cell of cells) {
      const x = offsetX + (cell.x - minX) * fittedSize;
      const y = offsetY + (cell.y - minY) * fittedSize;
      drawBlock(ctx, x, y, fittedSize, kind, {
        alpha: dimmed ? 0.42 : 1,
        glowIntensity: dimmed ? 0 : 0.25,
      });
    }
  }, [kind, cellSize, width, height, dimmed]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: `${width}px`, height: `${height}px`, display: 'block' }}
      aria-hidden="true"
    />
  );
}
