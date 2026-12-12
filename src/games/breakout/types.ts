import type { CalloutEvent, GamePhase } from '../../engine/types';
import type { SoundCue } from '../../platform/types';

export const BREAKOUT_COLS = 12;
export const BREAKOUT_ROWS = 16;

export const WORLD_WIDTH = 480;
export const WORLD_HEIGHT = 640;

export const BRICK_COLS = 10;
export const BRICK_ROWS = 6;
export const BRICK_MARGIN_X = 20;
export const BRICK_TOP_Y = 58;
export const BRICK_GAP_X = 6;
export const BRICK_GAP_Y = 7;
export const BRICK_HEIGHT = 20;
export const BRICK_WIDTH =
  (WORLD_WIDTH - BRICK_MARGIN_X * 2 - BRICK_GAP_X * (BRICK_COLS - 1)) / BRICK_COLS;

export const PADDLE_Y = 590;
export const PADDLE_HEIGHT = 14;
export const PADDLE_BASE_WIDTH = 98;
export const PADDLE_MIN_WIDTH = 74;
export const PADDLE_MAX_SPEED = 540;

export const BALL_RADIUS = 7.5;
export const BALL_BASE_SPEED = 355;
export const BALL_MAX_SPEED = 590;
export const INITIAL_LIVES = 3;

export interface BreakoutPoint {
  readonly x: number;
  readonly y: number;
}

export interface BreakoutBrick {
  readonly id: number;
  readonly row: number;
  readonly col: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly color: string;
  readonly points: number;
}

export interface BreakoutBall {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly speed: number;
  readonly docked: boolean;
}

export interface BreakoutPaddle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BreakoutStats {
  readonly score: number;
  readonly bestScore: number;
  readonly level: number;
  readonly bricksBroken: number;
  readonly bricksRemaining: number;
  readonly bricksTotal: number;
  readonly lives: number;
  readonly combo: number;
  readonly elapsedMs: number;
}

export interface BreakoutHudSnapshot {
  readonly phase: GamePhase;
  readonly stats: BreakoutStats;
  readonly callout: CalloutEvent | null;
  readonly ballDocked: boolean;
}

export interface BreakoutRenderFrame {
  readonly bricks: readonly BreakoutBrick[];
  readonly ball: BreakoutBall;
  readonly paddle: BreakoutPaddle;
  readonly phase: GamePhase['kind'];
  readonly level: number;
  readonly lives: number;
  readonly volleyId: number;
}

export type BreakoutAimStrategy =
  | 'center'
  | 'aim_left'
  | 'aim_right'
  | 'sharp_left'
  | 'sharp_right';

export interface BreakoutVolleyPlan {
  readonly id: number;
  readonly strategy: BreakoutAimStrategy;
  readonly label: string;
  readonly description: string;
  readonly arrow: string;
  readonly targetPaddleX: number;
  readonly interceptX: number;
  readonly hitOffset: number;
  readonly safetyMargin: number;
  readonly hitsBrick: boolean;
  readonly breaksBrick: boolean;
  readonly brickRow: number | null;
  readonly brickCol: number | null;
  readonly brickHp: number | null;
  readonly bounceAngleDeg: number;
  readonly impactX: number;
  readonly reachesTopGap: boolean;
  readonly pathPoints: readonly BreakoutPoint[];
  readonly score: number;
}

export interface BreakoutAiTarget {
  readonly targetPaddleX: number;
  readonly interceptX: number;
  readonly strategy: BreakoutAimStrategy;
  readonly arrow: string;
  readonly pathPoints: readonly BreakoutPoint[];
}

export type BreakoutEvent =
  | { readonly kind: 'hud'; readonly snapshot: BreakoutHudSnapshot }
  | { readonly kind: 'start' }
  | {
      readonly kind: 'brickHit';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly color: string;
      readonly destroyed: boolean;
      readonly combo: number;
    }
  | { readonly kind: 'paddleHit'; readonly x: number; readonly y: number }
  | { readonly kind: 'lifeLost'; readonly livesRemaining: number }
  | { readonly kind: 'levelClear'; readonly nextLevel: number }
  | { readonly kind: 'gameOver'; readonly isNewRecord: boolean; readonly score: number }
  | { readonly kind: 'cue'; readonly cue: SoundCue };
