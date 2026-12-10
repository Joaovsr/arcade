import type { CalloutEvent, GamePhase, GridPoint } from '../../engine/types';
import type { SoundCue } from '../../platform/types';

export const SNAKE_COLS = 18;
export const SNAKE_ROWS = 18;
export const APPLES_PER_LEVEL = 4;

export type SnakeDirection = 'up' | 'down' | 'left' | 'right';

export interface SnakeStats {
  readonly score: number;
  readonly bestScore: number;
  readonly level: number;
  readonly apples: number;
  readonly length: number;
  readonly applesIntoLevel: number;
  readonly applesPerLevel: number;
  readonly streak: number;
  readonly elapsedMs: number;
  readonly stepIntervalMs: number;
}

export interface SnakeHudSnapshot {
  readonly phase: GamePhase;
  readonly stats: SnakeStats;
  readonly callout: CalloutEvent | null;
}

export interface SnakeRenderFrame {
  readonly segments: readonly GridPoint[];
  readonly previousSegments: readonly GridPoint[];
  readonly food: GridPoint;
  readonly direction: SnakeDirection;
  readonly stepProgress: number;
  readonly phase: GamePhase['kind'];
  readonly stepId: number;
}

export type SnakeEvent =
  | { readonly kind: 'hud'; readonly snapshot: SnakeHudSnapshot }
  | { readonly kind: 'cue'; readonly cue: SoundCue }
  | { readonly kind: 'eat'; readonly cell: GridPoint; readonly points: number; readonly levelUp: boolean }
  | { readonly kind: 'gameOver'; readonly isNewRecord: boolean; readonly score: number }
  | { readonly kind: 'start' };

export type SnakeListener = (event: SnakeEvent) => void;

export interface SnakeAiOption {
  readonly id: number;
  readonly direction: SnakeDirection;
  readonly nextHead: GridPoint;
  readonly eatsFood: boolean;
  readonly foodDist: number;
  readonly reachableCells: number;
  readonly canReachTail: boolean;
  readonly isSafe: boolean;
  readonly heuristicScore: number;
  readonly label: string;
  readonly description: string;
}

export type SnakeRouteStrategy =
  | 'direct_food'
  | 'safe_food'
  | 'alt_food'
  | 'chase_tail'
  | 'open_space'
  | 'fallback';

export interface SnakeRoutePlan {
  readonly id: number;
  readonly strategy: SnakeRouteStrategy;
  readonly directions: readonly SnakeDirection[];
  readonly path: readonly GridPoint[];
  readonly targetCell: GridPoint;
  readonly eatsFood: boolean;
  readonly steps: number;
  readonly postReachableCells: number;
  readonly postCanReachTail: boolean;
  readonly isSafe: boolean;
  readonly heuristicScore: number;
  readonly label: string;
  readonly description: string;
  readonly sequenceCompact: string;
}

export interface SnakeAiTarget {
  readonly direction: SnakeDirection;
  readonly nextHead: GridPoint;
  readonly path: readonly GridPoint[];
}
