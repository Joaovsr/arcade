import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

export interface CanvasStageProps {
  readonly cols: number;
  readonly rows: number;
  readonly ariaLabel: string;
  readonly cellSizeRef?: RefObject<number>;
  readonly onFrame: (
    ctx: CanvasRenderingContext2D,
    cellSize: number,
    deltaMs: number,
  ) => void;
  readonly overlay?: ReactNode;
}

export function CanvasStage({
  cols,
  rows,
  ariaLabel,
  cellSizeRef,
  onFrame,
  overlay,
}: CanvasStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  const [cellSize, setCellSize] = useState(24);
  const internalCellSizeRef = useRef(24);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }

    const computeSize = (width: number, height: number) => {
      if (width <= 0 || height <= 0) {
        return;
      }
      const next = Math.max(10, Math.floor(Math.min(width / cols, height / rows)));
      internalCellSizeRef.current = next;
      if (cellSizeRef) {
        cellSizeRef.current = next;
      }
      setCellSize((prev) => (prev === next ? prev : next));
    };

    const rect = stage.getBoundingClientRect();
    computeSize(rect.width, rect.height);

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      computeSize(entry.contentRect.width, entry.contentRect.height);
    });

    observer.observe(stage);
    return () => observer.disconnect();
  }, [cols, rows, cellSizeRef]);

  const boardW = cellSize * cols;
  const boardH = cellSize * rows;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(boardW * dpr);
    canvas.height = Math.round(boardH * dpr);
    canvas.style.width = `${boardW}px`;
    canvas.style.height = `${boardH}px`;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }, [boardW, boardH]);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const loop = (now: number) => {
      const deltaMs = Math.min(100, Math.max(0, now - lastTime));
      lastTime = now;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (ctx) {
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        onFrameRef.current(ctx, internalCellSizeRef.current, deltaMs);
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <div ref={stageRef} className="board-stage">
      <div
        className="game-board"
        style={{ width: `${boardW}px`, height: `${boardH}px` }}
      >
        <canvas
          ref={canvasRef}
          className="board-canvas"
          data-board-canvas="true"
          role="img"
          aria-label={ariaLabel}
        />
        {overlay}
      </div>
    </div>
  );
}
