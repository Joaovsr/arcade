import type { AiGoal, AiReasoningEffort } from '../ai/types';

export const GAME_IDS = ['tetris', 'snake', 'breakout'] as const;
export type GameId = (typeof GAME_IDS)[number];
export type AppView = 'home' | GameId;

export type UpcomingGameId = 'pong' | '2048' | 'invaders';

export interface GameMeta {
  readonly id: GameId;
  readonly name: string;
  readonly wordmark: string;
  readonly tagline: string;
  readonly boardCols: number;
  readonly boardRows: number;
  readonly gridLabel: string;
  readonly aiCapability: string;
  readonly accentColor: string;
}

export interface UpcomingGameMeta {
  readonly id: UpcomingGameId;
  readonly name: string;
  readonly localName: string;
  readonly tagline: string;
  readonly gridLabel: string;
  readonly accentColor: string;
}

export type SoundCue =
  | 'move'
  | 'rotate'
  | 'softDrop'
  | 'impact'
  | 'clear'
  | 'tetris'
  | 'levelUp'
  | 'hold'
  | 'gameOver'
  | 'start';

export interface GenericAiOption {
  readonly id: number;
  readonly label: string;
  readonly description: string;
  readonly dangerHint?: number;
}

export interface GenericAiGoalOption {
  readonly value: AiGoal;
  readonly description: string;
}

export interface GenericAiDecideRequest {
  readonly gameId: GameId;
  readonly model: string;
  readonly baseUrl?: string;
  readonly reasoningEffort: AiReasoningEffort;
  readonly turn: number;
  readonly systemGuide: string;
  readonly stateSummary: string;
  readonly dangerInstruction: string;
  readonly goals: readonly GenericAiGoalOption[];
  readonly options: readonly GenericAiOption[];
}
