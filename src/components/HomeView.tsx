import { GAME_REGISTRY, UPCOMING_GAMES } from '../games/registry';
import type { GameId, UpcomingGameId } from '../platform/types';
import type { HighScoreRecord } from '../storage/types';
import {
  BotIcon,
  ExitFullscreenIcon,
  FullscreenIcon,
  PlayIcon,
  SettingsIcon,
  SmartphoneIcon,
  TrophyIcon,
  VolumeIcon,
  VolumeMutedIcon,
} from './Icons';

export interface HomeViewProps {
  readonly highScores: Readonly<Record<GameId, HighScoreRecord>>;
  readonly lastPlayedGame: GameId;
  readonly remoteConnectedCount: number;
  readonly isMuted: boolean;
  readonly isFullscreen: boolean;
  readonly fullscreenSupported: boolean;
  readonly onSelectGame: (id: GameId, options?: { openAiPanel?: boolean }) => void;
  readonly onOpenRemoteDialog: () => void;
  readonly onToggleMute: () => void;
  readonly onOpenSettings: () => void;
  readonly onToggleFullscreen: () => void;
}

const intFormatter = new Intl.NumberFormat('pt-BR');

function TetrisPreviewSvg() {
  const cells: readonly { x: number; y: number; fill: string }[] = [
    { x: 0, y: 7, fill: '#22D3EE' },
    { x: 1, y: 7, fill: '#22D3EE' },
    { x: 2, y: 7, fill: '#22D3EE' },
    { x: 3, y: 7, fill: '#22D3EE' },
    { x: 4, y: 7, fill: '#F59E0B' },
    { x: 5, y: 7, fill: '#F59E0B' },
    { x: 6, y: 7, fill: '#F59E0B' },
    { x: 7, y: 7, fill: '#A78BFA' },
    { x: 8, y: 7, fill: '#A78BFA' },
    { x: 9, y: 7, fill: '#A78BFA' },
    { x: 8, y: 6, fill: '#A78BFA' },
    { x: 0, y: 6, fill: '#FACC15' },
    { x: 1, y: 6, fill: '#FACC15' },
    { x: 0, y: 5, fill: '#FACC15' },
    { x: 1, y: 5, fill: '#FACC15' },
    { x: 2, y: 6, fill: '#34D399' },
    { x: 3, y: 6, fill: '#34D399' },
    { x: 3, y: 5, fill: '#34D399' },
    { x: 4, y: 5, fill: '#34D399' },
    { x: 4, y: 2, fill: '#A78BFA' },
    { x: 5, y: 2, fill: '#A78BFA' },
    { x: 6, y: 2, fill: '#A78BFA' },
    { x: 5, y: 1, fill: '#A78BFA' },
  ];

  const ghostCells: readonly { x: number; y: number }[] = [
    { x: 4, y: 6 },
    { x: 5, y: 6 },
    { x: 6, y: 6 },
    { x: 5, y: 5 },
  ];

  return (
    <svg
      className="home-preview-svg"
      viewBox="0 0 320 180"
      role="img"
      aria-label="Prévia do tabuleiro de Tetris"
    >
      <defs>
        <pattern id="tetris-grid-pat" width="18" height="18" patternUnits="userSpaceOnUse" x="70" y="18">
          <path d="M 18 0 L 0 0 0 18" fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="1" />
        </pattern>
      </defs>
      <rect x="70" y="18" width="180" height="144" rx="6" fill="var(--bg-board)" stroke="var(--border-board)" strokeWidth="1" />
      <rect x="70" y="18" width="180" height="144" rx="6" fill="url(#tetris-grid-pat)" />
      {ghostCells.map((cell) => (
        <rect
          key={`g-${cell.x}-${cell.y}`}
          x={70 + cell.x * 18 + 2}
          y={18 + cell.y * 18 + 2}
          width="14"
          height="14"
          rx="3"
          fill="none"
          stroke="#A78BFA"
          strokeOpacity="0.5"
          strokeWidth="1.25"
          strokeDasharray="3 2"
        />
      ))}
      {cells.map((cell) => (
        <g key={`c-${cell.x}-${cell.y}`}>
          <rect
            x={70 + cell.x * 18 + 1.5}
            y={18 + cell.y * 18 + 1.5}
            width="15"
            height="15"
            rx="3"
            fill={cell.fill}
          />
          <rect
            x={70 + cell.x * 18 + 3}
            y={18 + cell.y * 18 + 3}
            width="12"
            height="3"
            rx="1.5"
            fill="#FFFFFF"
            fillOpacity="0.28"
          />
        </g>
      ))}
    </svg>
  );
}

