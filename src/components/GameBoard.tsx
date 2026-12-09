import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { AiController } from '../ai/AiController';
import type { TetrisEngine } from '../engine/TetrisEngine';
import {
  BOARD_COLS,
  BOARD_VISIBLE_ROWS,
  type GamePhase,
  type GameStats,
} from '../engine/types';
import type { KeyboardController } from '../input/KeyboardController';
import type { TouchController } from '../input/TouchController';
import type { BoardRenderer } from '../renderer/BoardRenderer';
import { GameOverlay } from './GameOverlay';

interface GameBoardProps {
  readonly engine: TetrisEngine;
  readonly renderer: BoardRenderer;
  readonly keyboard: KeyboardController;
  readonly touch: TouchController;
  readonly aiController: AiController;
  readonly cellSizeRef: RefObject<number>;
  readonly phase: GamePhase;
  readonly stats: GameStats;
  readonly onStart: () => void;
  readonly onResume: () => void;
  readonly onRequestRestart: () => void;
  readonly onConfirmRestart: () => void;
  readonly onCancelRestart: () => void;
  readonly onOpenSettings: () => void;
}

export function GameBoard({
  engine,
  renderer,
  keyboard,
  touch,
  aiController,
  cellSizeRef,
  phase,
  stats,
  onStart,
  onResume,
  onRequestRestart,
  onConfirmRestart,
  onCancelRestart,
  onOpenSettings,
}: GameBoardProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cellSize, setCellSize] = useState(28);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) {
      return;
    }

    const computeSize = (width: number, height: number) => {
      if (width <= 0 || height <= 0) {
        return;
      }
      const nextCellSize = Math.max(
        10,
        Math.floor(Math.min(width / BOARD_COLS, height / BOARD_VISIBLE_ROWS)),
      );
      cellSizeRef.current = nextCellSize;
      setCellSize((prev) => (prev === nextCellSize ? prev : nextCellSize));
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
  }, [cellSizeRef]);

  const boardW = cellSize * BOARD_COLS;
  const boardH = cellSize * BOARD_VISIBLE_ROWS;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(boardW * dpr);
    canvas.height = Math.round(boardH * dpr);
    canvas.style.width = `${boardW}px`;
    canvas.style.height = `${boardH}px`;
  }, [boardW, boardH]);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const loop = (now: number) => {
      const deltaMs = Math.min(50, Math.max(0, now - lastTime));
      lastTime = now;

      keyboard.update(deltaMs);
      touch.update(deltaMs);
      aiController.update(deltaMs);
      engine.tick(deltaMs);

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const dpr = window.devicePixelRatio || 1;
        const currentCellSize = cellSizeRef.current;
        const expectedW = Math.round(currentCellSize * BOARD_COLS * dpr);
        const expectedH = Math.round(currentCellSize * BOARD_VISIBLE_ROWS * dpr);
        if (canvas.width !== expectedW || canvas.height !== expectedH) {
          canvas.width = expectedW;
          canvas.height = expectedH;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const frame = engine.getRenderFrame();
        renderer.render(ctx, frame, currentCellSize, deltaMs);
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [engine, renderer, keyboard, touch, aiController, cellSizeRef]);

  return (
    <div ref={stageRef} className="board-stage">
      <div
        className="board-frame"
        style={{ width: `${boardW}px`, height: `${boardH}px` }}
      >
        <canvas
          ref={canvasRef}
          className="board-canvas"
          aria-label="Tabuleiro de Tetris"
        />
        <GameOverlay
          phase={phase}
          stats={stats}
          onStart={onStart}
          onResume={onResume}
          onRequestRestart={onRequestRestart}
          onConfirmRestart={onConfirmRestart}
          onCancelRestart={onCancelRestart}
          onOpenSettings={onOpenSettings}
        />
      </div>
    </div>
  );
}
