import type { AiRuntimeStatus } from '../ai/types';
import type { GamePhase, GameStats } from '../engine/types';
import {
  BotIcon,
  ExitFullscreenIcon,
  FullscreenIcon,
  PauseIcon,
  PlayIcon,
  SettingsIcon,
  VolumeIcon,
  VolumeMutedIcon,
} from './Icons';

interface GameHeaderProps {
  readonly phase: GamePhase;
  readonly stats: GameStats;
  readonly isMuted: boolean;
  readonly isFullscreen: boolean;
  readonly fullscreenSupported: boolean;
  readonly aiPanelOpen: boolean;
  readonly aiEnabled: boolean;
  readonly aiStatus: AiRuntimeStatus;
  readonly onToggleAiPanel: () => void;
  readonly onToggleMute: () => void;
  readonly onOpenSettings: () => void;
  readonly onToggleFullscreen: () => void;
  readonly onTogglePause: () => void;
}

const numberFormatter = new Intl.NumberFormat('pt-BR');

export function GameHeader({
  phase,
  stats,
  isMuted,
  isFullscreen,
  fullscreenSupported,
  aiPanelOpen,
  aiEnabled,
  aiStatus,
  onToggleAiPanel,
  onToggleMute,
  onOpenSettings,
  onToggleFullscreen,
  onTogglePause,
}: GameHeaderProps) {
  const canPause = phase.kind === 'playing' || phase.kind === 'paused';
  const isPaused = phase.kind === 'paused';

  return (
    <header className="game-header">
      <div className="brand-mark" aria-label="Tetris">
        TETRIS<span className="brand-dot">.</span>
      </div>

      <div className="header-inline-stats" aria-label="Status da partida">
        <div className="header-inline-stat">
          <span className="header-inline-label">Pts</span>
          <span className="header-inline-value">{numberFormatter.format(stats.score)}</span>
        </div>
        <div className="header-inline-stat">
          <span className="header-inline-label">Nv</span>
          <span className="header-inline-value">{stats.level}</span>
        </div>
        <div className="header-inline-stat">
          <span className="header-inline-label">Lin</span>
          <span className="header-inline-value">{stats.lines}</span>
        </div>
      </div>

      <div className="header-actions">
        <button
          type="button"
          className="ai-header-btn"
          data-active={aiEnabled ? 'true' : 'false'}
          data-status={aiStatus}
          onClick={onToggleAiPanel}
          aria-pressed={aiPanelOpen}
          aria-expanded={aiPanelOpen}
          aria-label={aiPanelOpen ? 'Fechar painel de IA' : 'Abrir painel de IA'}
          title={aiPanelOpen ? 'Fechar painel de IA' : 'Abrir painel de IA'}
        >
          <BotIcon size={15} />
          <span className="ai-header-label">IA</span>
          {aiEnabled && <span className="ai-header-dot" aria-hidden="true" />}
        </button>

        <button
          type="button"
          className="icon-btn header-desktop-only"
          onClick={onToggleMute}
          aria-label={isMuted ? 'Ativar áudio' : 'Silenciar áudio'}
          aria-pressed={isMuted}
          title={isMuted ? 'Ativar áudio' : 'Silenciar áudio'}
        >
          {isMuted ? <VolumeMutedIcon /> : <VolumeIcon />}
        </button>

        {fullscreenSupported && (
          <button
            type="button"
            className="icon-btn header-desktop-only"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            aria-pressed={isFullscreen}
            title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          >
            {isFullscreen ? <ExitFullscreenIcon /> : <FullscreenIcon />}
          </button>
        )}

        <button
          type="button"
          className="icon-btn"
          onClick={onTogglePause}
          disabled={!canPause}
          aria-label={isPaused ? 'Continuar partida' : 'Pausar partida'}
          aria-pressed={isPaused}
          title={isPaused ? 'Continuar' : 'Pausar'}
        >
          {isPaused ? <PlayIcon size={14} /> : <PauseIcon size={15} />}
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onOpenSettings}
          aria-label="Abrir configurações"
          title="Configurações"
        >
          <SettingsIcon />
        </button>
      </div>
    </header>
  );
}
