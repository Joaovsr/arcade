import {
  HIGH_SCORE_STORAGE_KEY,
  loadHighScore,
  parseHighScore,
  saveHighScore,
} from '../storage/persistence';
import { DEFAULT_HIGH_SCORE, type HighScoreRecord } from '../storage/types';
import { GAME_IDS, type GameId } from './types';

const ACTIVE_GAME_STORAGE_KEY = 'arcade.activeGame.v1';

function getHighScoreKey(gameId: GameId): string {
  if (gameId === 'tetris') {
    return HIGH_SCORE_STORAGE_KEY;
  }
  return `arcade.highScore.${gameId}.v1`;
}

export function loadActiveGameId(): GameId {
  try {
    if (typeof window === 'undefined' || !('localStorage' in window)) {
      return 'tetris';
    }
    const raw = window.localStorage.getItem(ACTIVE_GAME_STORAGE_KEY);
    if (raw !== null) {
      const matched = GAME_IDS.find((id) => id === raw);
      if (matched !== undefined) {
        return matched;
      }
    }
    return 'tetris';
  } catch {
    return 'tetris';
  }
}

export function saveActiveGameId(gameId: GameId): void {
  try {
    if (typeof window === 'undefined' || !('localStorage' in window)) {
      return;
    }
    window.localStorage.setItem(ACTIVE_GAME_STORAGE_KEY, gameId);
  } catch {
    return;
  }
}

export function loadGameHighScore(gameId: GameId): HighScoreRecord {
  if (gameId === 'tetris') {
    return loadHighScore();
  }
  try {
    if (typeof window === 'undefined' || !('localStorage' in window)) {
      return { ...DEFAULT_HIGH_SCORE };
    }
    const raw = window.localStorage.getItem(getHighScoreKey(gameId));
    if (raw === null) {
      return { ...DEFAULT_HIGH_SCORE };
    }
    const parsed: unknown = JSON.parse(raw);
    return parseHighScore(parsed);
  } catch {
    return { ...DEFAULT_HIGH_SCORE };
  }
}

export function saveGameHighScore(gameId: GameId, record: HighScoreRecord): void {
  if (gameId === 'tetris') {
    saveHighScore(record);
    return;
  }
  try {
    if (typeof window === 'undefined' || !('localStorage' in window)) {
      return;
    }
    window.localStorage.setItem(getHighScoreKey(gameId), JSON.stringify(record));
  } catch {
    return;
  }
}
