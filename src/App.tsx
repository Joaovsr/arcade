import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from './audio/AudioEngine';
import { HomeView } from './components/HomeView';
import { RemoteConnectDialog } from './components/RemoteConnectDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { getGameMeta } from './games/registry';
import type { GameScreenProps } from './platform/gameScreen';
import { RemoteHostManager, type RemoteHostSnapshot } from './platform/remoteClient';
import { parseRemoteHash } from './platform/remoteProtocol';
import {
  loadActiveGameId,
  loadGameHighScore,
  saveActiveGameId,
  saveGameHighScore,
} from './platform/storage';
import { GAME_IDS, type AppView, type GameId } from './platform/types';
import { loadSettings, saveSettings } from './storage/persistence';
import type { HighScoreRecord, Settings, ThemeId } from './storage/types';

const TetrisScreen = lazy(() => import('./games/tetris/TetrisScreen'));
const SnakeScreen = lazy(() => import('./games/snake/SnakeScreen'));
const ArcadeScreen = lazy(() => import('./games/arcade/ArcadeScreen'));
const BreakoutScreen = lazy(() => import('./games/breakout/BreakoutScreen'));
const RemoteControllerView = lazy(() => import('./components/RemoteControllerView'));

const THEME_META_COLOR: Readonly<Record<ThemeId, string>> = {
  obsidian: '#090B11',
  carbon: '#07090D',
  'slate-light': '#F5F7FB',
};

function parseViewFromHash(): AppView {
  if (typeof window === 'undefined') {
    return 'home';
  }
  const normalized = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  for (const id of GAME_IDS) {
    if (normalized === id) {
      return id;
    }
  }
  return 'home';
}

function writeHashForView(view: AppView): void {
  if (typeof window === 'undefined') {
    return;
  }
  const nextHash = view === 'home' ? '#/' : `#/${view}`;
  if (window.location.hash !== nextHash) {
    window.location.hash = nextHash;
  }
}

function loadAllHighScores(): Record<GameId, HighScoreRecord> {
  return {
    tetris: loadGameHighScore('tetris'),
    snake: loadGameHighScore('snake'),
    breakout: loadGameHighScore('breakout'),
    pong: loadGameHighScore('pong'),
    '2048': loadGameHighScore('2048'),
    invaders: loadGameHighScore('invaders'),
  };
}

function parseRemoteRoomFromLocation(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return parseRemoteHash(window.location.hash);
}

