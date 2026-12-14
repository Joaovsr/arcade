import type { ReactNode } from 'react';
import type { AiRuntimeStatus } from '../ai/types';
import type { GameAction, HudSnapshot } from '../engine/types';
import { formatKeyCode } from '../input/keyLabels';
import type { GameId } from '../platform/types';
import type { KeyBindings } from '../storage/types';
import { GameHeader } from './GameHeader';
import { HoldPanel } from './HoldPanel';
import { KeyboardHints } from './KeyboardHints';
import { LevelProgress } from './LevelProgress';
import { NextPiecesPanel } from './NextPiecesPanel';
import { ScorePanel } from './ScorePanel';
import { TetrominoPreview } from './TetrominoPreview';
import { TouchControls } from './TouchControls';

interface GameLayoutProps {
  readonly activeGame: GameId;
  readonly onSelectGame: (id: GameId) => void;
  readonly onGoHome: () => void;
  readonly hud: HudSnapshot;
  readonly bindings: KeyBindings;
  readonly isMuted: boolean;
  readonly isFullscreen: boolean;
  readonly fullscreenSupported: boolean;
  readonly aiPanelOpen: boolean;
  readonly aiEnabled: boolean;
  readonly aiStatus: AiRuntimeStatus;
  readonly remoteConnectedCount: number;
  readonly board: ReactNode;
  readonly aiPanel: ReactNode;
  readonly onToggleAiPanel: () => void;
  readonly onCloseAiPanel: () => void;
  readonly onOpenRemoteDialog: () => void;
  readonly onToggleMute: () => void;
  readonly onOpenSettings: () => void;
  readonly onToggleFullscreen: () => void;
  readonly onTogglePause: () => void;
  readonly onTouchPress: (action: GameAction) => void;
  readonly onTouchRelease: (action: GameAction) => void;
  readonly onUserInteract: () => void;
}

const numberFormatter = new Intl.NumberFormat('pt-BR');

export function GameLayout({
  activeGame,
  onSelectGame,
  onGoHome,
  hud,
  bindings,
  isMuted,
  isFullscreen,
  fullscreenSupported,
  aiPanelOpen,
  aiEnabled,
  aiStatus,
  remoteConnectedCount,
  board,
  aiPanel,
  onToggleAiPanel,
  onCloseAiPanel,
  onOpenRemoteDialog,
  onToggleMute,
  onOpenSettings,
  onToggleFullscreen,
  onTogglePause,
  onTouchPress,
  onTouchRelease,
  onUserInteract,
}: GameLayoutProps) {
  const { stats, hold, holdLocked, nextQueue, callout, phase } = hud;

  return (
    <div className="app-shell">
      <GameHeader
        activeGame={activeGame}
        onSelectGame={onSelectGame}
        onGoHome={onGoHome}
        phase={phase}
        stats={{
          score: stats.score,
          level: stats.level,
          secondaryLabel: 'Lin',
          secondaryValue: stats.lines,
        }}
        isMuted={isMuted}
        isFullscreen={isFullscreen}
        fullscreenSupported={fullscreenSupported}
        aiPanelOpen={aiPanelOpen}
        aiEnabled={aiEnabled}
        aiStatus={aiStatus}
        remoteConnectedCount={remoteConnectedCount}
        onToggleAiPanel={onToggleAiPanel}
        onOpenRemoteDialog={onOpenRemoteDialog}
        onToggleMute={onToggleMute}
        onOpenSettings={onOpenSettings}
        onToggleFullscreen={onToggleFullscreen}
        onTogglePause={onTogglePause}
      />

      <div className="mobile-hud-strip" aria-label="Resumo da partida">
        <div className="mobile-hud-stats">
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Pts</span>
            <span className="mobile-hud-value">{numberFormatter.format(stats.score)}</span>
          </div>
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Nv</span>
            <span className="mobile-hud-value">{stats.level}</span>
          </div>
          <div className="mobile-hud-metric">
            <span className="mobile-hud-label">Lin</span>
            <span className="mobile-hud-value">{stats.lines}</span>
          </div>
        </div>

        <div className="mobile-hud-previews">
          <div className="mobile-preview-box">
            <span className="mobile-preview-title">Hold</span>
            <TetrominoPreview
              kind={hold}
              cellSize={9}
              width={40}
              height={24}
              dimmed={holdLocked}
            />
          </div>

          <div className="mobile-preview-box">
            <span className="mobile-preview-title">Next</span>
            <div className="mobile-next-row">
              {nextQueue.map((kind, index) => (
                <TetrominoPreview
                  key={`${index}-${kind}`}
                  kind={kind}
                  cellSize={index === 0 ? 9 : 8}
                  width={index === 0 ? 38 : 32}
                  height={24}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      <main className="stage-main" data-ai-open={aiPanelOpen ? 'true' : 'false'}>
        <aside className="stage-col stage-col-left" aria-label="Reserva e progresso">
          <HoldPanel
            piece={hold}
            locked={holdLocked}
            keyLabel={formatKeyCode(bindings.hold)}
          />
          <div className="landscape-hide">
            <LevelProgress stats={stats} />
          </div>
          <div className="landscape-controls">
            <TouchControls
              variant="landscape-left"
              onPress={onTouchPress}
              onRelease={onTouchRelease}
              onInteract={onUserInteract}
            />
          </div>
        </aside>

        <section className="stage-col stage-col-center" aria-label="Área do jogo">
          {board}
        </section>

        <aside className="stage-col stage-col-right" aria-label="Pontuação e próximas peças">
          <div className="landscape-hide">
            <ScorePanel stats={stats} callout={callout} />
          </div>
          <NextPiecesPanel queue={nextQueue} />
          <div className="landscape-controls">
            <TouchControls
              variant="landscape-right"
              onPress={onTouchPress}
              onRelease={onTouchRelease}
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

      <KeyboardHints bindings={bindings} />

      <div className="mobile-touch-tray">
        <TouchControls
          variant="portrait"
          onPress={onTouchPress}
          onRelease={onTouchRelease}
          onInteract={onUserInteract}
        />
      </div>
    </div>
  );
}
