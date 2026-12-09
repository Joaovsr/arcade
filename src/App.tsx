import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from './audio/AudioEngine';
import { GameBoard } from './components/GameBoard';
import { GameLayout } from './components/GameLayout';
import { SettingsDialog } from './components/SettingsDialog';
import { TetrisEngine } from './engine/TetrisEngine';
import type { GameAction, GamePhase, HudSnapshot } from './engine/types';
import { KeyboardController } from './input/KeyboardController';
import { TouchController } from './input/TouchController';
import { BoardRenderer, type BoardThemeColors } from './renderer/BoardRenderer';
import {
  loadHighScore,
  loadSettings,
  saveHighScore,
  saveSettings,
} from './storage/persistence';
import type { HighScoreRecord, Settings, ThemeId } from './storage/types';

const THEME_META_COLOR: Readonly<Record<ThemeId, string>> = {
  obsidian: '#090B11',
  carbon: '#07090D',
  'slate-light': '#F5F7FB',
};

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
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [highScore, setHighScore] = useState<HighScoreRecord>(() => loadHighScore());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && document.fullscreenElement !== null,
  );
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  const settingsRef = useRef(settings);
  const highScoreRef = useRef(highScore);
  const settingsOpenRef = useRef(settingsOpen);
  const cellSizeRef = useRef(28);
  const audioRef = useRef<AudioEngine | null>(null);
  const prevVolumesRef = useRef<{ music: number; sfx: number }>({
    music: settings.musicVolume > 0 ? settings.musicVolume : 0.35,
    sfx: settings.sfxVolume > 0 ? settings.sfxVolume : 0.65,
  });

  const [engine] = useState(
    () => new TetrisEngine({ initialBestScore: highScore.bestScore }),
  );
  const [renderer] = useState(() => new BoardRenderer());
  const [hud, setHud] = useState<HudSnapshot>(() => engine.getHudSnapshot());
  const phaseKindRef = useRef<GamePhase['kind']>(hud.phase.kind);

  const handleActionRef = useRef<(action: GameAction) => void>(() => undefined);

  const [keyboard] = useState(
    () =>
      new KeyboardController({
        bindings: settings.keyBindings,
        onAction: (action) => handleActionRef.current(action),
        isEnabled: () =>
          !settingsOpenRef.current &&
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

  handleActionRef.current = (action: GameAction) => {
    audioRef.current?.unlock();
    if (action === 'pause') {
      if (!settingsOpenRef.current) {
        engine.togglePause();
      }
      return;
    }
    engine.dispatch(action);
  };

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
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  useEffect(() => {
    phaseKindRef.current = hud.phase.kind;
    audioRef.current?.setMusicPlaying(
      hud.phase.kind === 'playing' && !settingsOpen && !document.hidden,
    );
  }, [hud.phase.kind, settingsOpen]);

  useEffect(() => {
    const audio = new AudioEngine();
    audio.setVolumes(settingsRef.current.musicVolume, settingsRef.current.sfxVolume);
    audio.setMusicPlaying(
      phaseKindRef.current === 'playing' && !settingsOpenRef.current && !document.hidden,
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
  }, [
    settings.theme,
    settings.showGhost,
    settings.particles,
    settings.effectsIntensity,
    reducedMotion,
    renderer,
  ]);

  useEffect(() => {
    const persistIfHigher = (score: number, level: number, lines: number) => {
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
        saveHighScore(nextRecord);
      }
    };

    const unsubscribe = engine.subscribe((event) => {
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
        persistIfHigher(snap.stats.score, snap.stats.level, snap.stats.lines);
      }
    });

    keyboard.attach();

    const handleVisibilityChange = () => {
      if (document.hidden) {
        keyboard.reset();
        touch.releaseAll();
        audioRef.current?.setMusicPlaying(false);
        const snap = engine.getHudSnapshot();
        persistIfHigher(snap.stats.score, snap.stats.level, snap.stats.lines);
        if (snap.phase.kind === 'playing') {
          engine.pause();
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
      unsubscribe();
      keyboard.detach();
      touch.releaseAll();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [engine, renderer, keyboard, touch]);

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

  const handleOpenSettings = useCallback(() => {
    unlockAudio();
    keyboard.reset();
    touch.releaseAll();
    if (engine.getHudSnapshot().phase.kind === 'playing') {
      engine.pause();
    }
    setSettingsOpen(true);
  }, [engine, keyboard, touch, unlockAudio]);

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

  return (
    <>
      <GameLayout
        hud={hud}
        bindings={settings.keyBindings}
        isMuted={isMuted}
        isFullscreen={isFullscreen}
        fullscreenSupported={fullscreenSupported}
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
      />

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
