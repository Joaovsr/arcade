import { useCallback, useEffect, useRef, useState } from 'react';
import { AiController } from './ai/AiController';
import type { AiConfig, AiSnapshot } from './ai/types';
import { AudioEngine } from './audio/AudioEngine';
import { AiLogPanel } from './components/AiLogPanel';
import { GameBoard } from './components/GameBoard';
import { GameHeader } from './components/GameHeader';
import { GameLayout } from './components/GameLayout';
import { SettingsDialog } from './components/SettingsDialog';
import { TetrisEngine } from './engine/TetrisEngine';
import type { GameAction, GamePhase, HudSnapshot } from './engine/types';
import { getGameMeta } from './games/registry';
import { SnakeAiController } from './games/snake/SnakeAiController';
import { SnakeEngine } from './games/snake/SnakeEngine';
import { SnakeGameView } from './games/snake/SnakeGameView';
import { SnakeRenderer } from './games/snake/SnakeRenderer';
import type { SnakeDirection, SnakeHudSnapshot } from './games/snake/types';
import { KeyboardController } from './input/KeyboardController';
import { TouchController } from './input/TouchController';
import {
  loadActiveGameId,
  loadGameHighScore,
  saveActiveGameId,
  saveGameHighScore,
} from './platform/storage';
import type { GameId } from './platform/types';
import { BoardRenderer, type BoardThemeColors } from './renderer/BoardRenderer';
import { loadSettings, saveSettings } from './storage/persistence';
import type { HighScoreRecord, Settings, ThemeId } from './storage/types';

const THEME_META_COLOR: Readonly<Record<ThemeId, string>> = {
  obsidian: '#090B11',
  carbon: '#07090D',
  'slate-light': '#F5F7FB',
};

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

function isTextInputFocused(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return false;
  }
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable;
}

function readBoardThemeColors(): BoardThemeColors {
  const styles = getComputedStyle(document.documentElement);
  return {
    boardBg: styles.getPropertyValue('--bg-board').trim() || '#0E111A',
    gridLine: styles.getPropertyValue('--grid-line').trim() || 'rgba(139, 145, 163, 0.08)',
    accentPrimary: styles.getPropertyValue('--accent-primary').trim() || '#A78BFA',
    accentSecondary: styles.getPropertyValue('--accent-secondary').trim() || '#22D3EE',
  };
}

