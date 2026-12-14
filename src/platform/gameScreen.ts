import type { RefObject } from 'react';
import type { AudioEngine } from '../audio/AudioEngine';
import type { BoardThemeColors } from '../renderer/BoardRenderer';
import type { HighScoreRecord, Settings } from '../storage/types';
import type { RemoteHostManager } from './remoteClient';
import type { GameId } from './types';

export interface GameScreenProps {
  readonly settings: Settings;
  readonly reducedMotion: boolean;
  readonly settingsOpen: boolean;
  readonly highScore: HighScoreRecord;
  readonly audioRef: RefObject<AudioEngine | null>;
  readonly remoteHost: RemoteHostManager;
  readonly remoteConnectedCount: number;
  readonly isMuted: boolean;
  readonly isFullscreen: boolean;
  readonly fullscreenSupported: boolean;
  readonly aiPanelOpen: boolean;
  readonly onPersistHighScore: (
    gameId: GameId,
    score: number,
    level: number,
    secondary: number,
  ) => void;
  readonly onPlayingChange: (playing: boolean) => void;
  readonly onSelectGame: (id: GameId, options?: { openAiPanel?: boolean }) => void;
  readonly onGoHome: () => void;
  readonly onToggleAiPanel: () => void;
  readonly onCloseAiPanel: () => void;
  readonly onOpenRemoteDialog: () => void;
  readonly onToggleMute: () => void;
  readonly onOpenSettings: () => void;
  readonly onToggleFullscreen: () => void;
  readonly onUnlockAudio: () => void;
}

export function isTextInputFocused(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return false;
  }
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable;
}

export function readBoardThemeColors(): BoardThemeColors {
  const styles = getComputedStyle(document.documentElement);
  return {
    boardBg: styles.getPropertyValue('--bg-board').trim() || '#0E111A',
    gridLine: styles.getPropertyValue('--grid-line').trim() || 'rgba(139, 145, 163, 0.08)',
    accentPrimary: styles.getPropertyValue('--accent-primary').trim() || '#A78BFA',
    accentSecondary: styles.getPropertyValue('--accent-secondary').trim() || '#22D3EE',
  };
}

export function triggerHaptic(enabled: boolean, pattern: number | number[]): void {
  if (!enabled || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return;
  }
  try {
    navigator.vibrate(pattern);
  } catch {
    // ignore unsupported haptic errors
  }
}
