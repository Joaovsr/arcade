import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent, ReactNode, RefObject } from 'react';
import { PlayIcon, TrophyIcon } from '../../components/Icons';
import type { CalloutEvent, GamePhase } from '../../engine/types';
import { CanvasStage } from '../../platform/CanvasStage';
import type { BreakoutAiController } from './BreakoutAiController';
import type { BreakoutEngine } from './BreakoutEngine';
import type { BreakoutRenderer } from './BreakoutRenderer';
import { BreakoutTouchControls } from './BreakoutTouchControls';
import {
  BREAKOUT_COLS,
  BREAKOUT_ROWS,
  INITIAL_LIVES,
  WORLD_WIDTH,
  type BreakoutHudSnapshot,
  type BreakoutStats,
} from './types';

export interface BreakoutGameViewProps {
  readonly engine: BreakoutEngine;
  readonly renderer: BreakoutRenderer;
  readonly aiController: BreakoutAiController;
  readonly hud: BreakoutHudSnapshot;
  readonly aiEnabled: boolean;
  readonly aiPanelOpen: boolean;
  readonly aiPanel: ReactNode;
  readonly header: ReactNode;
  readonly cellSizeRef: RefObject<number>;
  readonly onStart: () => void;
  readonly onResume: () => void;
  readonly onRequestRestart: () => void;
  readonly onConfirmRestart: () => void;
  readonly onCancelRestart: () => void;
  readonly onOpenSettings: () => void;
  readonly onMoveAxis: (axis: -1 | 0 | 1) => void;
  readonly onPointerPaddleX: (worldX: number) => void;
  readonly onLaunchBall: () => void;
  readonly onCloseAiPanel: () => void;
  readonly onUserInteract: () => void;
}

const numberFormatter = new Intl.NumberFormat('pt-BR');
const ROLL_DURATION_MS = 220;
const CALLOUT_VISIBLE_MS = 1450;

