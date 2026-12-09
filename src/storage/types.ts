import type { GameAction } from '../engine/types';

export const THEME_IDS = ['obsidian', 'carbon', 'slate-light'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const EFFECTS_INTENSITIES = ['off', 'subtle', 'normal'] as const;
export type EffectsIntensity = (typeof EFFECTS_INTENSITIES)[number];

export type RemappableAction = Exclude<GameAction, 'rotateCCW'> | 'rotateCCW';

export type KeyBindings = Readonly<Record<GameAction, string>>;

export interface Settings {
  readonly musicVolume: number;
  readonly sfxVolume: number;
  readonly vibration: boolean;
  readonly particles: boolean;
  readonly effectsIntensity: EffectsIntensity;
  readonly showGhost: boolean;
  readonly theme: ThemeId;
  readonly keyBindings: KeyBindings;
}

export interface HighScoreRecord {
  readonly bestScore: number;
  readonly bestLevel: number;
  readonly bestLines: number;
  readonly updatedAt: string | null;
}

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  moveLeft: 'ArrowLeft',
  moveRight: 'ArrowRight',
  rotateCW: 'ArrowUp',
  rotateCCW: 'KeyZ',
  softDrop: 'ArrowDown',
  hardDrop: 'Space',
  hold: 'KeyC',
  pause: 'Escape',
};

export const DEFAULT_SETTINGS: Settings = {
  musicVolume: 0.35,
  sfxVolume: 0.65,
  vibration: true,
  particles: true,
  effectsIntensity: 'normal',
  showGhost: true,
  theme: 'obsidian',
  keyBindings: DEFAULT_KEY_BINDINGS,
};

export const DEFAULT_HIGH_SCORE: HighScoreRecord = {
  bestScore: 0,
  bestLevel: 1,
  bestLines: 0,
  updatedAt: null,
};
