import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { PlayIcon, TrophyIcon } from '../../components/Icons';
import type { CalloutEvent, GamePhase } from '../../engine/types';
import { CanvasStage } from '../../platform/CanvasStage';
import type { SnakeAiController } from './SnakeAiController';
import type { SnakeEngine } from './SnakeEngine';
import type { SnakeRenderer } from './SnakeRenderer';
import { SnakeTouchControls } from './SnakeTouchControls';
import {
  SNAKE_COLS,
  SNAKE_ROWS,
  type SnakeDirection,
  type SnakeHudSnapshot,
  type SnakeStats,
} from './types';

export interface SnakeGameViewProps {
  readonly engine: SnakeEngine;
  readonly renderer: SnakeRenderer;
  readonly aiController: SnakeAiController;
  readonly hud: SnakeHudSnapshot;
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
  readonly onDirection: (dir: SnakeDirection) => void;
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

interface SnakeOverlayProps {
  readonly phase: GamePhase;
  readonly stats: SnakeStats;
  readonly onStart: () => void;
  readonly onResume: () => void;
  readonly onRequestRestart: () => void;
  readonly onConfirmRestart: () => void;
  readonly onCancelRestart: () => void;
  readonly onOpenSettings: () => void;
}

function SnakeOverlay({
  phase,
  stats,
  onStart,
  onResume,
  onRequestRestart,
  onConfirmRestart,
  onCancelRestart,
  onOpenSettings,
}: SnakeOverlayProps) {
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
              SNAKE<span className="brand-dot">.</span>
            </h1>
            <p className="overlay-subtitle">
              Precisão clássica em uma grade minimalista.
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
                className="btn btn-secondary"
                autoFocus
                onClick={onCancelRestart}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={onConfirmRestart}
              >
                Confirmar reinício
              </button>
            </div>
          </>
        )}

        {phase.kind === 'gameover' && (
          <>
            {phase.isNewRecord && (
              <div className="record-badge">
                <TrophyIcon size={13} />
                <span>Novo Recorde</span>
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
                <span className="gameover-stat-label">Recorde</span>
                <span className="gameover-stat-value">
                  {numberFormatter.format(Math.max(stats.bestScore, stats.score))}
                </span>
              </div>
              <div className="gameover-stat">
                <span className="gameover-stat-label">Nível</span>
                <span className="gameover-stat-value">
                  {numberFormatter.format(stats.level)}
                </span>
              </div>
              <div className="gameover-stat">
                <span className="gameover-stat-label">Maçãs</span>
                <span className="gameover-stat-value">
                  {numberFormatter.format(stats.apples)}
                </span>
              </div>
              <div
                className="gameover-stat"
                style={{
                  gridColumn: '1 / -1',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span className="gameover-stat-label">Comprimento</span>
                <span className="gameover-stat-value">
                  {numberFormatter.format(stats.length)}
                </span>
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
                Jogar novamente
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface SnakeScorePanelProps {
  readonly stats: SnakeStats;
  readonly callout: CalloutEvent | null;
}

function SnakeScorePanel({ stats, callout }: SnakeScorePanelProps) {
  const [displayedScore, setDisplayedScore] = useState(stats.score);
  const displayedRef = useRef(stats.score);
  const [visibleCallout, setVisibleCallout] = useState<CalloutEvent | null>(null);

  useEffect(() => {
    const target = stats.score;
    const startValue = displayedRef.current;

    if (target === startValue) {
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || target < startValue) {
      displayedRef.current = target;
      setDisplayedScore(target);
      return;
    }

    let frameId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / ROLL_DURATION_MS);
      const eased = 1 - (1 - progress) ** 3;
      const nextValue = Math.round(startValue + (target - startValue) * eased);
      displayedRef.current = nextValue;
      setDisplayedScore(nextValue);

      if (progress < 1) {
        frameId = requestAnimationFrame(step);
      }
    };

    frameId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frameId);
  }, [stats.score]);

  useEffect(() => {
    if (!callout) {
      setVisibleCallout(null);
      return;
    }

    setVisibleCallout(callout);
    const timer = window.setTimeout(() => {
      setVisibleCallout((current) => (current?.id === callout.id ? null : current));
    }, CALLOUT_VISIBLE_MS);

    return () => window.clearTimeout(timer);
  }, [callout]);

  return (
    <section className="panel score-panel" aria-label="Pontuação">
      <div className="score-primary-block">
        <h2 className="panel-title">Pontuação</h2>
        <div className="score-value tabular">
          {numberFormatter.format(displayedScore)}
        </div>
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
          <span className="metric-label">Nível</span>
          <span className="metric-value metric-value-accent">
            {numberFormatter.format(stats.level)}
          </span>
        </div>

        <div className="metric-item">
          <span className="metric-label">Maçãs</span>
          <span className="metric-value">
            {numberFormatter.format(stats.apples)}
          </span>
        </div>
      </div>

      <div className="score-divider" />

      <div className="panel-header">
        <span className="metric-label">Sequência</span>
        {stats.streak >= 2 ? (
          <span className="status-pill status-pill-combo">
            ×{numberFormatter.format(stats.streak)}
          </span>
        ) : (
          <span className="metric-value">
            {stats.streak > 0 ? `×${numberFormatter.format(stats.streak)}` : '0'}
          </span>
        )}
      </div>
    </section>
  );
}

interface SnakeProgressPanelProps {
  readonly stats: SnakeStats;
}

function SnakeProgressPanel({ stats }: SnakeProgressPanelProps) {
  const ratio =
    stats.applesPerLevel > 0
      ? Math.min(100, Math.max(0, (stats.applesIntoLevel / stats.applesPerLevel) * 100))
      : 0;
  const bestDisplay = Math.max(stats.bestScore, stats.score);
  const isBeatingBest = stats.score > 0 && stats.score >= stats.bestScore;

  return (
    <>
      <section className="panel" aria-label="Recorde e comprimento">
        <div className="metric-item">
          <span className="panel-title">Recorde pessoal</span>
          <span className={isBeatingBest ? 'record-value metric-value-accent' : 'record-value'}>
            {numberFormatter.format(bestDisplay)}
          </span>
        </div>

        <div className="score-divider" />

        <div className="score-grid">
          <div className="metric-item">
            <span className="metric-label">Tempo</span>
            <span className="metric-value">{formatElapsed(stats.elapsedMs)}</span>
          </div>
          <div className="metric-item">
            <span className="metric-label">Tamanho</span>
            <span className="metric-value">
              {numberFormatter.format(stats.length)}
            </span>
          </div>
        </div>
      </section>

      <div className="landscape-hide">
        <section className="panel" aria-label="Progresso de nível e velocidade">
          <div className="panel-header">
            <h2 className="panel-title">Próx. nível</h2>
            <span className="level-fraction">
              {stats.applesIntoLevel}/{stats.applesPerLevel}
            </span>
          </div>

          <div
            className="progress-track"
            role="progressbar"
            aria-label="Maçãs para o próximo nível"
            aria-valuenow={stats.applesIntoLevel}
            aria-valuemin={0}
            aria-valuemax={stats.applesPerLevel}
          >
            <div className="progress-fill" style={{ width: `${ratio}%` }} />
          </div>

          <div className="score-divider" />

          <div className="panel-header">
            <span className="metric-label">Velocidade</span>
            <span className="level-fraction tabular">
              {numberFormatter.format(Math.round(stats.stepIntervalMs))} ms
            </span>
          </div>
        </section>
      </div>
    </>
  );
}

export function SnakeGameView({
  engine,
  renderer,
  aiController,
  hud,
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
  onDirection,
  onCloseAiPanel,
  onUserInteract,
}: SnakeGameViewProps) {
  const { phase, stats, callout } = hud;
  const bestDisplay = Math.max(stats.bestScore, stats.score);

  const handleFrame = useCallback(
    (ctx: CanvasRenderingContext2D, cellSize: number, deltaMs: number) => {
      aiController.update(deltaMs);
      engine.tick(deltaMs);
      renderer.render(ctx, engine.getRenderFrame(), cellSize, deltaMs);
    },
    [aiController, engine, renderer],
  );

  const overlay = (
    <SnakeOverlay
      phase={phase}
      stats={stats}
      onStart={onStart}
      onResume={onResume}
      onRequestRestart={onRequestRestart}
      onConfirmRestart={onConfirmRestart}
      onCancelRestart={onCancelRestart}
      onOpenSettings={onOpenSettings}
    />
  );

  return (
    <div className="app-shell">
      {header}

      <div className="mobile-hud-strip" aria-label="Resumo da partida">
        <div className="mobile-hud-stats">
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Pts</span>
            <span className="mobile-hud-value">
              {numberFormatter.format(stats.score)}
            </span>
          </div>
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Nv</span>
            <span className="mobile-hud-value">
              {numberFormatter.format(stats.level)}
            </span>
          </div>
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Maçãs</span>
            <span className="mobile-hud-value">
              {numberFormatter.format(stats.apples)}
            </span>
          </div>
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Tam</span>
            <span className="mobile-hud-value">
              {numberFormatter.format(stats.length)}
            </span>
          </div>
        </div>

        <div className="mobile-hud-previews">
          <div className="mobile-preview-box">
            <span className="mobile-preview-title">Recorde</span>
            <span className="mobile-hud-value">
              {numberFormatter.format(bestDisplay)}
            </span>
          </div>
        </div>
      </div>

      <main className="stage-main stage-main-snake" data-ai-open={aiPanelOpen ? 'true' : 'false'}>
        <aside className="stage-col stage-col-left" aria-label="Recorde e progresso">
          <SnakeProgressPanel stats={stats} />
          <div className="landscape-controls">
            <SnakeTouchControls
              variant="landscape-left"
              onDirection={onDirection}
              onInteract={onUserInteract}
            />
          </div>
        </aside>

        <section className="stage-col stage-col-center" aria-label="Área do jogo">
          <CanvasStage
            cols={SNAKE_COLS}
            rows={SNAKE_ROWS}
            ariaLabel="Tabuleiro de Snake"
            cellSizeRef={cellSizeRef}
            onFrame={handleFrame}
            overlay={overlay}
          />
        </section>

        <aside className="stage-col stage-col-right" aria-label="Pontuação e estatísticas">
          <div className="landscape-hide">
            <SnakeScorePanel stats={stats} callout={callout} />
          </div>
          <div className="landscape-controls">
            <SnakeTouchControls
              variant="landscape-right"
              onDirection={onDirection}
              onInteract={onUserInteract}
            />
          </div>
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

      <footer className="keyboard-hints" aria-label="Atalhos de teclado">
        <div className="hint-item">
          <span className="hint-keys">
            <kbd className="kbd">←</kbd>
            <kbd className="kbd">↑</kbd>
            <kbd className="kbd">↓</kbd>
            <kbd className="kbd">→</kbd>
          </span>
          <span>ou</span>
          <span className="hint-keys">
            <kbd className="kbd">W</kbd>
            <kbd className="kbd">A</kbd>
            <kbd className="kbd">S</kbd>
            <kbd className="kbd">D</kbd>
          </span>
          <span>Mover</span>
        </div>

        <div className="hint-item">
          <span className="hint-keys">
            <kbd className="kbd">Esc</kbd>
          </span>
          <span>Pausar</span>
        </div>
      </footer>

      <div className="mobile-touch-tray">
        <SnakeTouchControls
          variant="portrait"
          onDirection={onDirection}
          onInteract={onUserInteract}
        />
      </div>
    </div>
  );
}