function formatElapsed(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

interface BreakoutOverlayProps {
  readonly phase: GamePhase;
  readonly stats: BreakoutStats;
  readonly onStart: () => void;
  readonly onResume: () => void;
  readonly onRequestRestart: () => void;
  readonly onConfirmRestart: () => void;
  readonly onCancelRestart: () => void;
  readonly onOpenSettings: () => void;
}

function BreakoutOverlay({
  phase,
  stats,
  onStart,
  onResume,
  onRequestRestart,
  onConfirmRestart,
  onCancelRestart,
  onOpenSettings,
}: BreakoutOverlayProps) {
  const focusBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (phase.kind !== 'playing') {
      focusBtnRef.current?.focus();
    }
  }, [phase.kind]);

  if (phase.kind === 'playing') {
    return null;
  }

  return (
    <div className="game-overlay">
      <div className="overlay-card">
        {phase.kind === 'menu' && (
          <>
            <h1 className="overlay-brand">
              BREAKOUT<span className="brand-dot">.</span>
            </h1>
            <p className="overlay-subtitle">
              Quebre fileiras de tijolos com precisão nos ângulos de rebote.
            </p>
            {stats.bestScore > 0 && (
              <div className="overlay-best-pill">
                <TrophyIcon size={13} />
                <span>Recorde</span>
                <strong>{numberFormatter.format(stats.bestScore)}</strong>
              </div>
            )}
            <div className="overlay-actions">
              <button
                ref={focusBtnRef}
                type="button"
                className="btn btn-primary"
                autoFocus
                onClick={onStart}
              >
                <PlayIcon size={14} />
                Jogar
              </button>
            </div>
          </>
        )}

        {phase.kind === 'paused' && (
          <>
            <h2 className="overlay-title">Pausado</h2>
            <div className="overlay-actions">
              <button
                ref={focusBtnRef}
                type="button"
                className="btn btn-primary"
                autoFocus
                onClick={onResume}
              >
                Continuar
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onRequestRestart}
              >
                Reiniciar
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onOpenSettings}
              >
                Configurações
              </button>
            </div>
          </>
        )}

        {phase.kind === 'confirm_restart' && (
          <>
            <h2 className="overlay-title">Reiniciar partida?</h2>
            <p className="overlay-subtitle">O progresso atual será perdido.</p>
            <div className="overlay-actions">
              <button
                ref={focusBtnRef}
                type="button"
                className="btn btn-danger"
                autoFocus
                onClick={onConfirmRestart}
              >
                Sim, reiniciar
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onCancelRestart}
              >
                Cancelar
              </button>
            </div>
          </>
        )}

        {phase.kind === 'gameover' && (
          <>
            {phase.isNewRecord && (
              <div className="record-badge">
                <TrophyIcon size={13} />
                <span>Novo recorde</span>
              </div>
            )}
            <h2 className="overlay-title">Fim de jogo</h2>
            <div className="gameover-grid">
              <div className="gameover-stat">
                <span className="gameover-stat-label">Pontuação</span>
                <span className="gameover-stat-value">
                  {numberFormatter.format(stats.score)}
                </span>
              </div>
              <div className="gameover-stat">
                <span className="gameover-stat-label">Fase</span>
                <span className="gameover-stat-value">{stats.level}</span>
              </div>
              <div className="gameover-stat">
                <span className="gameover-stat-label">Tijolos</span>
                <span className="gameover-stat-value">
                  {numberFormatter.format(stats.bricksBroken)}
                </span>
              </div>
              <div className="gameover-stat">
                <span className="gameover-stat-label">Tempo</span>
                <span className="gameover-stat-value">{formatElapsed(stats.elapsedMs)}</span>
              </div>
            </div>
            <div className="overlay-actions">
              <button
                ref={focusBtnRef}
                type="button"
                className="btn btn-primary"
                autoFocus
                onClick={onStart}
              >
                <PlayIcon size={14} />
                Jogar novamente
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface BreakoutScoreCardProps {
  readonly stats: BreakoutStats;
  readonly callout: CalloutEvent | null;
}

function BreakoutScoreCard({ stats, callout }: BreakoutScoreCardProps) {
  const [displayScore, setDisplayScore] = useState(stats.score);
  const displayScoreRef = useRef(stats.score);
  const [visibleCallout, setVisibleCallout] = useState<CalloutEvent | null>(null);

  useEffect(() => {
    const startVal = displayScoreRef.current;
    const targetVal = stats.score;
    if (startVal === targetVal) {
      return;
    }
    if (targetVal < startVal) {
      displayScoreRef.current = targetVal;
      setDisplayScore(targetVal);
      return;
    }

    const startTime = performance.now();
    let rafId = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / ROLL_DURATION_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(startVal + (targetVal - startVal) * eased);
      displayScoreRef.current = next;
      setDisplayScore(next);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      }
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [stats.score]);

  useEffect(() => {
    if (!callout) {
      return;
    }
    setVisibleCallout(callout);
    const timer = window.setTimeout(() => {
      setVisibleCallout((current) => (current?.id === callout.id ? null : current));
    }, CALLOUT_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [callout]);

  return (
    <section className="panel score-panel" aria-label="Pontuação do Breakout">
      <div className="score-primary-block">
        <h2 className="panel-title">Pontuação</h2>
        <div className="score-value tabular">{numberFormatter.format(displayScore)}</div>
        {visibleCallout && (
          <div
            key={visibleCallout.id}
            className="callout-badge"
            data-accent={visibleCallout.accent}
            aria-live="polite"
          >
            <span>{visibleCallout.label}</span>
            {visibleCallout.points > 0 && (
              <span className="callout-points">
                +{numberFormatter.format(visibleCallout.points)}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="score-divider" />

      <div className="score-grid">
        <div className="metric-item">
          <span className="metric-label">Fase</span>
          <span className="metric-value metric-value-accent tabular">{stats.level}</span>
        </div>
        <div className="metric-item">
          <span className="metric-label">Tijolos</span>
          <span className="metric-value tabular">
            {numberFormatter.format(stats.bricksBroken)}
          </span>
        </div>
      </div>

      <div className="score-divider" />

      <div className="panel-header">
        <span className="metric-label">Combo</span>
        {stats.combo >= 2 ? (
          <span className="status-pill status-pill-combo">
            ×{numberFormatter.format(stats.combo)}
          </span>
        ) : (
          <span className="metric-value tabular">
            {stats.combo > 0 ? `×${numberFormatter.format(stats.combo)}` : '0'}
          </span>
        )}
      </div>
    </section>
  );
}

export function BreakoutGameView({
  engine,
  renderer,
  aiController,
  hud,
  aiEnabled,
  aiPanelOpen,
  aiPanel,
  header,
  cellSizeRef,
  onStart,
  onResume,
  onRequestRestart,
  onConfirmRestart,
  onCancelRestart,
  onOpenSettings,
  onMoveAxis,
  onPointerPaddleX,
  onLaunchBall,
  onCloseAiPanel,
  onUserInteract,
}: BreakoutGameViewProps) {
  const { stats, phase, callout, ballDocked } = hud;
  const boardRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const pointerDownXRef = useRef<number | null>(null);
  const pointerDraggedRef = useRef(false);

  const clearedInLevel = Math.max(0, stats.bricksTotal - stats.bricksRemaining);
  const progressRatio = stats.bricksTotal > 0 ? clearedInLevel / stats.bricksTotal : 0;

  const mapClientXToWorld = useCallback((clientX: number): number | null => {
    const el = boardRef.current;
    if (!el) {
      return null;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) {
      return null;
    }
    const ratio = (clientX - rect.left) / rect.width;
    return ratio * WORLD_WIDTH;
  }, []);

  const handleBoardPointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (phase.kind !== 'playing' || aiEnabled) {
        return;
      }
      onUserInteract();
      draggingRef.current = true;
      pointerDownXRef.current = e.clientX;
      pointerDraggedRef.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
      const worldX = mapClientXToWorld(e.clientX);
      if (worldX !== null) {
        onPointerPaddleX(worldX);
      }
    },
    [aiEnabled, mapClientXToWorld, onPointerPaddleX, onUserInteract, phase.kind],
  );

  const handleBoardPointerMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (phase.kind !== 'playing' || aiEnabled) {
        return;
      }
      if (
        draggingRef.current &&
        pointerDownXRef.current !== null &&
        Math.abs(e.clientX - pointerDownXRef.current) > 8
      ) {
        pointerDraggedRef.current = true;
      }
      if (e.pointerType === 'mouse' || draggingRef.current) {
        const worldX = mapClientXToWorld(e.clientX);
        if (worldX !== null) {
          onPointerPaddleX(worldX);
        }
      }
    },
    [aiEnabled, mapClientXToWorld, onPointerPaddleX, phase.kind],
  );

  const handleBoardPointerUp = useCallback(() => {
    const wasDragging = draggingRef.current;
    const moved = pointerDraggedRef.current;
    draggingRef.current = false;
    pointerDownXRef.current = null;
    pointerDraggedRef.current = false;
    if (wasDragging && !moved && phase.kind === 'playing' && !aiEnabled && ballDocked) {
      onLaunchBall();
    }
  }, [aiEnabled, ballDocked, onLaunchBall, phase.kind]);

  const handleBoardPointerCancel = useCallback(() => {
    draggingRef.current = false;
    pointerDownXRef.current = null;
    pointerDraggedRef.current = false;
  }, []);

  const handleFrame = useCallback(
    (ctx: CanvasRenderingContext2D, cellSize: number, deltaMs: number) => {
      engine.tick(deltaMs);
      aiController.update(deltaMs);
      const frame = engine.getRenderFrame();
      renderer.render(
        ctx,
        frame,
        cellSize * BREAKOUT_COLS,
        cellSize * BREAKOUT_ROWS,
        deltaMs,
      );
    },
    [aiController, engine, renderer],
  );

  return (
    <div className="app-shell">
      {header}

      <div className="mobile-hud-strip" aria-label="Resumo da partida de Breakout">
        <div className="mobile-hud-stats">
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Pts</span>
            <span className="mobile-hud-value tabular">
              {numberFormatter.format(stats.score)}
            </span>
          </div>
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Fase</span>
            <span className="mobile-hud-value tabular">{stats.level}</span>
          </div>
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Vidas</span>
            <span className="mobile-hud-value tabular">{stats.lives}</span>
          </div>
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Rest</span>
            <span className="mobile-hud-value tabular">{stats.bricksRemaining}</span>
          </div>
        </div>

        <div className="mobile-hud-previews">
          <div className="mobile-preview-box">
            <span className="mobile-preview-title">Recorde</span>
            <span className="mobile-hud-value tabular">
              {numberFormatter.format(stats.bestScore)}
            </span>
          </div>
        </div>
      </div>

      <main
        className="stage-main stage-main-breakout"
        data-ai-open={aiPanelOpen ? 'true' : 'false'}
      >
        <aside className="stage-col stage-col-left" aria-label="Vidas e progresso da fase">
          <section className="panel" aria-label="Recorde e vidas">
            <div className="metric-item">
              <span className="panel-title">Recorde pessoal</span>
              <span
                className={
                  stats.score > 0 && stats.score >= stats.bestScore
                    ? 'record-value metric-value-accent'
                    : 'record-value'
                }
              >
                {numberFormatter.format(Math.max(stats.bestScore, stats.score))}
              </span>
            </div>

            <div className="score-divider" />

            <div className="panel-header">
              <span className="metric-label">Vidas</span>
              <div className="breakout-lives-dots" aria-label={`${stats.lives} vidas restantes`}>
                {Array.from({ length: INITIAL_LIVES }, (_, idx) => (
                  <span
                    key={idx}
                    className="breakout-life-dot"
                    data-active={idx < stats.lives ? 'true' : 'false'}
                    aria-hidden="true"
                  />
                ))}
              </div>
            </div>

            <div className="score-divider" />

            <div className="panel-header">
              <span className="metric-label">Tempo</span>
              <span className="level-fraction tabular">{formatElapsed(stats.elapsedMs)}</span>
            </div>
          </section>

          <div className="landscape-hide">
            <section className="panel" aria-label="Progresso da fase">
              <div className="panel-header">
                <h2 className="panel-title">Fase {stats.level}</h2>
                <span className="level-fraction tabular">
                  {clearedInLevel}/{stats.bricksTotal}
                </span>
              </div>
              <div
                className="progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={Math.max(1, stats.bricksTotal)}
                aria-valuenow={clearedInLevel}
                aria-label="Tijolos destruídos na fase"
              >
                <div
                  className="progress-fill"
                  style={{ width: `${Math.round(progressRatio * 100)}%` }}
                />
              </div>

              <div className="score-divider" />

              <div className="panel-header">
                <span className="metric-label">Restantes</span>
                <span className="level-fraction tabular">{stats.bricksRemaining}</span>
              </div>
            </section>
          </div>
        </aside>

        <section className="stage-col stage-col-center" aria-label="Arena do Breakout">
          <div
            ref={boardRef}
            className="breakout-board-interactive"
            onPointerDown={handleBoardPointerDown}
            onPointerMove={handleBoardPointerMove}
            onPointerUp={handleBoardPointerUp}
            onPointerCancel={handleBoardPointerCancel}
          >
            <CanvasStage
              cols={BREAKOUT_COLS}
              rows={BREAKOUT_ROWS}
              ariaLabel="Tabuleiro de Breakout"
              cellSizeRef={cellSizeRef}
              onFrame={handleFrame}
              overlay={
                <>
                  {phase.kind === 'playing' && ballDocked && !aiEnabled && (
                    <div className="breakout-launch-hint" aria-live="polite">
                      Toque ou pressione Espaço para lançar
                    </div>
                  )}
                  <BreakoutOverlay
                    phase={phase}
                    stats={stats}
                    onStart={onStart}
                    onResume={onResume}
                    onRequestRestart={onRequestRestart}
                    onConfirmRestart={onConfirmRestart}
                    onCancelRestart={onCancelRestart}
                    onOpenSettings={onOpenSettings}
                  />
                </>
              }
            />
          </div>
        </section>

        <aside className="stage-col stage-col-right" aria-label="Pontuação do Breakout">
          <BreakoutScoreCard stats={stats} callout={callout} />
        </aside>

        {aiPanelOpen && (
          <aside className="stage-col stage-col-ai ai-panel-drawer" aria-label="Agente IA">
            {aiPanel}
          </aside>
        )}
      </main>

      {aiPanelOpen && (
        <div
          className="ai-drawer-scrim"
          onClick={onCloseAiPanel}
          aria-hidden="true"
        />
      )}

      <footer className="keyboard-hints" aria-label="Atalhos de teclado do Breakout">
        <span className="hint-item">
          <kbd className="kbd">←</kbd>
          <kbd className="kbd">→</kbd> ou <kbd className="kbd">A</kbd>
          <kbd className="kbd">D</kbd> Mover
        </span>
        <span className="hint-item">
          <kbd className="kbd">Espaço</kbd> Lançar
        </span>
        <span className="hint-item">
          <kbd className="kbd">Mouse</kbd> Guiar raquete
        </span>
        <span className="hint-item">
          <kbd className="kbd">Esc</kbd> Pausar
        </span>
      </footer>

      <div className="mobile-touch-tray">
        <BreakoutTouchControls
          ballDocked={ballDocked}
          onAxisChange={onMoveAxis}
          onLaunch={onLaunchBall}
          onInteract={onUserInteract}
        />
      </div>
    </div>
  );
}
