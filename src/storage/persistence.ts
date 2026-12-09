import {
  DEFAULT_HIGH_SCORE,
  DEFAULT_KEY_BINDINGS,
  DEFAULT_SETTINGS,
  EFFECTS_INTENSITIES,
  THEME_IDS,
  type EffectsIntensity,
  type HighScoreRecord,
  type KeyBindings,
  type Settings,
  type ThemeId,
} from './types';

export const SETTINGS_STORAGE_KEY = 'tetris.settings.v1';
export const HIGH_SCORE_STORAGE_KEY = 'tetris.highScore.v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && THEME_IDS.some((id) => id === value);
}

function isEffectsIntensity(value: unknown): value is EffectsIntensity {
  return typeof value === 'string' && EFFECTS_INTENSITIES.some((item) => item === value);
}

function parseUnitNumber(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(1, Math.max(0, value));
}

function parseBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function parseNonNegativeInt(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.floor(value);
}

function parsePositiveInt(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    return fallback;
  }
  return Math.floor(value);
}

function parseBinding(record: Record<string, unknown>, key: keyof KeyBindings): string {
  const value = record[key];
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  return DEFAULT_KEY_BINDINGS[key];
}

function parseKeyBindings(raw: unknown): KeyBindings {
  if (!isRecord(raw)) {
    return { ...DEFAULT_KEY_BINDINGS };
  }
  return {
    moveLeft: parseBinding(raw, 'moveLeft'),
    moveRight: parseBinding(raw, 'moveRight'),
    rotateCW: parseBinding(raw, 'rotateCW'),
    rotateCCW: parseBinding(raw, 'rotateCCW'),
    softDrop: parseBinding(raw, 'softDrop'),
    hardDrop: parseBinding(raw, 'hardDrop'),
    hold: parseBinding(raw, 'hold'),
    pause: parseBinding(raw, 'pause'),
  };
}

export function parseSettings(raw: unknown): Settings {
  if (!isRecord(raw)) {
    return {
      ...DEFAULT_SETTINGS,
      keyBindings: { ...DEFAULT_KEY_BINDINGS },
    };
  }

  return {
    musicVolume: parseUnitNumber(raw['musicVolume'], DEFAULT_SETTINGS.musicVolume),
    sfxVolume: parseUnitNumber(raw['sfxVolume'], DEFAULT_SETTINGS.sfxVolume),
    vibration: parseBoolean(raw['vibration'], DEFAULT_SETTINGS.vibration),
    particles: parseBoolean(raw['particles'], DEFAULT_SETTINGS.particles),
    effectsIntensity: isEffectsIntensity(raw['effectsIntensity'])
      ? raw['effectsIntensity']
      : DEFAULT_SETTINGS.effectsIntensity,
    showGhost: parseBoolean(raw['showGhost'], DEFAULT_SETTINGS.showGhost),
    theme: isThemeId(raw['theme']) ? raw['theme'] : DEFAULT_SETTINGS.theme,
    keyBindings: parseKeyBindings(raw['keyBindings']),
  };
}

export function parseHighScore(raw: unknown): HighScoreRecord {
  if (!isRecord(raw)) {
    return { ...DEFAULT_HIGH_SCORE };
  }

  const rawUpdatedAt = raw['updatedAt'];
  const updatedAt =
    typeof rawUpdatedAt === 'string' && rawUpdatedAt.trim().length > 0 ? rawUpdatedAt : null;

  return {
    bestScore: parseNonNegativeInt(raw['bestScore'], DEFAULT_HIGH_SCORE.bestScore),
    bestLevel: parsePositiveInt(raw['bestLevel'], DEFAULT_HIGH_SCORE.bestLevel),
    bestLines: parseNonNegativeInt(raw['bestLines'], DEFAULT_HIGH_SCORE.bestLines),
    updatedAt,
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return null;
    }
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(): Settings {
  try {
    const storage = getStorage();
    if (storage === null) {
      return parseSettings(null);
    }
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (raw === null) {
      return parseSettings(null);
    }
    const parsed: unknown = JSON.parse(raw);
    return parseSettings(parsed);
  } catch {
    return parseSettings(null);
  }
}

export function saveSettings(settings: Settings): void {
  try {
    const storage = getStorage();
    if (storage === null) {
      return;
    }
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(parseSettings(settings)));
  } catch {
    return;
  }
}

export function loadHighScore(): HighScoreRecord {
  try {
    const storage = getStorage();
    if (storage === null) {
      return parseHighScore(null);
    }
    const raw = storage.getItem(HIGH_SCORE_STORAGE_KEY);
    if (raw === null) {
      return parseHighScore(null);
    }
    const parsed: unknown = JSON.parse(raw);
    return parseHighScore(parsed);
  } catch {
    return parseHighScore(null);
  }
}

export function saveHighScore(record: HighScoreRecord): void {
  try {
    const storage = getStorage();
    if (storage === null) {
      return;
    }
    storage.setItem(HIGH_SCORE_STORAGE_KEY, JSON.stringify(parseHighScore(record)));
  } catch {
    return;
  }
}
