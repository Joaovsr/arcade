import { useCallback, useEffect, useRef, useState } from 'react';
import { AiController } from '../../ai/AiController';
import type { AiConfig, AiSnapshot } from '../../ai/types';
import { AiLogPanel } from '../../components/AiLogPanel';
import { GameBoard } from '../../components/GameBoard';
import { GameLayout } from '../../components/GameLayout';
import { TetrisEngine } from '../../engine/TetrisEngine';
import type { GameAction, GamePhase, HudSnapshot } from '../../engine/types';
import { KeyboardController } from '../../input/KeyboardController';
import { TouchController } from '../../input/TouchController';
import {
  isTextInputFocused,
  readBoardThemeColors,
  type GameScreenProps,
} from '../../platform/gameScreen';
import { mapGamePhaseToRemote } from '../../platform/remoteClient';
import { BoardRenderer } from '../../renderer/BoardRenderer';

export default function TetrisScreen({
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
  const settingsOpenRef = useRef(settingsOpen);
  const highScoreRef = useRef(highScore);
  const cellSizeRef = useRef(28);
  const persistRef = useRef(onPersistHighScore);

  settingsRef.current = settings;
  settingsOpenRef.current = settingsOpen;
  highScoreRef.current = highScore;
  persistRef.current = onPersistHighScore;

  const [engine] = useState(() => new TetrisEngine({ initialBestScore: highScore.bestScore }));
  const [renderer] = useState(() => new BoardRenderer());
  const [aiController] = useState(
    () =>
      new AiController({
        engine,
        onTargetChange: (target) => {
          renderer.setAiTarget(target);
        },
      }),
  );

  const [hud, setHud] = useState<HudSnapshot>(() => engine.getHudSnapshot());
  const [aiSnapshot, setAiSnapshot] = useState<AiSnapshot>(() => aiController.getSnapshot());

  const phaseKindRef = useRef<GamePhase['kind']>(hud.phase.kind);
  const aiEnabledRef = useRef<boolean>(aiSnapshot.config.enabled);
  const handleActionRef = useRef<(action: GameAction) => void>(() => undefined);

  const [keyboard] = useState(
    () =>
      new KeyboardController({
        bindings: settings.keyBindings,
        onAction: (action) => handleActionRef.current(action),
        isEnabled: () =>
          !settingsOpenRef.current &&
          !isTextInputFocused() &&
          (phaseKindRef.current === 'playing' || phaseKindRef.current === 'paused'),
      }),
  );

  const [touch] = useState(
    () =>
      new TouchController({
        onAction: (action) => handleActionRef.current(action),
        getVibrationEnabled: () => settingsRef.current.vibration,
      }),
  );

  handleActionRef.current = (action: GameAction) => {
    onUnlockAudio();
    if (action === 'pause') {
      if (!settingsOpenRef.current) {
        engine.togglePause();
      }
      return;
    }
    if (aiEnabledRef.current) {
      return;
    }
    engine.dispatch(action);
  };

  useEffect(() => {
    keyboard.setBindings(settings.keyBindings);
  }, [keyboard, settings.keyBindings]);

  useEffect(() => {
    const themeColors = readBoardThemeColors();
    renderer.setOptions({
      showGhost: settings.showGhost,
      particles: settings.particles,
      effectsIntensity: settings.effectsIntensity,
      reducedMotion,
      themeColors,
    });
  }, [
    renderer,
    reducedMotion,
    settings.theme,
    settings.showGhost,
    settings.particles,
    settings.effectsIntensity,
  ]);

  useEffect(() => {
    if (settingsOpen) {
      keyboard.reset();
      touch.releaseAll();
      if (engine.getHudSnapshot().phase.kind === 'playing') {
        engine.pause();
      }
    }
  }, [engine, keyboard, settingsOpen, touch]);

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
      }

      renderer.onEngineEvent(event, cellSizeRef.current);
      audioRef.current?.handleEvent(event);

      if (event.kind === 'start') {
        renderer.resetEffects();
        keyboard.reset();
        touch.releaseAll();
      } else if (event.kind === 'lineClear') {
        const pattern = event.clearKind === 'tetris' ? [18, 28, 28] : 16;
        touch.vibrate(pattern);
        remoteHost.sendHaptic(pattern);
      } else if (event.kind === 'gameOver') {
        touch.vibrate([30, 40, 30]);
        remoteHost.sendHaptic([30, 40, 30]);
        const snap = engine.getHudSnapshot();
        persistRef.current('tetris', snap.stats.score, snap.stats.level, snap.stats.lines);
      }
    });

    keyboard.attach();

    const handleVisibilityChange = () => {
      if (document.hidden) {
        keyboard.reset();
        touch.releaseAll();
        const snap = engine.getHudSnapshot();
        persistRef.current('tetris', snap.stats.score, snap.stats.level, snap.stats.lines);
        if (snap.phase.kind === 'playing') {
          engine.pause();
        }
      }
    };

    const handleBlur = () => {
      keyboard.reset();
      touch.releaseAll();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);

    return () => {
      const snap = engine.getHudSnapshot();
      persistRef.current('tetris', snap.stats.score, snap.stats.level, snap.stats.lines);
      aiController.dispose();
      unsubscribeAi();
      unsubscribeEngine();
      keyboard.detach();
      touch.releaseAll();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      onPlayingChange(false);
    };
  }, [aiController, audioRef, engine, keyboard, onPlayingChange, remoteHost, renderer, touch]);

  useEffect(() => {
    remoteHost.publishState({
      view: 'tetris',
      phase: mapGamePhaseToRemote(hud.phase.kind),
      score: hud.stats.score,
      level: hud.stats.level,
      secondaryLabel: 'Lin',
      secondaryValue: hud.stats.lines,
      aiEnabled: aiSnapshot.config.enabled,
    });
  }, [
    aiSnapshot.config.enabled,
    hud.phase.kind,
    hud.stats.level,
    hud.stats.lines,
    hud.stats.score,
    remoteHost,
  ]);

  useEffect(() => {
    const unsubscribeCommand = remoteHost.onCommand((command) => {
      if (command.kind === 'tetris-press') {
        if (command.action === 'pause') {
          if (!settingsOpenRef.current) {
            engine.togglePause();
          }
          return;
        }
        if (phaseKindRef.current === 'playing' && !aiEnabledRef.current) {
          touch.press(command.action);
        }
        return;
      }
      if (command.kind === 'tetris-release') {
        touch.release(command.action);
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
          touch.releaseAll();
          onUnlockAudio();
          engine.setBestScore(highScoreRef.current.bestScore);
          engine.start();
        } else if (command.action === 'pause') {
          const current = phaseKindRef.current;
          if ((current === 'playing' || current === 'paused') && !settingsOpenRef.current) {
            touch.releaseAll();
            onUnlockAudio();
            engine.togglePause();
          }
        }
      }
    });

    const unsubscribeDisconnect = remoteHost.onAllControllersDisconnected(() => {
      touch.releaseAll();
    });

    return () => {
      unsubscribeCommand();
      unsubscribeDisconnect();
    };
  }, [engine, onUnlockAudio, remoteHost, touch]);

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

  const handleTouchPress = useCallback(
    (action: GameAction) => {
      touch.press(action);
    },
    [touch],
  );

  const handleTouchRelease = useCallback(
    (action: GameAction) => {
      touch.release(action);
    },
    [touch],
  );

  const ensurePlayingForAi = useCallback(() => {
    keyboard.reset();
    touch.releaseAll();
    const currentPhase = engine.getHudSnapshot().phase.kind;
    if (currentPhase === 'menu' || currentPhase === 'gameover') {
      engine.setBestScore(highScoreRef.current.bestScore);
      engine.start();
    } else if (currentPhase === 'paused') {
      engine.resume();
    }
  }, [engine, keyboard, touch]);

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
    <GameLayout
      activeGame="tetris"
      onSelectGame={onSelectGame}
      onGoHome={onGoHome}
      hud={hud}
      bindings={settings.keyBindings}
      isMuted={isMuted}
      isFullscreen={isFullscreen}
      fullscreenSupported={fullscreenSupported}
      aiPanelOpen={aiPanelOpen}
      aiEnabled={aiSnapshot.config.enabled}
      aiStatus={aiSnapshot.status}
      remoteConnectedCount={remoteConnectedCount}
      onToggleAiPanel={onToggleAiPanel}
      onCloseAiPanel={onCloseAiPanel}
      onOpenRemoteDialog={onOpenRemoteDialog}
      onToggleMute={onToggleMute}
      onOpenSettings={onOpenSettings}
      onToggleFullscreen={onToggleFullscreen}
      onTogglePause={handleTogglePause}
      onTouchPress={handleTouchPress}
      onTouchRelease={handleTouchRelease}
      onUserInteract={onUnlockAudio}
      board={
        <GameBoard
          engine={engine}
          renderer={renderer}
          keyboard={keyboard}
          touch={touch}
          aiController={aiController}
          cellSizeRef={cellSizeRef}
          phase={hud.phase}
          stats={hud.stats}
          onStart={handleStart}
          onResume={handleResume}
          onRequestRestart={handleRequestRestart}
          onConfirmRestart={handleConfirmRestart}
          onCancelRestart={handleCancelRestart}
          onOpenSettings={onOpenSettings}
        />
      }
      aiPanel={
        <AiLogPanel
          gameId="tetris"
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