export function App() {
  const [remoteRoomCode, setRemoteRoomCode] = useState<string | null>(() =>
    parseRemoteRoomFromLocation(),
  );
  const [activeView, setActiveView] = useState<AppView>(() => parseViewFromHash());
  const [lastPlayedGame, setLastPlayedGame] = useState<GameId>(() => {
    const initial = parseViewFromHash();
    return initial === 'home' ? loadActiveGameId() : initial;
  });
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [highScores, setHighScores] = useState<Record<GameId, HighScoreRecord>>(loadAllHighScores);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [remoteDialogOpen, setRemoteDialogOpen] = useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [isGamePlaying, setIsGamePlaying] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && document.fullscreenElement !== null,
  );
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  const [remoteHost] = useState(() => new RemoteHostManager());
  const [remoteSnapshot, setRemoteSnapshot] = useState<RemoteHostSnapshot>(() =>
    remoteHost.getSnapshot(),
  );

  const activeViewRef = useRef<AppView>(activeView);
  const settingsRef = useRef(settings);
  const highScoresRef = useRef(highScores);
  const audioRef = useRef<AudioEngine | null>(null);
  const prevVolumesRef = useRef<{ music: number; sfx: number }>({
    music: settings.musicVolume > 0 ? settings.musicVolume : 0.35,
    sfx: settings.sfxVolume > 0 ? settings.sfxVolume : 0.65,
  });

  highScoresRef.current = highScores;

  const unlockAudio = useCallback(() => {
    audioRef.current?.unlock();
  }, []);

  const handlePersistHighScore = useCallback(
    (gameId: GameId, score: number, level: number, secondary: number) => {
      const current = highScoresRef.current[gameId];
      if (score <= current.bestScore) {
        return;
      }
      const nextRecord: HighScoreRecord = {
        bestScore: score,
        bestLevel: Math.max(current.bestLevel, level),
        bestLines: Math.max(current.bestLines, secondary),
        updatedAt: new Date().toISOString(),
      };
      highScoresRef.current = { ...highScoresRef.current, [gameId]: nextRecord };
      setHighScores((prev) => ({ ...prev, [gameId]: nextRecord }));
      saveGameHighScore(gameId, nextRecord);
    },
    [],
  );

  useEffect(() => {
    activeViewRef.current = activeView;
    if (remoteRoomCode) {
      return;
    }
    if (activeView === 'home') {
      document.title = 'ARCADE.';
      setIsGamePlaying(false);
      remoteHost.publishState({
        view: 'home',
        phase: 'menu',
        score: 0,
        level: 1,
        secondaryLabel: 'Jogos',
        secondaryValue: GAME_IDS.length,
        aiEnabled: false,
      });
    } else {
      setLastPlayedGame(activeView);
      saveActiveGameId(activeView);
      document.title = `${getGameMeta(activeView).wordmark}.`;
    }
  }, [activeView, remoteHost, remoteRoomCode]);

  useEffect(() => {
    settingsRef.current = settings;
    if (settings.musicVolume > 0 || settings.sfxVolume > 0) {
      prevVolumesRef.current = {
        music: settings.musicVolume > 0 ? settings.musicVolume : prevVolumesRef.current.music,
        sfx: settings.sfxVolume > 0 ? settings.sfxVolume : prevVolumesRef.current.sfx,
      };
    }
    saveSettings(settings);
    audioRef.current?.setVolumes(settings.musicVolume, settings.sfxVolume);
  }, [settings]);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', THEME_META_COLOR[settings.theme]);
    }
  }, [settings.theme]);

  useEffect(() => {
    const audio = new AudioEngine();
    audio.setVolumes(settingsRef.current.musicVolume, settingsRef.current.sfxVolume);
    audioRef.current = audio;
    return () => {
      audio.dispose();
      if (audioRef.current === audio) {
        audioRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    audioRef.current?.setMusicPlaying(
      activeView !== 'home' && isGamePlaying && !settingsOpen && !document.hidden,
    );
  }, [activeView, isGamePlaying, settingsOpen]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    media.addEventListener('change', onChange);

    const handleVisibilityChange = () => {
      if (document.hidden) {
        audioRef.current?.setMusicPlaying(false);
      }
    };

    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement !== null);
    };

    const onHashChange = () => {
      const nextRemote = parseRemoteRoomFromLocation();
      setRemoteRoomCode(nextRemote);
      if (nextRemote) {
        return;
      }
      const targetView = parseViewFromHash();
      if (targetView !== activeViewRef.current) {
        setActiveView(targetView);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('hashchange', onHashChange);

    return () => {
      media.removeEventListener('change', onChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  const handleGoHome = useCallback(() => {
    if (activeViewRef.current === 'home') {
      return;
    }
    audioRef.current?.setMusicPlaying(false);
    setActiveView('home');
    writeHashForView('home');
  }, []);

  const handleSelectGame = useCallback(
    (nextId: GameId, options?: { openAiPanel?: boolean }) => {
      unlockAudio();
      if (options?.openAiPanel) {
        setAiPanelOpen(true);
      }
      if (nextId === activeViewRef.current) {
        return;
      }
      setActiveView(nextId);
      writeHashForView(nextId);
    },
    [unlockAudio],
  );

  const handleOpenSettings = useCallback(() => {
    unlockAudio();
    setSettingsOpen(true);
  }, [unlockAudio]);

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

  const handleToggleAiPanel = useCallback(() => {
    setAiPanelOpen((open) => !open);
  }, []);

  const handleCloseAiPanel = useCallback(() => {
    setAiPanelOpen(false);
  }, []);

  const handleOpenRemoteDialog = useCallback(() => {
    unlockAudio();
    remoteHost.connect();
    setRemoteDialogOpen(true);
  }, [remoteHost, unlockAudio]);

  const handleCloseRemoteDialog = useCallback(() => {
    setRemoteDialogOpen(false);
  }, []);

  const handleSelectRemoteHost = useCallback(
    (host: string) => {
      remoteHost.setSelectedHost(host);
    },
    [remoteHost],
  );

  const handleRegenerateRemoteRoom = useCallback(() => {
    remoteHost.regenerateRoom();
  }, [remoteHost]);

  useEffect(() => {
    if (remoteRoomCode) {
      return;
    }
    const unsubscribeSnap = remoteHost.subscribe(setRemoteSnapshot);
    const unsubscribeCmd = remoteHost.onCommand((command) => {
      if (command.kind === 'select-game') {
        handleSelectGame(command.gameId);
      } else if (command.kind === 'system' && command.action === 'goHome') {
        handleGoHome();
      }
    });
    return () => {
      unsubscribeSnap();
      unsubscribeCmd();
    };
  }, [handleGoHome, handleSelectGame, remoteHost, remoteRoomCode]);

  useEffect(() => {
    return () => {
      remoteHost.disconnect();
    };
  }, [remoteHost]);

  if (remoteRoomCode) {
    return (
      <Suspense fallback={<div className="remote-shell" aria-busy="true" />}>
        <RemoteControllerView roomCode={remoteRoomCode} />
      </Suspense>
    );
  }

  const sharedScreenProps: Omit<GameScreenProps, 'highScore'> = {
    settings,
    reducedMotion,
    settingsOpen,
    audioRef,
    remoteHost,
    remoteConnectedCount: remoteSnapshot.controllerCount,
    isMuted,
    isFullscreen,
    fullscreenSupported,
    aiPanelOpen,
    onPersistHighScore: handlePersistHighScore,
    onPlayingChange: setIsGamePlaying,
    onSelectGame: handleSelectGame,
    onGoHome: handleGoHome,
    onToggleAiPanel: handleToggleAiPanel,
    onCloseAiPanel: handleCloseAiPanel,
    onOpenRemoteDialog: handleOpenRemoteDialog,
    onToggleMute: handleToggleMute,
    onOpenSettings: handleOpenSettings,
    onToggleFullscreen: handleToggleFullscreen,
    onUnlockAudio: unlockAudio,
  };

  return (
    <>
      {activeView === 'home' ? (
        <HomeView
          highScores={highScores}
          lastPlayedGame={lastPlayedGame}
          remoteConnectedCount={remoteSnapshot.controllerCount}
          isMuted={isMuted}
          isFullscreen={isFullscreen}
          fullscreenSupported={fullscreenSupported}
          onSelectGame={handleSelectGame}
          onOpenRemoteDialog={handleOpenRemoteDialog}
          onToggleMute={handleToggleMute}
          onOpenSettings={handleOpenSettings}
          onToggleFullscreen={handleToggleFullscreen}
        />
      ) : (
        <Suspense fallback={<div className="app-shell" aria-busy="true" />}>
          {activeView === 'tetris' ? (
            <TetrisScreen {...sharedScreenProps} highScore={highScores.tetris} />
          ) : activeView === 'snake' ? (
            <SnakeScreen {...sharedScreenProps} highScore={highScores.snake} />
          ) : activeView === 'breakout' ? (
            <BreakoutScreen {...sharedScreenProps} highScore={highScores.breakout} />
          ) : (
            <ArcadeScreen
              key={activeView}
              {...sharedScreenProps}
              settingsOpen={settingsOpen || remoteDialogOpen}
              gameId={activeView}
              highScore={highScores[activeView]}
            />
          )}
        </Suspense>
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

      <RemoteConnectDialog
        open={remoteDialogOpen}
        snapshot={remoteSnapshot}
        onClose={handleCloseRemoteDialog}
        onSelectHost={handleSelectRemoteHost}
        onRegenerateRoom={handleRegenerateRemoteRoom}
      />
    </>
  );
}
