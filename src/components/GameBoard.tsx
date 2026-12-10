import { useCallback } from 'react';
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
import { CanvasStage } from '../platform/CanvasStage';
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
  const handleFrame = useCallback(
    (ctx: CanvasRenderingContext2D, cellSize: number, deltaMs: number) => {
      const clampedDelta = Math.min(50, deltaMs);
      keyboard.update(clampedDelta);
      touch.update(clampedDelta);
      aiController.update(clampedDelta);
      engine.tick(clampedDelta);

      const frame = engine.getRenderFrame();
      renderer.render(ctx, frame, cellSize, clampedDelta);
    },
    [engine, renderer, keyboard, touch, aiController],
  );

  return (
    <CanvasStage
      cols={BOARD_COLS}
      rows={BOARD_VISIBLE_ROWS}
      ariaLabel="Tabuleiro de Tetris"
      cellSizeRef={cellSizeRef}
      onFrame={handleFrame}
      overlay={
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
      }
    />
  );
}
