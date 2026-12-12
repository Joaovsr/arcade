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
import { BreakoutAiController } from './BreakoutAiController';
import { BreakoutEngine } from './BreakoutEngine';
import { BreakoutGameView } from './BreakoutGameView';
import { BreakoutRenderer } from './BreakoutRenderer';
import type { BreakoutHudSnapshot } from './types';

export default function BreakoutScreen({
  settings,
  reducedMotion,
  settingsOpen,
  highScore,
  audioRef,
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
  onToggleMute,
  onOpenSettings,
  onToggleFullscreen,
  onUnlockAudio,
}: GameScreenProps) {
  const settingsRef = useRef(settings);
  const highScoreRef = useRef(highScore);
  const cellSizeRef = useRef(28);
  const persistRef = useRef(onPersistHighScore);

  settingsRef.current = settings;
  highScoreRef.current = highScore;
  persistRef.current = onPersistHighScore;

  const [engine] = useState(() => new BreakoutEngine({ initialBestScore: highScore.bestScore }));
  const [renderer] = useState(() => new BreakoutRenderer());
  const [aiController] = useState(
    () =>
      new BreakoutAiController({
        engine,
        onTargetChange: (target) => {
          renderer.setAiTarget(target);
        },
      }),
  );

  const [hud, setHud] = useState<BreakoutHudSnapshot>(() => engine.getHudSnapshot());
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
    if (settingsOpen) {
      engine.setMoveAxis(0);
      if (engine.getHudSnapshot().phase.kind === 'playing') {
        engine.pause();
      }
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
        renderer.onBreakoutEvent(event);
      } else if (event.kind === 'brickHit') {
        renderer.onBreakoutEvent(event);
        if (event.destroyed) {
          triggerHaptic(settingsRef.current.vibration, event.combo >= 6 ? [16, 20, 16] : 10);
        }
      } else if (event.kind === 'paddleHit') {
        renderer.onBreakoutEvent(event);
      } else if (event.kind === 'lifeLost') {
        renderer.onBreakoutEvent(event);
        triggerHaptic(settingsRef.current.vibration, [24, 30, 24]);
      } else if (event.kind === 'gameOver') {
        triggerHaptic(settingsRef.current.vibration, [30, 40, 30]);
        const snap = engine.getHudSnapshot();
        persistRef.current(
          'breakout',
          snap.stats.score,
          snap.stats.level,
          snap.stats.bricksBroken,
        );
      }
    });

    const handleVisibilityChange = () => {
      if (document.hidden) {
        engine.setMoveAxis(0);
        const snap = engine.getHudSnapshot();
        persistRef.current(
          'breakout',
          snap.stats.score,
          snap.stats.level,
          snap.stats.bricksBroken,
        );
        if (snap.phase.kind === 'playing') {
          engine.pause();
        }
      }
    };

    const handleBlur = () => {
      engine.setMoveAxis(0);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);

    return () => {
      const snap = engine.getHudSnapshot();
      persistRef.current('breakout', snap.stats.score, snap.stats.level, snap.stats.bricksBroken);
      engine.setMoveAxis(0);
      aiController.dispose();
      unsubscribeAi();
      unsubscribeEngine();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      onPlayingChange(false);
    };
  }, [aiController, audioRef, engine, onPlayingChange, renderer]);

  useEffect(() => {
    if (settingsOpen) {
      engine.setMoveAxis(0);
      return;
    }

    const held = { left: false, right: false };

    const syncAxis = () => {
      if (aiEnabledRef.current) {
        engine.setMoveAxis(0);
        return;
      }
      if (held.left && !held.right) {
        engine.setMoveAxis(-1);
      } else if (held.right && !held.left) {
        engine.setMoveAxis(1);
      } else {
        engine.setMoveAxis(0);
      }
    };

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
      if (phaseKindRef.current !== 'playing' || aiEnabledRef.current) {
        return;
      }
      if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
        event.preventDefault();
        onUnlockAudio();
        held.left = true;
        syncAxis();
      } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
        event.preventDefault();
        onUnlockAudio();
        held.right = true;
        syncAxis();
      } else if (event.code === 'Space' || event.code === 'ArrowUp' || event.code === 'KeyW') {
        event.preventDefault();
        onUnlockAudio();
        engine.launchBall();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
        held.left = false;
        syncAxis();
      } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
        held.right = false;
        syncAxis();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      engine.setMoveAxis(0);
    };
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

  const handleMoveAxis = useCallback(
    (axis: -1 | 0 | 1) => {
      if (aiEnabledRef.current) {
        return;
      }
      engine.setMoveAxis(axis);
    },
    [engine],
  );

  const handlePointerPaddleX = useCallback(
    (worldX: number) => {
      if (aiEnabledRef.current) {
        return;
      }
      engine.setPaddlePositionImmediate(worldX);
    },
    [engine],
  );

  const handleLaunchBall = useCallback(() => {
    onUnlockAudio();
    if (aiEnabledRef.current) {
      return;
    }
    engine.launchBall();
  }, [engine, onUnlockAudio]);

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
    <BreakoutGameView
      engine={engine}
      renderer={renderer}
      aiController={aiController}
      hud={hud}
      aiEnabled={aiSnapshot.config.enabled}
      aiPanelOpen={aiPanelOpen}
      cellSizeRef={cellSizeRef}
      onStart={handleStart}
      onResume={handleResume}
      onRequestRestart={handleRequestRestart}
      onConfirmRestart={handleConfirmRestart}
      onCancelRestart={handleCancelRestart}
      onOpenSettings={onOpenSettings}
      onMoveAxis={handleMoveAxis}
      onPointerPaddleX={handlePointerPaddleX}
      onLaunchBall={handleLaunchBall}
      onCloseAiPanel={onCloseAiPanel}
      onUserInteract={onUnlockAudio}
      header={
        <GameHeader
          activeGame="breakout"
          onSelectGame={onSelectGame}
          onGoHome={onGoHome}
          phase={hud.phase}
          stats={{
            score: hud.stats.score,
            level: hud.stats.level,
            secondaryLabel: 'Vidas',
            secondaryValue: hud.stats.lives,
          }}
          isMuted={isMuted}
          isFullscreen={isFullscreen}
          fullscreenSupported={fullscreenSupported}
          aiPanelOpen={aiPanelOpen}
          aiEnabled={aiSnapshot.config.enabled}
          aiStatus={aiSnapshot.status}
          onToggleAiPanel={onToggleAiPanel}
          onToggleMute={onToggleMute}
          onOpenSettings={onOpenSettings}
          onToggleFullscreen={onToggleFullscreen}
          onTogglePause={handleTogglePause}
        />
      }
      aiPanel={
        <AiLogPanel
          gameId="breakout"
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
