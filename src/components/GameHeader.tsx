import type { AiRuntimeStatus } from '../ai/types';
import type { GamePhase } from '../engine/types';
import { GAME_REGISTRY, getGameMeta } from '../games/registry';
import type { GameId } from '../platform/types';
import {
  BotIcon,
  ExitFullscreenIcon,
  FullscreenIcon,
  HomeGridIcon,
  PauseIcon,
  PlayIcon,
  SettingsIcon,
  SmartphoneIcon,
  VolumeIcon,
  VolumeMutedIcon,
} from './Icons';

export interface GameHeaderStats {
  readonly score: number;
  readonly level: number;
  readonly secondaryLabel: string;
  readonly secondaryValue: number;
}

export interface GameHeaderProps {
  readonly activeGame: GameId;
  readonly onSelectGame: (id: GameId) => void;
  readonly onGoHome: () => void;
  readonly phase: GamePhase;
  readonly stats: GameHeaderStats;
  readonly isMuted: boolean;
  readonly isFullscreen: boolean;
  readonly fullscreenSupported: boolean;
  readonly aiPanelOpen: boolean;
  readonly aiEnabled: boolean;
  readonly aiStatus: AiRuntimeStatus;
  readonly remoteConnectedCount: number;
  readonly onToggleAiPanel: () => void;
  readonly onOpenRemoteDialog: () => void;
  readonly onToggleMute: () => void;
  readonly onOpenSettings: () => void;
  readonly onToggleFullscreen: () => void;
  readonly onTogglePause: () => void;
}

const numberFormatter = new Intl.NumberFormat('pt-BR');

export function GameHeader({
  activeGame,
  onSelectGame,
  onGoHome,
  phase,
  stats,
  isMuted,
  isFullscreen,
  fullscreenSupported,
  aiPanelOpen,
  aiEnabled,
  aiStatus,
  remoteConnectedCount,
  onToggleAiPanel,
  onOpenRemoteDialog,
  onToggleMute,
  onOpenSettings,
  onToggleFullscreen,
  onTogglePause,
}: GameHeaderProps) {
  const canPause = phase.kind === 'playing' || phase.kind === 'paused';
  const isPaused = phase.kind === 'paused';
  const activeMeta = getGameMeta(activeGame);

  return (
    <header className="game-header">
      <div className="header-brand-group">
        <button
          type="button"
          className="icon-btn home-nav-btn"
          onClick={onGoHome}
          aria-label="Voltar para a página inicial"
          title="Todos os jogos"
        >
          <HomeGridIcon size={15} />
        </button>

        <div className="brand-mark" aria-label={activeMeta.name}>
          {activeMeta.wordmark}
          <span className="brand-dot">.</span>
        </div>

        <select
          className="game-select"
          aria-label="Selecionar jogo"
          value={activeGame}
          onChange={event => {
            const game = GAME_REGISTRY.find(item => item.id === event.target.value);
            if (game) onSelectGame(game.id);
            event.currentTarget.blur();
          }}
        >
          {GAME_REGISTRY.map(game => <option key={game.id} value={game.id}>{game.name}</option>)}
        </select>

        <div className="game-switcher" role="group" aria-label="Selecionar jogo">
          {GAME_REGISTRY.map((game) => (
            <button
              key={game.id}
              type="button"
              className="game-switcher-btn"
              aria-pressed={game.id === activeGame}
              onClick={() => onSelectGame(game.id)}
            >
              {game.name}
            </button>
          ))}
        </div>
      </div>

      <div className="header-inline-stats" aria-label="Status da partida">
        <div className="header-inline-stat">
          <span className="header-inline-label">Pts</span>
          <span className="header-inline-value">{numberFormatter.format(stats.score)}</span>
        </div>
        <div className="header-inline-stat">
          <span className="header-inline-label">{activeMeta.levelLabel ?? 'Nv'}</span>
          <span className="header-inline-value">{stats.level}</span>
        </div>
        <div className="header-inline-stat">
          <span className="header-inline-label">{stats.secondaryLabel}</span>
          <span className="header-inline-value">
            {numberFormatter.format(stats.secondaryValue)}
          </span>
        </div>
      </div>

      <div className="header-actions">
        <button
          type="button"
          className="remote-header-btn"
          data-connected={remoteConnectedCount > 0 ? 'true' : 'false'}
          onClick={onOpenRemoteDialog}
          aria-label={
            remoteConnectedCount > 0
              ? `Controle no celular conectado (${remoteConnectedCount})`
              : 'Conectar celular como controle via QR code'
          }
          title={
            remoteConnectedCount > 0
              ? `${remoteConnectedCount} celular conectado`
              : 'Jogar usando o celular (QR code)'
          }
        >
          <SmartphoneIcon size={15} />
          <span className="remote-header-label">
            {remoteConnectedCount > 0 ? `Celular (${remoteConnectedCount})` : 'Celular'}
          </span>
          {remoteConnectedCount > 0 && <span className="remote-header-dot" aria-hidden="true" />}
        </button>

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