function SnakePreviewSvg() {
  const snake: readonly { x: number; y: number; fill: string }[] = [
    { x: 3, y: 5, fill: '#22D3EE' },
    { x: 4, y: 5, fill: '#2DD4BF' },
    { x: 5, y: 5, fill: '#34D399' },
    { x: 5, y: 4, fill: '#34D399' },
    { x: 5, y: 3, fill: '#4ADE80' },
    { x: 6, y: 3, fill: '#4ADE80' },
    { x: 7, y: 3, fill: '#4ADE80' },
  ];

  const routeNodes: readonly { x: number; y: number }[] = [
    { x: 8, y: 3 },
    { x: 9, y: 3 },
    { x: 10, y: 3 },
    { x: 10, y: 4 },
    { x: 10, y: 5 },
  ];

  return (
    <svg
      className="home-preview-svg"
      viewBox="0 0 320 180"
      role="img"
      aria-label="Prévia do tabuleiro de Snake com rota planejada"
    >
      <defs>
        <pattern id="snake-grid-pat" width="18" height="18" patternUnits="userSpaceOnUse" x="52" y="18">
          <path d="M 18 0 L 0 0 0 18" fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="1" />
        </pattern>
      </defs>
      <rect x="52" y="18" width="216" height="144" rx="6" fill="var(--bg-board)" stroke="var(--border-board)" strokeWidth="1" />
      <rect x="52" y="18" width="216" height="144" rx="6" fill="url(#snake-grid-pat)" />

      <polyline
        points="187,81 241,81 241,117"
        fill="none"
        stroke="#22D3EE"
        strokeOpacity="0.72"
        strokeWidth="2"
        strokeDasharray="4 4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {routeNodes.slice(0, -1).map((pt) => (
        <circle
          key={`r-${pt.x}-${pt.y}`}
          cx={52 + pt.x * 18 + 9}
          cy={18 + pt.y * 18 + 9}
          r="2.4"
          fill="#22D3EE"
          fillOpacity="0.78"
        />
      ))}

      <rect
        x={52 + 8 * 18 + 1.5}
        y={18 + 3 * 18 + 1.5}
        width="15"
        height="15"
        rx="3.5"
        fill="none"
        stroke="#22D3EE"
        strokeWidth="1.5"
        strokeDasharray="4 2.5"
      />

      {snake.map((seg, idx) => (
        <rect
          key={`s-${seg.x}-${seg.y}`}
          x={52 + seg.x * 18 + 1.5}
          y={18 + seg.y * 18 + 1.5}
          width="15"
          height="15"
          rx={idx === snake.length - 1 ? 5 : 4}
          fill={seg.fill}
        />
      ))}
      <circle cx={52 + 7 * 18 + 12} cy={18 + 3 * 18 + 6.5} r="1.6" fill="#090B11" />
      <circle cx={52 + 7 * 18 + 12} cy={18 + 3 * 18 + 11.5} r="1.6" fill="#090B11" />

      <circle cx={52 + 10 * 18 + 9} cy={18 + 5 * 18 + 9} r="10" fill="#FB7185" fillOpacity="0.18" />
      <rect
        x={52 + 10 * 18 + 3}
        y={18 + 5 * 18 + 3}
        width="12"
        height="12"
        rx="4.5"
        fill="#FB7185"
      />
      <circle cx={52 + 10 * 18 + 6.8} cy={18 + 5 * 18 + 6.5} r="1.8" fill="#FFF1F2" fillOpacity="0.6" />
    </svg>
  );
}

