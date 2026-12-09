import { useEffect, useRef } from 'react';
import type { GamePhase, GameStats } from '../engine/types';
import { PlayIcon, TrophyIcon } from './Icons';

interface GameOverlayProps {
  readonly phase: GamePhase;
  readonly stats: GameStats;
  readonly onStart: () => void;
  readonly onResume: () => void;
  readonly onRequestRestart: () => void;
  readonly onConfirmRestart: () => void;
  readonly onCancelRestart: () => void;
  readonly onOpenSettings: () => void;
}

const numberFormatter = new Intl.NumberFormat('pt-BR');

export function GameOverlay({
  phase,
  stats,
  onStart,
  onResume,
  onRequestRestart,
  onConfirmRestart,
  onCancelRestart,
  onOpenSettings,
}: GameOverlayProps) {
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
              TETRIS<span className="brand-dot">.</span>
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
                <span className="gameover-stat-value">{stats.level}</span>
              </div>
              <div className="gameover-stat">
                <span className="gameover-stat-label">Linhas</span>
                <span className="gameover-stat-value">
                  {numberFormatter.format(stats.lines)}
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