export function App() {
  const [activeGame, setActiveGame] = useState<GameId>(() => loadActiveGameId());
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [highScore, setHighScore] = useState<HighScoreRecord>(() => loadGameHighScore('tetris'));
  const [snakeHighScore, setSnakeHighScore] = useState<HighScoreRecord>(() =>
    loadGameHighScore('snake'),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && document.fullscreenElement !== null,
  );
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  const activeGameRef = useRef<GameId>(activeGame);
  const settingsRef = useRef(settings);
  const highScoreRef = useRef(highScore);
  const snakeHighScoreRef = useRef(snakeHighScore);
  const settingsOpenRef = useRef(settingsOpen);
  const cellSizeRef = useRef(28);
  const snakeCellSizeRef = useRef(24);
  const audioRef = useRef<AudioEngine | null>(null);
  const prevVolumesRef = useRef<{ music: number; sfx: number }>({
    music: settings.musicVolume > 0 ? settings.musicVolume : 0.35,
    sfx: settings.sfxVolume > 0 ? settings.sfxVolume : 0.65,
  });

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

  const [snakeEngine] = useState(
    () => new SnakeEngine({ initialBestScore: snakeHighScore.bestScore }),
  );
  const [snakeRenderer] = useState(() => new SnakeRenderer());
  const [snakeAiController] = useState(
    () =>
      new SnakeAiController({
        engine: snakeEngine,
        onTargetChange: (target) => {
          snakeRenderer.setAiTarget(target);
        },
      }),
  );

  const [hud, setHud] = useState<HudSnapshot>(() => engine.getHudSnapshot());
  const [aiSnapshot, setAiSnapshot] = useState<AiSnapshot>(() => aiController.getSnapshot());
  const [snakeHud, setSnakeHud] = useState<SnakeHudSnapshot>(() => snakeEngine.getHudSnapshot());
  const [snakeAiSnapshot, setSnakeAiSnapshot] = useState<AiSnapshot>(() =>
    snakeAiController.getSnapshot(),
  );

  const phaseKindRef = useRef<GamePhase['kind']>(hud.phase.kind);
  const aiEnabledRef = useRef<boolean>(aiSnapshot.config.enabled);
  const snakePhaseKindRef = useRef<GamePhase['kind']>(snakeHud.phase.kind);
  const snakeAiEnabledRef = useRef<boolean>(snakeAiSnapshot.config.enabled);

  const handleActionRef = useRef<(action: GameAction) => void>(() => undefined);

  const [keyboard] = useState(
    () =>
      new KeyboardController({
        bindings: settings.keyBindings,
        onAction: (action) => handleActionRef.current(action),
        isEnabled: () =>
          activeGameRef.current === 'tetris' &&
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

  const unlockAudio = useCallback(() => {
    audioRef.current?.unlock();
  }, []);

  const persistTetrisIfHigher = useCallback((score: number, level: number, lines: number) => {
    const current = highScoreRef.current;
    if (score > current.bestScore) {
      const nextRecord: HighScoreRecord = {
        bestScore: score,
        bestLevel: Math.max(current.bestLevel, level),
        bestLines: Math.max(current.bestLines, lines),
        updatedAt: new Date().toISOString(),
      };
      highScoreRef.current = nextRecord;
      setHighScore(nextRecord);
      saveGameHighScore('tetris', nextRecord);
    }
  }, []);

  const persistSnakeIfHigher = useCallback((score: number, level: number, apples: number) => {
    const current = snakeHighScoreRef.current;
    if (score > current.bestScore) {
      const nextRecord: HighScoreRecord = {
        bestScore: score,
        bestLevel: Math.max(current.bestLevel, level),
        bestLines: Math.max(current.bestLines, apples),
        updatedAt: new Date().toISOString(),
      };
      snakeHighScoreRef.current = nextRecord;
      setSnakeHighScore(nextRecord);
      saveGameHighScore('snake', nextRecord);
    }
  }, []);

  handleActionRef.current = (action: GameAction) => {
    audioRef.current?.unlock();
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
    activeGameRef.current = activeGame;
    saveActiveGameId(activeGame);
    document.title = `${getGameMeta(activeGame).wordmark}.`;
  }, [activeGame]);

  useEffect(() => {
    settingsRef.current = settings;
    if (settings.musicVolume > 0 || settings.sfxVolume > 0) {
      prevVolumesRef.current = {
        music: settings.musicVolume > 0 ? settings.musicVolume : prevVolumesRef.current.music,
        sfx: settings.sfxVolume > 0 ? settings.sfxVolume : prevVolumesRef.current.sfx,
      };
    }
    saveSettings(settings);
    keyboard.setBindings(settings.keyBindings);
    audioRef.current?.setVolumes(settings.musicVolume, settings.sfxVolume);
  }, [settings, keyboard]);

  useEffect(() => {
    highScoreRef.current = highScore;
  }, [highScore]);

  useEffect(() => {
    snakeHighScoreRef.current = snakeHighScore;
  }, [snakeHighScore]);

  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  const activePhaseKind = activeGame === 'tetris' ? hud.phase.kind : snakeHud.phase.kind;

  useEffect(() => {
    phaseKindRef.current = hud.phase.kind;
    snakePhaseKindRef.current = snakeHud.phase.kind;
    audioRef.current?.setMusicPlaying(
      activePhaseKind === 'playing' && !settingsOpen && !document.hidden,
    );
  }, [activePhaseKind, hud.phase.kind, snakeHud.phase.kind, settingsOpen]);

  useEffect(() => {
    const audio = new AudioEngine();
    audio.setVolumes(settingsRef.current.musicVolume, settingsRef.current.sfxVolume);
    const currentPhaseKind =
      activeGameRef.current === 'tetris' ? phaseKindRef.current : snakePhaseKindRef.current;
    audio.setMusicPlaying(
      currentPhaseKind === 'playing' && !settingsOpenRef.current && !document.hidden,
    );
    audioRef.current = audio;

    return () => {
      audio.dispose();
      if (audioRef.current === audio) {
        audioRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const unsubscribe = aiController.subscribe((snapshot) => {
      aiEnabledRef.current = snapshot.config.enabled;
      setAiSnapshot(snapshot);
    });
    void aiController.refreshServerStatus();
    return unsubscribe;
  }, [aiController]);

  useEffect(() => {
    const unsubscribe = snakeAiController.subscribe((snapshot) => {
      snakeAiEnabledRef.current = snapshot.config.enabled;
      setSnakeAiSnapshot(snapshot);
    });
    void snakeAiController.refreshServerStatus();
    return unsubscribe;
  }, [snakeAiController]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', THEME_META_COLOR[settings.theme]);
    }

    const themeColors = readBoardThemeColors();
    renderer.setOptions({
      showGhost: settings.showGhost,
      particles: settings.particles,
      effectsIntensity: settings.effectsIntensity,
      reducedMotion,
      themeColors,
    });
    snakeRenderer.setOptions({
      particles: settings.particles,
      effectsIntensity: settings.effectsIntensity,
      reducedMotion,
      themeColors,
    });
  }, [
    settings.theme,
    settings.showGhost,
    settings.particles,
    settings.effectsIntensity,
    reducedMotion,
    renderer,
    snakeRenderer,
  ]);

  useEffect(() => {
    const unsubscribeTetris = engine.subscribe((event) => {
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
        touch.vibrate(event.clearKind === 'tetris' ? [18, 28, 28] : 16);
      } else if (event.kind === 'gameOver') {
        touch.vibrate([30, 40, 30]);
        const snap = engine.getHudSnapshot();
        persistTetrisIfHigher(snap.stats.score, snap.stats.level, snap.stats.lines);
      }
    });

    const unsubscribeSnake = snakeEngine.subscribe((event) => {
      if (event.kind === 'hud') {
        snakePhaseKindRef.current = event.snapshot.phase.kind;
        setSnakeHud(event.snapshot);
      } else if (event.kind === 'cue') {
        audioRef.current?.playCue(event.cue);
      } else if (event.kind === 'start') {
        snakeRenderer.resetEffects();
        snakeRenderer.onSnakeEvent(event, snakeCellSizeRef.current);
      } else if (event.kind === 'eat') {
        snakeRenderer.onSnakeEvent(event, snakeCellSizeRef.current);
        touch.vibrate(event.levelUp ? [16, 24, 16] : 12);
      } else if (event.kind === 'gameOver') {
        snakeRenderer.onSnakeEvent(event, snakeCellSizeRef.current);
        touch.vibrate([30, 40, 30]);
        const snap = snakeEngine.getHudSnapshot();
        persistSnakeIfHigher(snap.stats.score, snap.stats.level, snap.stats.apples);
      }
    });

    keyboard.attach();

    const handleVisibilityChange = () => {
      if (document.hidden) {
        keyboard.reset();
        touch.releaseAll();
        audioRef.current?.setMusicPlaying(false);

        const tetrisSnap = engine.getHudSnapshot();
        persistTetrisIfHigher(
          tetrisSnap.stats.score,
          tetrisSnap.stats.level,
          tetrisSnap.stats.lines,
        );
        if (tetrisSnap.phase.kind === 'playing') {
          engine.pause();
        }

        const snakeSnap = snakeEngine.getHudSnapshot();
        persistSnakeIfHigher(
          snakeSnap.stats.score,
          snakeSnap.stats.level,
          snakeSnap.stats.apples,
        );
        if (snakeSnap.phase.kind === 'playing') {
          snakeEngine.pause();
        }
      }
    };

    const handleBlur = () => {
      keyboard.reset();
      touch.releaseAll();
    };

    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement !== null);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      unsubscribeTetris();
      unsubscribeSnake();
      keyboard.detach();
      touch.releaseAll();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [
    engine,
    renderer,
    snakeEngine,
    snakeRenderer,
    keyboard,
    touch,
    persistTetrisIfHigher,
    persistSnakeIfHigher,
  ]);

  useEffect(() => {
    if (activeGame !== 'snake' || settingsOpen) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (isTextInputFocused()) {
        return;
      }

      if (event.code === 'Escape') {
        const phase = snakePhaseKindRef.current;
        if (phase === 'playing' || phase === 'paused') {
          event.preventDefault();
          audioRef.current?.unlock();
          snakeEngine.togglePause();
        }
        return;
      }

      const direction = SNAKE_KEY_DIRECTION[event.code];
      if (direction === undefined) {
        return;
      }
      if (snakeAiEnabledRef.current) {
        return;
      }
      if (snakePhaseKindRef.current === 'playing') {
        event.preventDefault();
        audioRef.current?.unlock();
        snakeEngine.setDirection(direction);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeGame, settingsOpen, snakeEngine]);

  const handleSelectGame = useCallback(
    (nextId: GameId) => {
      if (nextId === activeGameRef.current) {
        return;
      }
      unlockAudio();
      keyboard.reset();
      touch.releaseAll();

      if (activeGameRef.current === 'tetris') {
        if (aiController.getSnapshot().config.enabled) {
          aiController.setConfig({ enabled: false });
        }
        if (engine.getHudSnapshot().phase.kind === 'playing') {
          engine.pause();
        }
      } else {
        if (snakeAiController.getSnapshot().config.enabled) {
          snakeAiController.setConfig({ enabled: false });
        }
        if (snakeEngine.getHudSnapshot().phase.kind === 'playing') {
          snakeEngine.pause();
        }
      }

      setActiveGame(nextId);
      const nextPhase =
        nextId === 'tetris'
          ? engine.getHudSnapshot().phase.kind
          : snakeEngine.getHudSnapshot().phase.kind;
      audioRef.current?.setMusicPlaying(
        nextPhase === 'playing' && !settingsOpenRef.current && !document.hidden,
      );
    },
    [aiController, engine, keyboard, snakeAiController, snakeEngine, touch, unlockAudio],
  );

  const handleStart = useCallback(() => {
    unlockAudio();
    engine.setBestScore(highScoreRef.current.bestScore);
    engine.start();
  }, [engine, unlockAudio]);

  const handleResume = useCallback(() => {
    unlockAudio();
    engine.resume();
  }, [engine, unlockAudio]);

  const handleTogglePause = useCallback(() => {
    unlockAudio();
    engine.togglePause();
  }, [engine, unlockAudio]);

  const handleRequestRestart = useCallback(() => {
    unlockAudio();
    engine.requestRestart();
  }, [engine, unlockAudio]);

  const handleConfirmRestart = useCallback(() => {
    unlockAudio();
    engine.setBestScore(highScoreRef.current.bestScore);
    engine.confirmRestart();
  }, [engine, unlockAudio]);

  const handleCancelRestart = useCallback(() => {
    engine.cancelRestart();
  }, [engine]);

  const handleSnakeStart = useCallback(() => {
    unlockAudio();
    snakeEngine.setBestScore(snakeHighScoreRef.current.bestScore);
    snakeEngine.start();
  }, [snakeEngine, unlockAudio]);

  const handleSnakeResume = useCallback(() => {
    unlockAudio();
    snakeEngine.resume();
  }, [snakeEngine, unlockAudio]);

  const handleSnakeTogglePause = useCallback(() => {
    unlockAudio();
    snakeEngine.togglePause();
  }, [snakeEngine, unlockAudio]);

  const handleSnakeRequestRestart = useCallback(() => {
    unlockAudio();
    snakeEngine.requestRestart();
  }, [snakeEngine, unlockAudio]);

  const handleSnakeConfirmRestart = useCallback(() => {
    unlockAudio();
    snakeEngine.setBestScore(snakeHighScoreRef.current.bestScore);
    snakeEngine.confirmRestart();
  }, [snakeEngine, unlockAudio]);

  const handleSnakeCancelRestart = useCallback(() => {
    snakeEngine.cancelRestart();
  }, [snakeEngine]);

  const handleSnakeDirection = useCallback(
    (direction: SnakeDirection) => {
      unlockAudio();
      if (snakeAiEnabledRef.current) {
        return;
      }
      snakeEngine.setDirection(direction);
    },
    [snakeEngine, unlockAudio],
  );

  const handleOpenSettings = useCallback(() => {
    unlockAudio();
    keyboard.reset();
    touch.releaseAll();
    if (engine.getHudSnapshot().phase.kind === 'playing') {
      engine.pause();
    }
    if (snakeEngine.getHudSnapshot().phase.kind === 'playing') {
      snakeEngine.pause();
    }
    setSettingsOpen(true);
  }, [engine, snakeEngine, keyboard, touch, unlockAudio]);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);

  const isMuted = settings.musicVolume === 0 && settings.sfxVolume === 0;

  const handleToggleMute = useCallback(() => {
    unlockAudio();
    setSettings((current) => {
      const currentlyMuted = current.musicVolume === 0 && current.sfxVolume === 0;
      if (currentlyMuted) {
        return {
          ...current,
          musicVolume: prevVolumesRef.current.music,
          sfxVolume: prevVolumesRef.current.sfx,
        };
      }
      return {
        ...current,
        musicVolume: 0,
        sfxVolume: 0,
      };
    });
  }, [unlockAudio]);

  const fullscreenSupported =
    typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);

  const handleToggleFullscreen = useCallback(() => {
    if (!fullscreenSupported) {
      return;
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
  }, [fullscreenSupported]);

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

  const ensureSnakePlayingForAi = useCallback(() => {
    const currentPhase = snakeEngine.getHudSnapshot().phase.kind;
    if (currentPhase === 'menu' || currentPhase === 'gameover') {
      snakeEngine.setBestScore(snakeHighScoreRef.current.bestScore);
      snakeEngine.start();
    } else if (currentPhase === 'paused') {
      snakeEngine.resume();
    }
  }, [snakeEngine]);

  const handleToggleAiPanel = useCallback(() => {
    setAiPanelOpen((open) => !open);
  }, []);

  const handleCloseAiPanel = useCallback(() => {
    setAiPanelOpen(false);
  }, []);

  const handleToggleAiEnabled = useCallback(() => {
    unlockAudio();
    const willEnable = !aiController.getSnapshot().config.enabled;
    if (willEnable) {
      ensurePlayingForAi();
    }
    aiController.toggleEnabled();
  }, [aiController, ensurePlayingForAi, unlockAudio]);

  const handleTriggerSingleMove = useCallback(() => {
    unlockAudio();
    ensurePlayingForAi();
    aiController.triggerSingleMove();
  }, [aiController, ensurePlayingForAi, unlockAudio]);

  const handleClearAiLogs = useCallback(() => {
    aiController.clearLogs();
  }, [aiController]);

  const handleChangeAiConfig = useCallback(
    (patch: Partial<AiConfig>) => {
      if (patch.enabled === true) {
        unlockAudio();
        ensurePlayingForAi();
      }
      aiController.setConfig(patch);
    },
    [aiController, ensurePlayingForAi, unlockAudio],
  );

  const handleRefreshLmStudio = useCallback(
    (baseUrl?: string) => {
      void aiController.refreshLmStudioModels(baseUrl);
    },
    [aiController],
  );

  const handleSnakeToggleAiEnabled = useCallback(() => {
    unlockAudio();
    const willEnable = !snakeAiController.getSnapshot().config.enabled;
    if (willEnable) {
      ensureSnakePlayingForAi();
    }
    snakeAiController.toggleEnabled();
  }, [snakeAiController, ensureSnakePlayingForAi, unlockAudio]);

  const handleSnakeTriggerSingleMove = useCallback(() => {
    unlockAudio();
    ensureSnakePlayingForAi();
    snakeAiController.triggerSingleMove();
  }, [snakeAiController, ensureSnakePlayingForAi, unlockAudio]);

  const handleSnakeClearAiLogs = useCallback(() => {
    snakeAiController.clearLogs();
  }, [snakeAiController]);

  const handleSnakeChangeAiConfig = useCallback(
    (patch: Partial<AiConfig>) => {
      if (patch.enabled === true) {
        unlockAudio();
        ensureSnakePlayingForAi();
      }
      snakeAiController.setConfig(patch);
    },
    [snakeAiController, ensureSnakePlayingForAi, unlockAudio],
  );

  const handleSnakeRefreshLmStudio = useCallback(
    (baseUrl?: string) => {
      void snakeAiController.refreshLmStudioModels(baseUrl);
    },
    [snakeAiController],
  );

  return (
    <>
      {activeGame === 'tetris' ? (
        <GameLayout
          activeGame={activeGame}
          onSelectGame={handleSelectGame}
          hud={hud}
          bindings={settings.keyBindings}
          isMuted={isMuted}
          isFullscreen={isFullscreen}
          fullscreenSupported={fullscreenSupported}
          aiPanelOpen={aiPanelOpen}
          aiEnabled={aiSnapshot.config.enabled}
          aiStatus={aiSnapshot.status}
          onToggleAiPanel={handleToggleAiPanel}
          onCloseAiPanel={handleCloseAiPanel}
          onToggleMute={handleToggleMute}
          onOpenSettings={handleOpenSettings}
          onToggleFullscreen={handleToggleFullscreen}
          onTogglePause={handleTogglePause}
          onTouchPress={handleTouchPress}
          onTouchRelease={handleTouchRelease}
          onUserInteract={unlockAudio}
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
              onOpenSettings={handleOpenSettings}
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
              onClose={handleCloseAiPanel}
            />
          }
        />
      ) : (
        <SnakeGameView
          engine={snakeEngine}
          renderer={snakeRenderer}
          aiController={snakeAiController}
          hud={snakeHud}
          aiPanelOpen={aiPanelOpen}
          cellSizeRef={snakeCellSizeRef}
          onStart={handleSnakeStart}
          onResume={handleSnakeResume}
          onRequestRestart={handleSnakeRequestRestart}
          onConfirmRestart={handleSnakeConfirmRestart}
          onCancelRestart={handleSnakeCancelRestart}
          onOpenSettings={handleOpenSettings}
          onDirection={handleSnakeDirection}
          onCloseAiPanel={handleCloseAiPanel}
          onUserInteract={unlockAudio}
          header={
            <GameHeader
              activeGame={activeGame}
              onSelectGame={handleSelectGame}
              phase={snakeHud.phase}
              stats={{
                score: snakeHud.stats.score,
                level: snakeHud.stats.level,
                secondaryLabel: 'Maçãs',
                secondaryValue: snakeHud.stats.apples,
              }}
              isMuted={isMuted}
              isFullscreen={isFullscreen}
              fullscreenSupported={fullscreenSupported}
              aiPanelOpen={aiPanelOpen}
              aiEnabled={snakeAiSnapshot.config.enabled}
              aiStatus={snakeAiSnapshot.status}
              onToggleAiPanel={handleToggleAiPanel}
              onToggleMute={handleToggleMute}
              onOpenSettings={handleOpenSettings}
              onToggleFullscreen={handleToggleFullscreen}
              onTogglePause={handleSnakeTogglePause}
            />
          }
          aiPanel={
            <AiLogPanel
              gameId="snake"
              snapshot={snakeAiSnapshot}
              onToggleEnabled={handleSnakeToggleAiEnabled}
              onTriggerSingleMove={handleSnakeTriggerSingleMove}
              onClearLogs={handleSnakeClearAiLogs}
              onChangeConfig={handleSnakeChangeAiConfig}
              onRefreshLmStudio={handleSnakeRefreshLmStudio}
              onClose={handleCloseAiPanel}
            />
          }
        />
      )}

      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        isFullscreen={isFullscreen}
        fullscreenSupported={fullscreenSupported}
        onClose={handleCloseSettings}
        onChange={setSettings}
        onToggleFullscreen={handleToggleFullscreen}
      />
    </>
  );
}