function BreakoutPreviewSvg() {
  const rows = [
    { y: 30, fill: '#F43F5E', skips: [4] },
    { y: 45, fill: '#F59E0B', skips: [5] },
    { y: 60, fill: '#34D399', skips: [3, 4] },
    { y: 75, fill: '#22D3EE', skips: [2, 3, 4] },
  ];

  return (
    <svg
      className="home-preview-svg"
      viewBox="0 0 320 180"
      role="img"
      aria-label="Prévia do tabuleiro de Breakout com trajetória da bola"
    >
      <rect
        x="52"
        y="16"
        width="216"
        height="148"
        rx="6"
        fill="var(--bg-board)"
        stroke="var(--border-board)"
        strokeWidth="1"
      />
      {rows.map((row) =>
        [0, 1, 2, 3, 4, 5, 6].map((col) =>
          row.skips.includes(col) ? null : (
            <g key={`b-${row.y}-${col}`}>
              <rect
                x={64 + col * 28}
                y={row.y}
                width="24"
                height="10"
                rx="2.5"
                fill={row.fill}
              />
              <rect
                x={66 + col * 28}
                y={row.y + 1.5}
                width="20"
                height="2.2"
                rx="1"
                fill="#FFFFFF"
                fillOpacity="0.28"
              />
            </g>
          ),
        ),
      )}
      <polyline
        points="160,144 198,108 176,84"
        fill="none"
        stroke="#22D3EE"
        strokeOpacity="0.72"
        strokeWidth="1.8"
        strokeDasharray="4 4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="198" cy="108" r="7.5" fill="#22D3EE" fillOpacity="0.18" />
      <circle cx="198" cy="108" r="4.5" fill="var(--text-primary)" />
      <rect x="130" y="144" width="60" height="8" rx="4" fill="#A78BFA" />
      <rect x="136" y="145.5" width="48" height="2" rx="1" fill="#FFFFFF" fillOpacity="0.35" />
    </svg>
  );
}

