import { useCallback, useEffect, useRef, useState } from 'react';
import type { AiConfig, AiSnapshot } from '../../ai/types';
import { AiLogPanel } from '../../components/AiLogPanel';
import { GameHeader } from '../../components/GameHeader';
import type { GamePhase } from '../../engine/types';
import {
  isTextInputFocused,
  readBoardThemeColors,
  triggerHaptic,
  type GameScreenProps,
} from '../../platform/gameScreen';
import { mapGamePhaseToRemote } from '../../platform/remoteClient';
import { SnakeAiController } from './SnakeAiController';
import { SnakeEngine } from './SnakeEngine';
import { SnakeGameView } from './SnakeGameView';
import { SnakeRenderer } from './SnakeRenderer';
import type { SnakeDirection, SnakeHudSnapshot } from './types';

const SNAKE_KEY_DIRECTION: Readonly<Record<string, SnakeDirection>> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};

export default function SnakeScreen({
  settings,
  reducedMotion,
  settingsOpen,
  highScore,
  audioRef,
  remoteHost,
  remoteConnectedCount,
  isMuted,
  isFullscreen,
  fullscreenSupported,
  aiPanelOpen,
  onPersistHighScore,
  onPlayingChange,
  onSelectGame,
  onGoHome,
  onToggleAiPanel,
  onCloseAiPanel,
  onOpenRemoteDialog,
  onToggleMute,
  onOpenSettings,
  onToggleFullscreen,
  onUnlockAudio,
}: GameScreenProps) {
  const settingsRef = useRef(settings);
  const highScoreRef = useRef(highScore);
  const cellSizeRef = useRef(24);
  const persistRef = useRef(onPersistHighScore);

  settingsRef.current = settings;
  highScoreRef.current = highScore;
  persistRef.current = onPersistHighScore;

  const [engine] = useState(() => new SnakeEngine({ initialBestScore: highScore.bestScore }));
  const [renderer] = useState(() => new SnakeRenderer());
  const [aiController] = useState(
    () =>
      new SnakeAiController({
        engine,
        onTargetChange: (target) => {
          renderer.setAiTarget(target);
        },
      }),
  );

  const [hud, setHud] = useState<SnakeHudSnapshot>(() => engine.getHudSnapshot());
  const [aiSnapshot, setAiSnapshot] = useState<AiSnapshot>(() => aiController.getSnapshot());

  const phaseKindRef = useRef<GamePhase['kind']>(hud.phase.kind);
  const aiEnabledRef = useRef<boolean>(aiSnapshot.config.enabled);

  useEffect(() => {
    const themeColors = readBoardThemeColors();
    renderer.setOptions({
      particles: settings.particles,
      effectsIntensity: settings.effectsIntensity,
      reducedMotion,
      themeColors,
    });
  }, [renderer, reducedMotion, settings.theme, settings.particles, settings.effectsIntensity]);

  useEffect(() => {
    if (settingsOpen && engine.getHudSnapshot().phase.kind === 'playing') {
      engine.pause();
    }
  }, [engine, settingsOpen]);

  useEffect(() => {
    onPlayingChange(hud.phase.kind === 'playing');
  }, [hud.phase.kind, onPlayingChange]);

  useEffect(() => {
    aiController.attach();
    const unsubscribeAi = aiController.subscribe((snapshot) => {
      aiEnabledRef.current = snapshot.config.enabled;
      setAiSnapshot(snapshot);
    });
    void aiController.refreshServerStatus();

    const unsubscribeEngine = engine.subscribe((event) => {
      if (event.kind === 'hud') {
        phaseKindRef.current = event.snapshot.phase.kind;
        setHud(event.snapshot);
      } else if (event.kind === 'cue') {
        audioRef.current?.playCue(event.cue);
      } else if (event.kind === 'start') {
        renderer.resetEffects();
        renderer.onSnakeEvent(event, cellSizeRef.current);
      } else if (event.kind === 'eat') {
        const pattern = event.levelUp ? [16, 24, 16] : 12;
        renderer.onSnakeEvent(event, cellSizeRef.current);
        triggerHaptic(settingsRef.current.vibration, pattern);
        remoteHost.sendHaptic(pattern);
      } else if (event.kind === 'gameOver') {
        renderer.onSnakeEvent(event, cellSizeRef.current);
        triggerHaptic(settingsRef.current.vibration, [30, 40, 30]);
        remoteHost.sendHaptic([30, 40, 30]);
        const snap = engine.getHudSnapshot();
        persistRef.current('snake', snap.stats.score, snap.stats.level, snap.stats.apples);
      }
    });

    const handleVisibilityChange = () => {
      if (document.hidden) {
        const snap = engine.getHudSnapshot();
        persistRef.current('snake', snap.stats.score, snap.stats.level, snap.stats.apples);
        if (snap.phase.kind === 'playing') {
          engine.pause();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      const snap = engine.getHudSnapshot();
      persistRef.current('snake', snap.stats.score, snap.stats.level, snap.stats.apples);
      aiController.dispose();
      unsubscribeAi();
      unsubscribeEngine();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      onPlayingChange(false);
    };
  }, [aiController, audioRef, engine, onPlayingChange, remoteHost, renderer]);

  useEffect(() => {
    remoteHost.publishState({
      view: 'snake',
      phase: mapGamePhaseToRemote(hud.phase.kind),
      score: hud.stats.score,
      level: hud.stats.level,
      secondaryLabel: 'Maçãs',
      secondaryValue: hud.stats.apples,
      aiEnabled: aiSnapshot.config.enabled,
    });
  }, [
    aiSnapshot.config.enabled,
    hud.phase.kind,
    hud.stats.apples,
    hud.stats.level,
    hud.stats.score,
    remoteHost,
  ]);

  useEffect(() => {
    return remoteHost.onCommand((command) => {
      if (command.kind === 'snake-dir') {
        if (phaseKindRef.current === 'playing' && !aiEnabledRef.current) {
          onUnlockAudio();
          engine.setDirection(command.direction);
        }
        return;
      }
      if (command.kind === 'system') {
        if (command.action === 'start') {
          const current = phaseKindRef.current;
          if (current === 'menu' || current === 'gameover') {
            onUnlockAudio();
            engine.setBestScore(highScoreRef.current.bestScore);
            engine.start();
          } else if (current === 'paused') {
            onUnlockAudio();
            engine.resume();
          }
        } else if (command.action === 'restart') {
          onUnlockAudio();
          engine.setBestScore(highScoreRef.current.bestScore);
          engine.start();
        } else if (command.action === 'pause') {
          const current = phaseKindRef.current;
          if (current === 'playing' || current === 'paused') {
            onUnlockAudio();
            engine.togglePause();
          }
        }
      }
    });
  }, [engine, onUnlockAudio, remoteHost]);

  useEffect(() => {
    if (settingsOpen) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTextInputFocused()) {
        return;
      }

      if (event.code === 'Escape') {
        const phase = phaseKindRef.current;
        if (phase === 'playing' || phase === 'paused') {
          event.preventDefault();
          onUnlockAudio();
          engine.togglePause();
        }
        return;
      }

      const direction = SNAKE_KEY_DIRECTION[event.code];
      if (direction === undefined || aiEnabledRef.current) {
        return;
      }
      if (phaseKindRef.current === 'playing') {
        event.preventDefault();
        onUnlockAudio();
        engine.setDirection(direction);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [engine, onUnlockAudio, settingsOpen]);

  const handleStart = useCallback(() => {
    onUnlockAudio();
    engine.setBestScore(highScoreRef.current.bestScore);
    engine.start();
  }, [engine, onUnlockAudio]);

  const handleResume = useCallback(() => {
    onUnlockAudio();
    engine.resume();
  }, [engine, onUnlockAudio]);

  const handleTogglePause = useCallback(() => {
    onUnlockAudio();
    engine.togglePause();
  }, [engine, onUnlockAudio]);

  const handleRequestRestart = useCallback(() => {
    onUnlockAudio();
    engine.requestRestart();
  }, [engine, onUnlockAudio]);

  const handleConfirmRestart = useCallback(() => {
    onUnlockAudio();
    engine.setBestScore(highScoreRef.current.bestScore);
    engine.confirmRestart();
  }, [engine, onUnlockAudio]);

  const handleCancelRestart = useCallback(() => {
    engine.cancelRestart();
  }, [engine]);

  const handleDirection = useCallback(
    (direction: SnakeDirection) => {
      onUnlockAudio();
      if (aiEnabledRef.current) {
        return;
      }
      engine.setDirection(direction);
    },
    [engine, onUnlockAudio],
  );

  const ensurePlayingForAi = useCallback(() => {
    const currentPhase = engine.getHudSnapshot().phase.kind;
    if (currentPhase === 'menu' || currentPhase === 'gameover') {
      engine.setBestScore(highScoreRef.current.bestScore);
      engine.start();
    } else if (currentPhase === 'paused') {
      engine.resume();
    }
  }, [engine]);

  const handleToggleAiEnabled = useCallback(() => {
    onUnlockAudio();
    const willEnable = !aiController.getSnapshot().config.enabled;
    if (willEnable) {
      ensurePlayingForAi();
    }
    aiController.toggleEnabled();
  }, [aiController, ensurePlayingForAi, onUnlockAudio]);

  const handleTriggerSingleMove = useCallback(() => {
    onUnlockAudio();
    ensurePlayingForAi();
    aiController.triggerSingleMove();
  }, [aiController, ensurePlayingForAi, onUnlockAudio]);

  const handleClearAiLogs = useCallback(() => {
    aiController.clearLogs();
  }, [aiController]);

  const handleChangeAiConfig = useCallback(
    (patch: Partial<AiConfig>) => {
      if (patch.enabled === true) {
        onUnlockAudio();
        ensurePlayingForAi();
      }
      aiController.setConfig(patch);
    },
    [aiController, ensurePlayingForAi, onUnlockAudio],
  );

  const handleRefreshLmStudio = useCallback(
    (baseUrl?: string) => {
      void aiController.refreshLmStudioModels(baseUrl);
    },
    [aiController],
  );

  return (
    <SnakeGameView
      engine={engine}
      renderer={renderer}
      aiController={aiController}
      hud={hud}
      aiPanelOpen={aiPanelOpen}
      cellSizeRef={cellSizeRef}
      onStart={handleStart}
      onResume={handleResume}
      onRequestRestart={handleRequestRestart}
      onConfirmRestart={handleConfirmRestart}
      onCancelRestart={handleCancelRestart}
      onOpenSettings={onOpenSettings}
      onDirection={handleDirection}
      onCloseAiPanel={onCloseAiPanel}
      onUserInteract={onUnlockAudio}
      header={
        <GameHeader
          activeGame="snake"
          onSelectGame={onSelectGame}
          onGoHome={onGoHome}
          phase={hud.phase}
          stats={{
            score: hud.stats.score,
            level: hud.stats.level,
            secondaryLabel: 'Maçãs',
            secondaryValue: hud.stats.apples,
          }}
          isMuted={isMuted}
          isFullscreen={isFullscreen}
          fullscreenSupported={fullscreenSupported}
          aiPanelOpen={aiPanelOpen}
          aiEnabled={aiSnapshot.config.enabled}
          aiStatus={aiSnapshot.status}
          remoteConnectedCount={remoteConnectedCount}
          onToggleAiPanel={onToggleAiPanel}
          onOpenRemoteDialog={onOpenRemoteDialog}
          onToggleMute={onToggleMute}
          onOpenSettings={onOpenSettings}
          onToggleFullscreen={onToggleFullscreen}
          onTogglePause={handleTogglePause}
        />
      }
      aiPanel={
        <AiLogPanel
          gameId="snake"
          snapshot={aiSnapshot}
          onToggleEnabled={handleToggleAiEnabled}
          onTriggerSingleMove={handleTriggerSingleMove}
          onClearLogs={handleClearAiLogs}
          onChangeConfig={handleChangeAiConfig}
          onRefreshLmStudio={handleRefreshLmStudio}
          onClose={onCloseAiPanel}
        />
      }
    />
  );
}
