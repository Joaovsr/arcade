import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import type { GameAction } from '../engine/types';
import { GAME_REGISTRY, getGameMeta } from '../games/registry';
import type { SnakeDirection } from '../games/snake/types';
import {
  RemoteControllerClient,
  type RemoteControllerSnapshot,
} from '../platform/remoteClient';
import type { RemoteCommand } from '../platform/remoteProtocol';
import type { GameId } from '../platform/types';
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ExitFullscreenIcon,
  FullscreenIcon,
  HardDropIcon,
  HoldIcon,
  HomeGridIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  RotateCCWIcon,
  RotateCWIcon,
} from './Icons';

export interface RemoteControllerViewProps {
  readonly roomCode: string;
}

const intFormatter = new Intl.NumberFormat('pt-BR');
const SWIPE_THRESHOLD_PX = 22;

function vibrateMobile(enabled: boolean, pattern: number | readonly number[]): void {
  if (!enabled || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return;
  }
  try {
    navigator.vibrate(typeof pattern === 'number' ? pattern : [...pattern]);
  } catch {
    // ignore unsupported haptic errors
  }
}

interface HoldButtonProps {
  readonly className?: string;
  readonly ariaLabel: string;
  readonly label?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly onRelease?: () => void;
  readonly children: ReactNode;
}

function PadButton({
  className = 'remote-pad-btn',
  ariaLabel,
  label,
  disabled = false,
  onPress,
  onRelease,
  children,
}: HoldButtonProps) {
  const pressedRef = useRef(false);

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled) {
      return;
    }
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      undefined;
    }
    if (!pressedRef.current) {
      pressedRef.current = true;
      e.currentTarget.dataset.pressed = 'true';
      onPress();
    }
  };

  const handlePointerEnd = (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (pressedRef.current) {
      pressedRef.current = false;
      delete e.currentTarget.dataset.pressed;
      onRelease?.();
    }
  };

  return (
    <button
      type="button"
      className={className}
      aria-label={ariaLabel}
      disabled={disabled}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={handlePointerEnd}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
      {label && <span className="remote-pad-label">{label}</span>}
    </button>
  );
}

interface BreakoutTrackpadProps {
  readonly disabled: boolean;
  readonly onNormChange: (normX: number) => void;
}

function BreakoutTrackpad({ disabled, onNormChange }: BreakoutTrackpadProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const pendingNormRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const [thumbNorm, setThumbNorm] = useState(0.5);
  const [dragging, setDragging] = useState(false);

  const flushNorm = useCallback(() => {
    rafRef.current = null;
    if (pendingNormRef.current !== null) {
      const value = pendingNormRef.current;
      pendingNormRef.current = null;
      onNormChange(value);
    }
  }, [onNormChange]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const norm = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setThumbNorm(norm);
    pendingNormRef.current = norm;
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(flushNorm);
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled) {
      return;
    }
    e.preventDefault();
    activePointerRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      undefined;
    }
    setDragging(true);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || activePointerRef.current !== e.pointerId) {
      return;
    }
    e.preventDefault();
    updateFromClientX(e.clientX);
  };

  const handlePointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) {
      return;
    }
    activePointerRef.current = null;
    setDragging(false);
  };

  return (
    <div
      ref={trackRef}
      className="remote-trackpad"
      data-dragging={dragging ? 'true' : 'false'}
      data-disabled={disabled ? 'true' : 'false'}
      role="slider"
      aria-label="Controle horizontal"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(thumbNorm * 100)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={handlePointerEnd}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="remote-trackpad-guide" aria-hidden="true" />
      <div
        className="remote-trackpad-paddle"
        style={{ left: `${thumbNorm * 100}%` }}
        aria-hidden="true"
      />
      <span className="remote-trackpad-hint">Arraste o dedo para mover</span>
    </div>
  );
}