function UpcomingPreviewSvg({ id }: { readonly id: UpcomingGameId }) {
  if (id === 'pong') {
    return (
      <svg className="home-upcoming-svg" viewBox="0 0 240 100" aria-hidden="true">
        <rect x="8" y="6" width="224" height="88" rx="6" fill="var(--bg-board)" stroke="var(--border-subtle)" />
        <line
          x1="120"
          y1="14"
          x2="120"
          y2="86"
          stroke="var(--border-strong)"
          strokeWidth="1.5"
          strokeDasharray="4 5"
        />
        <rect x="26" y="30" width="7" height="32" rx="3.5" fill="#A78BFA" />
        <rect x="207" y="42" width="7" height="32" rx="3.5" fill="#22D3EE" />
        <polyline
          points="36,44 128,22 204,54"
          fill="none"
          stroke="var(--text-secondary)"
          strokeOpacity="0.4"
          strokeWidth="1.4"
          strokeDasharray="3 3"
        />
        <circle cx="148" cy="31" r="4.2" fill="var(--text-primary)" />
      </svg>
    );
  }

  if (id === '2048') {
    const tiles = [
      { col: 0, row: 0, label: '2', fill: '#1E293B', fg: '#CBD5E1' },
      { col: 1, row: 0, label: '4', fill: '#334155', fg: '#E2E8F0' },
      { col: 2, row: 0, label: '16', fill: '#0E7490', fg: '#F8FAFC' },
      { col: 3, row: 0, label: '64', fill: '#7C3AED', fg: '#F8FAFC' },
      { col: 1, row: 1, label: '8', fill: '#1D4ED8', fg: '#F8FAFC' },
      { col: 2, row: 1, label: '32', fill: '#0F766E', fg: '#F8FAFC' },
      { col: 3, row: 1, label: '128', fill: '#D97706', fg: '#FFFBEB' },
    ];
    return (
      <svg className="home-upcoming-svg" viewBox="0 0 240 100" aria-hidden="true">
        <rect x="8" y="6" width="224" height="88" rx="6" fill="var(--bg-board)" stroke="var(--border-subtle)" />
        {[0, 1, 2, 3].map((col) =>
          [0, 1].map((row) => (
            <rect
              key={`slot-${col}-${row}`}
              x={38 + col * 42}
              y={16 + row * 36}
              width="34"
              height="28"
              rx="4"
              fill="var(--bg-panel)"
              stroke="var(--border-subtle)"
              strokeOpacity="0.5"
            />
          )),
        )}
        {tiles.map((tile) => (
          <g key={`t-${tile.col}-${tile.row}`}>
            <rect
              x={38 + tile.col * 42}
              y={16 + tile.row * 36}
              width="34"
              height="28"
              rx="4"
              fill={tile.fill}
            />
            <text
              x={38 + tile.col * 42 + 17}
              y={16 + tile.row * 36 + 18}
              textAnchor="middle"
              fill={tile.fg}
              fontSize="11"
              fontWeight="700"
              fontFamily="Space Grotesk, sans-serif"
            >
              {tile.label}
            </text>
          </g>
        ))}
      </svg>
    );
  }

  return (
    <svg className="home-upcoming-svg" viewBox="0 0 240 100" aria-hidden="true">
      <rect x="8" y="6" width="224" height="88" rx="6" fill="var(--bg-board)" stroke="var(--border-subtle)" />
      {[0, 1, 2, 3, 4].map((col) => (
        <g key={`inv-${col}`}>
          <rect x={44 + col * 34} y="18" width="16" height="10" rx="2" fill="#F472B6" fillOpacity="0.8" />
          <rect x={52 + col * 34} y="34" width="16" height="10" rx="2" fill="#A78BFA" fillOpacity="0.72" />
        </g>
      ))}
      <line x1="120" y1="74" x2="120" y2="52" stroke="#22D3EE" strokeWidth="2" strokeLinecap="round" />
      <rect x="52" y="64" width="26" height="6" rx="2" fill="#34D399" fillOpacity="0.45" />
      <rect x="162" y="64" width="26" height="6" rx="2" fill="#34D399" fillOpacity="0.45" />
      <path d="M 108 82 L 120 74 L 132 82 Z" fill="#22D3EE" />
    </svg>
  );
}

function PlayablePreview({ id }: { readonly id: GameId }) {
  if (id === 'snake') {
    return <SnakePreviewSvg />;
  }
  if (id === 'breakout') {
    return <BreakoutPreviewSvg />;
  }
  return <TetrisPreviewSvg />;
}

