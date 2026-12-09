import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HIGH_SCORE_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  loadHighScore,
  loadSettings,
  parseHighScore,
  parseSettings,
  saveHighScore,
  saveSettings,
} from '../persistence';
import { DEFAULT_HIGH_SCORE, DEFAULT_KEY_BINDINGS, DEFAULT_SETTINGS } from '../types';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('persistence boundary parsing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('falls back to defaults for null, primitive, array, and unknown payloads', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('corrupt')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings([1, 2, 3])).toEqual(DEFAULT_SETTINGS);
    expect(parseHighScore(undefined)).toEqual(DEFAULT_HIGH_SCORE);
    expect(parseHighScore(42)).toEqual(DEFAULT_HIGH_SCORE);
    expect(parseHighScore([])).toEqual(DEFAULT_HIGH_SCORE);
  });

  it('clamps volumes, validates enums, and merges partial keyBindings safely', () => {
    const parsed = parseSettings({
      musicVolume: 2.5,
      sfxVolume: -0.4,
      vibration: 'yes',
      particles: false,
      effectsIntensity: 'extreme',
      showGhost: false,
      theme: 'carbon',
      keyBindings: {
        moveLeft: 'KeyA',
        moveRight: '   ',
        hardDrop: 123,
        hold: 'ShiftLeft',
      },
    });

    expect(parsed).toEqual({
      musicVolume: 1,
      sfxVolume: 0,
      vibration: DEFAULT_SETTINGS.vibration,
      particles: false,
      effectsIntensity: DEFAULT_SETTINGS.effectsIntensity,
      showGhost: false,
      theme: 'carbon',
      keyBindings: {
        ...DEFAULT_KEY_BINDINGS,
        moveLeft: 'KeyA',
        hold: 'ShiftLeft',
      },
    });
  });

  it('validates high score records and rejects negative, NaN, or malformed fields', () => {
    expect(
      parseHighScore({
        bestScore: 12500.8,
        bestLevel: 7.4,
        bestLines: 64,
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toEqual({
      bestScore: 12500,
      bestLevel: 7,
      bestLines: 64,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    expect(
      parseHighScore({
        bestScore: -50,
        bestLevel: 0,
        bestLines: Number.NaN,
        updatedAt: '   ',
      }),
    ).toEqual(DEFAULT_HIGH_SCORE);
  });

  it('round-trips settings and high scores through localStorage and recovers from corrupt JSON', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);

    const customSettings = {
      ...DEFAULT_SETTINGS,
      musicVolume: 0.8,
      theme: 'slate-light' as const,
      effectsIntensity: 'subtle' as const,
      keyBindings: {
        ...DEFAULT_KEY_BINDINGS,
        rotateCW: 'KeyX',
      },
    };
    saveSettings(customSettings);
    expect(loadSettings()).toEqual(customSettings);

    const record = {
      bestScore: 9900,
      bestLevel: 5,
      bestLines: 42,
      updatedAt: '2026-06-01T12:00:00.000Z',
    };
    saveHighScore(record);
    expect(loadHighScore()).toEqual(record);

    storage.setItem(SETTINGS_STORAGE_KEY, '{not valid json');
    storage.setItem(HIGH_SCORE_STORAGE_KEY, '{broken');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(loadHighScore()).toEqual(DEFAULT_HIGH_SCORE);
  });

  it('handles throwing localStorage gracefully without throwing', () => {
    const throwingStorage = {
      get length() {
        return 0;
      },
      clear() {
        throw new Error('blocked');
      },
      getItem() {
        throw new Error('blocked');
      },
      key() {
        throw new Error('blocked');
      },
      removeItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
    };
    vi.stubGlobal('localStorage', throwingStorage);

    expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow();
    expect(() => saveHighScore(DEFAULT_HIGH_SCORE)).not.toThrow();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(loadHighScore()).toEqual(DEFAULT_HIGH_SCORE);
  });
});