export default function RemoteControllerView({ roomCode }: RemoteControllerViewProps) {
  const [client] = useState(() => new RemoteControllerClient(roomCode));
  const [snapshot, setSnapshot] = useState<RemoteControllerSnapshot>(() => client.getSnapshot());
  const [vibrationEnabled, setVibrationEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && document.fullscreenElement !== null,
  );

  const vibrationRef = useRef(vibrationEnabled);
  vibrationRef.current = vibrationEnabled;

  const heldTetrisActionsRef = useRef<Set<GameAction>>(new Set());
  const breakoutAxisRef = useRef<-1 | 0 | 1>(0);
  const swipeOriginRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const sendCommand = useCallback(
    (command: RemoteCommand) => {
      client.sendCommand(command);
    },
    [client],
  );

  const releaseAllInputs = useCallback(() => {
    for (const action of heldTetrisActionsRef.current) {
      client.sendCommand({ kind: 'tetris-release', action });
    }
    heldTetrisActionsRef.current.clear();
    if (breakoutAxisRef.current !== 0) {
      breakoutAxisRef.current = 0;
      client.sendCommand({ kind: 'breakout-axis', axis: 0 });
    }
  }, [client]);

  useEffect(() => {
    document.title = `CONTROLE · ${roomCode}`;
    const unsubscribeSnap = client.subscribe(setSnapshot);
    const unsubscribeHaptic = client.onHaptic((pattern) => {
      vibrateMobile(vibrationRef.current, pattern);
    });
    client.connect();

    const handleVisibility = () => {
      if (document.hidden) {
        releaseAllInputs();
      }
    };
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement !== null);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      releaseAllInputs();
      unsubscribeSnap();
      unsubscribeHaptic();
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      client.disconnect();
    };
  }, [client, releaseAllInputs, roomCode]);

  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null;
    let disposed = false;

    const requestWakeLock = async () => {
      if (disposed || document.hidden || !('wakeLock' in navigator)) {
        return;
      }
      try {
        sentinel = await navigator.wakeLock.request('screen');
      } catch {
        // Wake lock unavailable or denied
      }
    };

    void requestWakeLock();

    const handleVisibility = () => {
      if (!document.hidden) {
        void requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      void sentinel?.release().catch(() => undefined);
    };
  }, []);

  const fullscreenSupported =
    typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);

  const handleToggleFullscreen = () => {
    if (!fullscreenSupported) {
      return;
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
  };

  const handleSelectGame = (gameId: GameId) => {
    releaseAllInputs();
    vibrateMobile(vibrationRef.current, 10);
    sendCommand({ kind: 'select-game', gameId });
  };

  const handleSystem = (action: 'start' | 'restart' | 'pause' | 'goHome') => {
    releaseAllInputs();
    vibrateMobile(vibrationRef.current, 12);
    sendCommand({ kind: 'system', action });
  };

  const handleTetrisPress = (action: GameAction) => {
    heldTetrisActionsRef.current.add(action);
    vibrateMobile(vibrationRef.current, action === 'hardDrop' ? 14 : 8);
    sendCommand({ kind: 'tetris-press', action });
  };

  const handleTetrisRelease = (action: GameAction) => {
    heldTetrisActionsRef.current.delete(action);
    sendCommand({ kind: 'tetris-release', action });
  };

  const handleSnakeDir = (direction: SnakeDirection) => {
    vibrateMobile(vibrationRef.current, 8);
    sendCommand({ kind: 'snake-dir', direction });
  };

  const handleBreakoutAxis = (axis: -1 | 0 | 1) => {
    breakoutAxisRef.current = axis;
    if (axis !== 0) {
      vibrateMobile(vibrationRef.current, 8);
    }
    sendCommand({ kind: 'breakout-axis', axis });
  };

  const handleBreakoutPaddle = useCallback(
    (normX: number) => {
      sendCommand({ kind: 'breakout-paddle', normX });
    },
    [sendCommand],
  );

  const handleBreakoutLaunch = () => {
    vibrateMobile(vibrationRef.current, 14);
    sendCommand({ kind: 'breakout-launch' });
  };

  const handleSnakeSwipeDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLElement && e.target.closest('button')) {
      return;
    }
    swipeOriginRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
  };

  const handleSnakeSwipeMove = (e: PointerEvent<HTMLDivElement>) => {
    const origin = swipeOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) {
      return;
    }
    const dx = e.clientX - origin.x;
    const dy = e.clientY - origin.y;
    if (Math.hypot(dx, dy) < SWIPE_THRESHOLD_PX) {
      return;
    }
    const direction: SnakeDirection =
      Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
    handleSnakeDir(direction);
    swipeOriginRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
  };

  const handleSnakeSwipeEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (swipeOriginRef.current?.pointerId === e.pointerId) {
      swipeOriginRef.current = null;
    }
  };

  const hostState = snapshot.hostState;
  const currentView = hostState?.view ?? 'home';
  const currentPhase = hostState?.phase ?? 'menu';
  const aiActive = hostState?.aiEnabled ?? false;
  const isReady = snapshot.status === 'connected' && snapshot.hostConnected;
  const canPause = isReady && currentView !== 'home' && (currentPhase === 'playing' || currentPhase === 'paused');

  const connectionLabel =
    snapshot.status === 'error'
      ? 'Erro'
      : snapshot.status === 'reconnecting'
        ? 'Reconectando'
        : !snapshot.hostConnected
          ? 'Aguardando PC'
          : 'Conectado';

  const activeMeta = currentView === 'home' ? null : getGameMeta(currentView);

  return (
    <div className="remote-shell">
      <header className="remote-topbar">
        <div className="remote-topbar-left">
          <span
            className="remote-conn-pill"
            data-ready={isReady ? 'true' : 'false'}
            data-status={snapshot.status}
          >
            <span className="remote-conn-dot" aria-hidden="true" />
            <span>{connectionLabel}</span>
            <span className="remote-conn-code tabular">{roomCode}</span>
          </span>

          {hostState && currentView !== 'home' && (
            <div className="remote-live-stats tabular" aria-label="Pontuação atual">
              <span>{intFormatter.format(hostState.score)} pts</span>
              <span>{activeMeta?.levelLabel ?? 'Nv'} {hostState.level}</span>
              <span>
                {hostState.secondaryLabel} {hostState.secondaryValue}
              </span>
            </div>
          )}
        </div>

        <div className="remote-topbar-actions">
          <button
            type="button"
            className="icon-btn remote-top-btn"
            disabled={!isReady || currentView === 'home'}
            onClick={() => handleSystem('goHome')}
            aria-label="Ir para a página inicial no computador"
            title="Início"
          >
            <HomeGridIcon size={15} />
          </button>

          <button
            type="button"
            className="icon-btn remote-top-btn"
            disabled={!canPause}
            onClick={() => handleSystem('pause')}
            aria-label={currentPhase === 'paused' ? 'Continuar partida' : 'Pausar partida'}
            title={currentPhase === 'paused' ? 'Continuar' : 'Pausar'}
          >
            {currentPhase === 'paused' ? <PlayIcon size={14} /> : <PauseIcon size={15} />}
          </button>

          <button
            type="button"
            className="remote-vib-btn"
            aria-pressed={vibrationEnabled}
            onClick={() => setVibrationEnabled((v) => !v)}
            title="Alternar vibração do controle"
          >
            {vibrationEnabled ? 'Vibra' : 'Sem vibra'}
          </button>

          {fullscreenSupported && (
            <button
              type="button"
              className="icon-btn remote-top-btn"
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            >
              {isFullscreen ? <ExitFullscreenIcon size={15} /> : <FullscreenIcon size={15} />}
            </button>
          )}
        </div>
      </header>

      <nav className="remote-game-bar" aria-label="Escolher jogo no computador">
        {GAME_REGISTRY.map((game) => (
          <button
            key={game.id}
            type="button"
            className="remote-game-pill"
            aria-pressed={currentView === game.id}
            disabled={!isReady}
            onClick={() => handleSelectGame(game.id)}
          >
            {game.name}
          </button>
        ))}
      </nav>

      {aiActive && isReady && (
        <div className="remote-ai-banner" role="status">
          IA ativa no computador. Desative a IA no PC para assumir o controle manual.
        </div>
      )}

      {snapshot.error && (
        <div className="remote-error-banner" role="alert">
          {snapshot.error}
        </div>
      )}

      <main className="remote-deck">
        {!isReady ? (
          <section className="remote-center-card" aria-live="polite">
            <h1 className="remote-center-title">
              {snapshot.status === 'error'
                ? 'Conexão interrompida'
                : 'Conectando ao computador'}
            </h1>
            <p className="remote-center-desc">
              {snapshot.status === 'error'
                ? 'Escaneie o QR code novamente na tela do computador.'
                : `Mantendo a sala ${roomCode} pronta. Deixe o jogo aberto no computador.`}
            </p>
          </section>
        ) : currentView === 'home' ? (
          <section className="remote-home-launcher" aria-label="Escolher jogo">
            <h1 className="remote-launcher-title">Escolha um jogo no computador</h1>
            <div className="remote-launcher-grid">
              {GAME_REGISTRY.map((game) => (
                <button
                  key={game.id}
                  type="button"
                  className="remote-launcher-card"
                  onClick={() => handleSelectGame(game.id)}
                >
                  <span className="remote-launcher-name">{game.name}</span>
                  <span className="remote-launcher-tag">{game.tagline}</span>
                </button>
              ))}
            </div>
          </section>
        ) : currentPhase !== 'playing' ? (
          <section className="remote-center-card">
            <span className="remote-game-eyebrow">{activeMeta?.name ?? currentView}</span>
            <h1 className="remote-center-title">
              {currentPhase === 'paused'
                ? 'Partida pausada'
                : currentPhase === 'gameOver'
                  ? 'Fim de jogo'
                  : 'Pronto para jogar'}
            </h1>
            {hostState && (currentPhase === 'paused' || currentPhase === 'gameOver') && (
              <p className="remote-center-score tabular">
                {intFormatter.format(hostState.score)} pontos · {activeMeta?.levelLabel ?? 'Nível'} {hostState.level}
              </p>
            )}
            <div className="remote-center-actions">
              <button
                type="button"
                className="btn btn-primary remote-cta-btn"
                onClick={() => handleSystem('start')}
              >
                <PlayIcon size={16} />
                {currentPhase === 'paused'
                  ? 'Continuar'
                  : currentPhase === 'gameOver'
                    ? 'Jogar novamente'
                    : 'Iniciar partida'}
              </button>
              {currentPhase === 'paused' && (
                <button
                  type="button"
                  className="btn btn-secondary remote-cta-btn"
                  onClick={() => handleSystem('restart')}
                >
                  <RefreshIcon size={15} />
                  Reiniciar
                </button>
              )}
            </div>
          </section>
        ) : currentView === 'tetris' ? (
          <section className="remote-pad-tetris" aria-label="Controles de Tetris">
            <div className="remote-tetris-move" role="group" aria-label="Movimento">
              <PadButton
                ariaLabel="Mover para a esquerda"
                disabled={aiActive}
                onPress={() => handleTetrisPress('moveLeft')}
                onRelease={() => handleTetrisRelease('moveLeft')}
              >
                <ArrowLeftIcon size={24} />
              </PadButton>
              <PadButton
                ariaLabel="Descer mais rápido"
                disabled={aiActive}
                onPress={() => handleTetrisPress('softDrop')}
                onRelease={() => handleTetrisRelease('softDrop')}
              >
                <ArrowDownIcon size={24} />
              </PadButton>
              <PadButton
                ariaLabel="Mover para a direita"
                disabled={aiActive}
                onPress={() => handleTetrisPress('moveRight')}
                onRelease={() => handleTetrisRelease('moveRight')}
              >
                <ArrowRightIcon size={24} />
              </PadButton>
            </div>

            <div className="remote-tetris-actions" role="group" aria-label="Ações de rotação e queda">
              <PadButton
                ariaLabel="Reservar peça"
                label="Hold"
                disabled={aiActive}
                onPress={() => handleTetrisPress('hold')}
                onRelease={() => handleTetrisRelease('hold')}
              >
                <HoldIcon size={19} />
              </PadButton>
              <PadButton
                ariaLabel="Girar anti-horário"
                label="Esq"
                disabled={aiActive}
                onPress={() => handleTetrisPress('rotateCCW')}
                onRelease={() => handleTetrisRelease('rotateCCW')}
              >
                <RotateCCWIcon size={20} />
              </PadButton>
              <PadButton
                ariaLabel="Girar horário"
                label="Dir"
                disabled={aiActive}
                onPress={() => handleTetrisPress('rotateCW')}
                onRelease={() => handleTetrisRelease('rotateCW')}
              >
                <RotateCWIcon size={20} />
              </PadButton>
              <PadButton
                className="remote-pad-btn remote-pad-btn-primary remote-drop-wide"
                ariaLabel="Queda rápida"
                label="Drop"
                disabled={aiActive}
                onPress={() => handleTetrisPress('hardDrop')}
                onRelease={() => handleTetrisRelease('hardDrop')}
              >
                <HardDropIcon size={22} />
              </PadButton>
            </div>
          </section>
        ) : currentView === 'snake' || currentView === '2048' ? (
          <section
            className="remote-pad-snake"
            aria-label="Controle direcional"
            onPointerDown={handleSnakeSwipeDown}
            onPointerMove={handleSnakeSwipeMove}
            onPointerUp={handleSnakeSwipeEnd}
            onPointerCancel={handleSnakeSwipeEnd}
          >
            <div className="remote-dpad-grid" role="group" aria-label="Direcional">
              <div className="remote-dpad-up">
                <PadButton
                  className="remote-pad-btn remote-dpad-btn"
                  ariaLabel="Mover para cima"
                  disabled={aiActive}
                  onPress={() => handleSnakeDir('up')}
                >
                  <ArrowUpIcon size={26} />
                </PadButton>
              </div>
              <div className="remote-dpad-left">
                <PadButton
                  className="remote-pad-btn remote-dpad-btn"
                  ariaLabel="Mover para a esquerda"
                  disabled={aiActive}
                  onPress={() => handleSnakeDir('left')}
                >
                  <ArrowLeftIcon size={26} />
                </PadButton>
              </div>
              <div className="remote-dpad-center" aria-hidden="true" />
              <div className="remote-dpad-right">
                <PadButton
                  className="remote-pad-btn remote-dpad-btn"
                  ariaLabel="Mover para a direita"
                  disabled={aiActive}
                  onPress={() => handleSnakeDir('right')}
                >
                  <ArrowRightIcon size={26} />
                </PadButton>
              </div>
              <div className="remote-dpad-down">
                <PadButton
                  className="remote-pad-btn remote-dpad-btn"
                  ariaLabel="Mover para baixo"
                  disabled={aiActive}
                  onPress={() => handleSnakeDir('down')}
                >
                  <ArrowDownIcon size={26} />
                </PadButton>
              </div>
            </div>
            <p className="remote-snake-hint">Toque nas setas ou deslize o dedo em qualquer direção</p>
          </section>
        ) : (
          <section className="remote-pad-breakout" aria-label="Movimento e ação">
            <BreakoutTrackpad disabled={aiActive} onNormChange={handleBreakoutPaddle} />

            <div className="remote-breakout-row" role="group" aria-label="Controles de movimento e ação">
              <PadButton
                ariaLabel="Mover para a esquerda"
                disabled={aiActive}
                onPress={() => handleBreakoutAxis(-1)}
                onRelease={() => handleBreakoutAxis(0)}
              >
                <ArrowLeftIcon size={24} />
              </PadButton>

              <PadButton
                className={
                  currentView === 'invaders' || hostState?.ballDocked
                    ? 'remote-pad-btn remote-pad-btn-primary'
                    : 'remote-pad-btn'
                }
                ariaLabel={currentView === 'invaders' ? 'Disparar' : 'Lançar bola'}
                label={currentView === 'invaders' ? 'Disparar' : 'Lançar'}
                disabled={aiActive || (currentView !== 'invaders' && !hostState?.ballDocked)}
                onPress={handleBreakoutLaunch}
              >
                <PlayIcon size={18} />
              </PadButton>

              <PadButton
                ariaLabel="Mover para a direita"
                disabled={aiActive}
                onPress={() => handleBreakoutAxis(1)}
                onRelease={() => handleBreakoutAxis(0)}
              >
                <ArrowRightIcon size={24} />
              </PadButton>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