export function HomeView({
  highScores,
  lastPlayedGame,
  remoteConnectedCount,
  isMuted,
  isFullscreen,
  fullscreenSupported,
  onSelectGame,
  onOpenRemoteDialog,
  onToggleMute,
  onOpenSettings,
  onToggleFullscreen,
}: HomeViewProps) {
  return (
    <div className="app-shell">
      <header className="game-header home-header">
        <div className="header-brand-group">
          <div className="brand-mark" aria-label="Arcade">
            ARCADE<span className="brand-dot">.</span>
          </div>
          <span className="home-catalog-count tabular">
            {GAME_REGISTRY.length} jogos prontos
          </span>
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
            className="icon-btn"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Ativar som' : 'Silenciar som'}
            aria-pressed={isMuted}
            title={isMuted ? 'Ativar som' : 'Silenciar'}
          >
            {isMuted ? <VolumeMutedIcon /> : <VolumeIcon />}
          </button>

          {fullscreenSupported && (
            <button
              type="button"
              className="icon-btn"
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
            onClick={onOpenSettings}
            aria-label="Abrir configurações"
            title="Configurações"
          >
            <SettingsIcon />
          </button>
        </div>
      </header>

      <main className="home-main">
        <div className="home-container">
          <section className="home-hero" aria-labelledby="home-title">
            <h1 id="home-title" className="home-title">
              Clássicos de precisão para jogar ou testar com IA.
            </h1>
            <p className="home-subtitle">
              Escolha um título abaixo para jogar no teclado e no toque, ou acompanhe agentes de decisão ao vivo.
            </p>
          </section>

          <section className="home-section" aria-labelledby="home-available-heading">
            <div className="home-section-head">
              <h2 id="home-available-heading" className="home-section-title">
                Disponíveis agora
              </h2>
            </div>

            <div className="home-playable-grid">
              {GAME_REGISTRY.map((game) => {
                const record = highScores[game.id];
                const hasRecord = record.bestScore > 0;
                const isRecent = game.id === lastPlayedGame;

                return (
                  <article
                    key={game.id}
                    className="home-game-card"
                    data-game={game.id}
                  >
                    <div className="home-card-media">
                      <PlayablePreview id={game.id} />
                      <span className="home-card-grid-pill tabular">{game.gridLabel}</span>
                    </div>

                    <header className="home-card-header">
                      <div className="home-card-title-row">
                        <h3 className="home-card-title">
                          <button
                            type="button"
                            className="home-card-primary-trigger"
                            onClick={() => onSelectGame(game.id)}
                          >
                            {game.name}
                          </button>
                        </h3>
                        {isRecent && (
                          <span className="home-recent-badge">Último jogado</span>
                        )}
                      </div>

                      <div className="home-card-record tabular">
                        <TrophyIcon size={13} />
                        {hasRecord
                          ? `Recorde ${intFormatter.format(record.bestScore)}`
                          : 'Sem recorde ainda'}
                      </div>
                    </header>

                    <div className="home-card-body">
                      <p className="home-card-desc">{game.tagline}</p>
                      <div className="home-card-tags">
                        <span className="home-card-tag">{game.aiCapability}</span>
                        <span className="home-card-tag">Teclado e toque</span>
                      </div>
                    </div>

                    <footer className="home-card-footer">
                      <button
                        type="button"
                        className="btn btn-primary btn-compact home-play-btn"
                        onClick={() => onSelectGame(game.id)}
                      >
                        <PlayIcon size={13} />
                        Jogar {game.name}
                      </button>

                      <button
                        type="button"
                        className="btn btn-secondary btn-compact home-ai-btn"
                        onClick={() => onSelectGame(game.id, { openAiPanel: true })}
                      >
                        <BotIcon size={14} />
                        Abrir com IA
                      </button>
                    </footer>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="home-section home-upcoming-section" aria-labelledby="home-upcoming-heading">
            <div className="home-section-head">
              <h2 id="home-upcoming-heading" className="home-section-title">
                Próximos jogos
              </h2>
              <span className="home-section-note">Em preparação no catálogo</span>
            </div>

            <div className="home-upcoming-grid">
              {UPCOMING_GAMES.map((game) => (
                <article key={game.id} className="home-upcoming-card">
                  <div className="home-upcoming-media">
                    <UpcomingPreviewSvg id={game.id} />
                  </div>

                  <header className="home-upcoming-header">
                    <div className="home-upcoming-title-group">
                      <h3 className="home-upcoming-title">{game.name}</h3>
                      <span className="home-upcoming-local">{game.localName}</span>
                    </div>
                    <span className="home-soon-badge">Em breve</span>
                  </header>

                  <p className="home-upcoming-desc">{game.tagline}</p>
                </article>
              ))}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
