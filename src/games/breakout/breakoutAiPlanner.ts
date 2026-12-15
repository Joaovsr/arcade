import type { AiDecisionMetrics, AiGoal, AiMoveProbability } from '../../ai/types';
import {
  BALL_BASE_SPEED,
  BALL_RADIUS,
  BRICK_COLS,
  BRICK_ROWS,
  PADDLE_MAX_SPEED,
  PADDLE_Y,
  WORLD_WIDTH,
  type BreakoutAimStrategy,
  type BreakoutBrick,
  type BreakoutPoint,
  type BreakoutRenderFrame,
  type BreakoutVolleyPlan,
} from './types';

const MAX_BOUNCE_ANGLE_RAD = (64 * Math.PI) / 180;
const SIM_STEP_SEC = 0.008;
const MAX_INCOMING_STEPS = 420;
const MAX_OUTGOING_STEPS = Math.ceil(
  PADDLE_Y / (BALL_BASE_SPEED * Math.cos(MAX_BOUNCE_ANGLE_RAD) * SIM_STEP_SEC),
);

interface InterceptPrediction {
  readonly interceptX: number;
  readonly timeToPaddleSec: number;
  readonly incomingPath: readonly BreakoutPoint[];
}

interface OutgoingSimulation {
  readonly hitsBrick: boolean;
  readonly breaksBrick: boolean;
  readonly brickRow: number | null;
  readonly brickCol: number | null;
  readonly brickHp: number | null;
  readonly impactX: number;
  readonly reachesTopGap: boolean;
  readonly outgoingPath: readonly BreakoutPoint[];
}

export interface BreakoutPlanOptions {
  readonly mode?: 'heuristic' | 'blind';
  readonly rng?: () => number;
}

export interface LocalBreakoutDecision {
  readonly moveId: number;
  readonly goal: AiGoal;
  readonly reason: string;
  readonly metrics: AiDecisionMetrics;
}

const STRATEGY_SPECS: readonly {
  readonly strategy: BreakoutAimStrategy;
  readonly hitOffset: number;
  readonly label: string;
  readonly arrow: string;
}[] = [
  { strategy: 'center', hitOffset: 0, label: 'Centro seguro', arrow: '↑' },
  { strategy: 'aim_left', hitOffset: -0.46, label: 'Ângulo esq.', arrow: '↖' },
  { strategy: 'aim_right', hitOffset: 0.46, label: 'Ângulo dir.', arrow: '↗' },
  { strategy: 'sharp_left', hitOffset: -0.78, label: 'Corte esq.', arrow: '⇐' },
  { strategy: 'sharp_right', hitOffset: 0.78, label: 'Corte dir.', arrow: '⇒' },
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function brickFieldBottom(bricks: readonly BreakoutBrick[]): number {
  return bricks.reduce((bottom, brick) => Math.max(bottom, brick.y + brick.height), 0) + BALL_RADIUS;
}

function findBrickHit(
  x: number,
  y: number,
  bricks: readonly BreakoutBrick[],
): BreakoutBrick | null {
  for (let i = 0; i < bricks.length; i += 1) {
    const brick = bricks[i]!;
    const cx = clamp(x, brick.x, brick.x + brick.width);
    const cy = clamp(y, brick.y, brick.y + brick.height);
    const dx = x - cx;
    const dy = y - cy;
    if (dx * dx + dy * dy <= BALL_RADIUS * BALL_RADIUS) {
      return brick;
    }
  }
  return null;
}

export function predictBallIntercept(frame: BreakoutRenderFrame): InterceptPrediction {
  const { ball, bricks } = frame;
  const targetY = PADDLE_Y - BALL_RADIUS;
  const bottom = brickFieldBottom(bricks);

  if (ball.docked || (ball.vx === 0 && ball.vy === 0)) {
    return {
      interceptX: frame.paddle.x,
      timeToPaddleSec: 0,
      incomingPath: [{ x: frame.paddle.x, y: targetY }],
    };
  }

  let x = ball.x;
  let y = ball.y;
  let vx = ball.vx;
  let vy = ball.vy;
  let elapsed = 0;
  const path: BreakoutPoint[] = [{ x, y }];

  for (let step = 0; step < MAX_INCOMING_STEPS; step += 1) {
    const nextX = x + vx * SIM_STEP_SEC;
    const nextY = y + vy * SIM_STEP_SEC;
    elapsed += SIM_STEP_SEC;

    x = nextX;
    y = nextY;

    if (x - BALL_RADIUS <= 0) {
      x = BALL_RADIUS;
      vx = Math.abs(vx);
      path.push({ x, y });
    } else if (x + BALL_RADIUS >= WORLD_WIDTH) {
      x = WORLD_WIDTH - BALL_RADIUS;
      vx = -Math.abs(vx);
      path.push({ x, y });
    }

    if (y - BALL_RADIUS <= 0) {
      y = BALL_RADIUS;
      vy = Math.abs(vy);
      path.push({ x, y });
    }

    const brick = y <= bottom ? findBrickHit(x, y, bricks) : null;
    if (brick !== null) {
      const overlapLeft = x + BALL_RADIUS - brick.x;
      const overlapRight = brick.x + brick.width - (x - BALL_RADIUS);
      const overlapTop = y + BALL_RADIUS - brick.y;
      const overlapBottom = brick.y + brick.height - (y - BALL_RADIUS);
      const minOverlapX = Math.min(overlapLeft, overlapRight);
      const minOverlapY = Math.min(overlapTop, overlapBottom);
      if (minOverlapX < minOverlapY) {
        vx = -vx;
        x += overlapLeft < overlapRight ? -minOverlapX : minOverlapX;
      } else {
        vy = -vy;
        y += overlapTop < overlapBottom ? -minOverlapY : minOverlapY;
      }
      path.push({ x, y });
    }

    if (vy > 0 && y >= targetY) {
      const overshoot = y - targetY;
      const ratio = vy > 1e-4 ? clamp(overshoot / (vy * SIM_STEP_SEC), 0, 1) : 0;
      const landX = clamp(x - vx * SIM_STEP_SEC * ratio, BALL_RADIUS, WORLD_WIDTH - BALL_RADIUS);
      path.push({ x: landX, y: targetY });
      return {
        interceptX: landX,
        timeToPaddleSec: Math.max(0.01, elapsed - SIM_STEP_SEC * ratio),
        incomingPath: path,
      };
    }
  }

  const fallbackX = clamp(x, BALL_RADIUS, WORLD_WIDTH - BALL_RADIUS);
  path.push({ x: fallbackX, y: targetY });
  return {
    interceptX: fallbackX,
    timeToPaddleSec: elapsed,
    incomingPath: path,
  };
}

function simulatePostBounce(
  startX: number,
  hitOffset: number,
  speed: number,
  bricks: readonly BreakoutBrick[],
): OutgoingSimulation {
  const bottom = brickFieldBottom(bricks);
  const angle = clamp(hitOffset, -1, 1) * MAX_BOUNCE_ANGLE_RAD;
  let x = startX;
  let y = PADDLE_Y - BALL_RADIUS - 0.5;
  let vx = Math.sin(angle) * speed;
  let vy = -Math.cos(angle) * speed;
  const path: BreakoutPoint[] = [{ x, y }];

  for (let step = 0; step < MAX_OUTGOING_STEPS; step += 1) {
    x += vx * SIM_STEP_SEC;
    y += vy * SIM_STEP_SEC;

    if (x - BALL_RADIUS <= 0) {
      x = BALL_RADIUS;
      vx = Math.abs(vx);
      path.push({ x, y });
    } else if (x + BALL_RADIUS >= WORLD_WIDTH) {
      x = WORLD_WIDTH - BALL_RADIUS;
      vx = -Math.abs(vx);
      path.push({ x, y });
    }

    const hit = y <= bottom ? findBrickHit(x, y, bricks) : null;
    if (hit !== null) {
      path.push({ x, y });
      return {
        hitsBrick: true,
        breaksBrick: hit.hp <= 1,
        brickRow: hit.row,
        brickCol: hit.col,
        brickHp: hit.hp,
        impactX: x,
        reachesTopGap: false,
        outgoingPath: path,
      };
    }

    if (y - BALL_RADIUS <= 0) {
      y = BALL_RADIUS;
      path.push({ x, y });
      return {
        hitsBrick: false,
        breaksBrick: false,
        brickRow: null,
        brickCol: null,
        brickHp: null,
        impactX: x,
        reachesTopGap: true,
        outgoingPath: path,
      };
    }
  }

  path.push({ x, y });
  return {
    hitsBrick: false,
    breaksBrick: false,
    brickRow: null,
    brickCol: null,
    brickHp: null,
    impactX: x,
    reachesTopGap: false,
    outgoingPath: path,
  };
}

function shufflePlansInPlace<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
    const j = Math.floor(clamped * (i + 1));
    const left = items[i];
    const right = items[j];
    if (left !== undefined && right !== undefined) {
      items[i] = right;
      items[j] = left;
    }
  }
  return items;
}

export function planBreakoutVolleys(
  frame: BreakoutRenderFrame,
  options: BreakoutPlanOptions = {},
): BreakoutVolleyPlan[] {
  const intercept = predictBallIntercept(frame);
  const halfPaddle = frame.paddle.width / 2;
  const maxReachableShift =
    intercept.timeToPaddleSec > 0
      ? PADDLE_MAX_SPEED * Math.max(0.05, intercept.timeToPaddleSec - 0.03)
      : WORLD_WIDTH;

  const drafts: Omit<BreakoutVolleyPlan, 'id'>[] = [];

  for (const spec of STRATEGY_SPECS) {
    const rawTargetPaddleX = intercept.interceptX - spec.hitOffset * halfPaddle;
    const clampedTargetX = clamp(rawTargetPaddleX, halfPaddle, WORLD_WIDTH - halfPaddle);
    const actualOffset = clamp((intercept.interceptX - clampedTargetX) / halfPaddle, -0.94, 0.94);

    if (Math.abs(actualOffset - spec.hitOffset) > 0.25 && spec.strategy !== 'center') {
      continue;
    }

    const travelDist = Math.abs(clampedTargetX - frame.paddle.x);
    const reachable = travelDist <= maxReachableShift + halfPaddle * 0.65;
    if (!reachable && spec.strategy !== 'center') {
      continue;
    }

    const sim = simulatePostBounce(
      intercept.interceptX,
      actualOffset,
      Math.max(frame.ball.speed, BALL_BASE_SPEED),
      frame.bricks,
    );

    const safetyMargin = clamp(1 - Math.abs(actualOffset), 0.05, 1);
    const rowValue = sim.brickRow !== null ? (BRICK_ROWS - sim.brickRow) * 18 : 0;
    const angleVarietyBonus =
      spec.strategy === 'aim_left' || spec.strategy === 'aim_right' ? 14 : 0;
    const score =
      (sim.hitsBrick ? 72 : 12) +
      (sim.breaksBrick ? 26 : 0) +
      rowValue +
      angleVarietyBonus +
      (sim.reachesTopGap ? 56 : 0) +
      safetyMargin * 22 -
      (travelDist / WORLD_WIDTH) * 20 -
      (reachable ? 0 : 80);

    const pctX = Math.round((clampedTargetX / WORLD_WIDTH) * 100);
    const bounceAngleDeg = Math.round((actualOffset * MAX_BOUNCE_ANGLE_RAD * 180) / Math.PI);
    const outcome = sim.hitsBrick
      ? sim.breaksBrick
        ? `quebra tijolo (L${(sim.brickRow ?? 0) + 1})`
        : `enfraquece tijolo blindado (L${(sim.brickRow ?? 0) + 1})`
      : sim.reachesTopGap
        ? 'abre túnel até o teto'
        : 'rebote de reposicionamento';

    const pathPoints: BreakoutPoint[] = [
      ...intercept.incomingPath,
      ...sim.outgoingPath.slice(1),
    ];

    drafts.push({
      strategy: spec.strategy,
      label: spec.label,
      description: `${spec.label}: raquete X=${pctX}%, ${outcome}, margem=${Math.round(safetyMargin * 100)}%.`,
      arrow: spec.arrow,
      targetPaddleX: clampedTargetX,
      interceptX: intercept.interceptX,
      hitOffset: actualOffset,
      safetyMargin,
      hitsBrick: sim.hitsBrick,
      breaksBrick: sim.breaksBrick,
      brickRow: sim.brickRow,
      brickCol: sim.brickCol,
      brickHp: sim.brickHp,
      bounceAngleDeg,
      impactX: sim.impactX,
      reachesTopGap: sim.reachesTopGap,
      pathPoints,
      score,
    });
  }

  const ordered =
    options.mode === 'blind'
      ? shufflePlansInPlace([...drafts], options.rng ?? Math.random)
      : [...drafts].sort((a, b) => b.score - a.score);

  return ordered.map((draft, index) => ({
    ...draft,
    id: index + 1,
  }));
}

export function decideBreakoutLocally(plans: readonly BreakoutVolleyPlan[]): LocalBreakoutDecision {
  const best = plans[0];
  if (best === undefined) {
    return {
      moveId: 1,
      goal: 'survive',
      reason: 'Mantendo raquete no centro.',
      metrics: {
        confidence: 1,
        dangerProbability: 0.2,
        cachedTokens: 0,
        topProbabilities: [],
      },
    };
  }

  const maxScore = best.score;
  const temperature = 22;
  const weights = plans.map((plan) => Math.exp((plan.score - maxScore) / temperature));
  const sum = weights.reduce((acc, w) => acc + w, 0) || 1;
  const probs = weights.map((w) => w / sum);

  const topProbabilities: AiMoveProbability[] = plans.slice(0, 3).map((plan, idx) => ({
    moveId: plan.id,
    label: plan.label,
    probability: probs[idx] ?? 0,
  }));

  const goal: AiGoal = best.breaksBrick
    ? 'clear'
    : best.reachesTopGap
      ? 'setup_tetris'
      : best.hitsBrick
        ? 'stack'
        : 'survive';

  const dangerProbability = clamp(1 - best.safetyMargin * 0.85, 0.04, 0.92);

  return {
    moveId: best.id,
    goal,
    reason: best.description,
    metrics: {
      confidence: probs[0] ?? 0.8,
      dangerProbability,
      cachedTokens: 0,
      topProbabilities,
    },
  };
}

export function formatBreakoutStateSummary(frame: BreakoutRenderFrame): string {
  const grid: string[][] = Array.from({ length: BRICK_ROWS }, () =>
    Array.from({ length: BRICK_COLS }, () => '.'),
  );

  for (const brick of frame.bricks) {
    if (brick.row >= 0 && brick.row < BRICK_ROWS && brick.col >= 0 && brick.col < BRICK_COLS) {
      grid[brick.row]![brick.col] = brick.hp >= 2 ? '#' : '*';
    }
  }

  const intercept = predictBallIntercept(frame);
  const paddlePct = Math.round((frame.paddle.x / WORLD_WIDTH) * 100);
  const interceptPct = Math.round((intercept.interceptX / WORLD_WIDTH) * 100);
  const ballPctX = Math.round((frame.ball.x / WORLD_WIDTH) * 100);
  const ruler = `    ${Array.from({ length: BRICK_COLS }, (_, col) => col).join(' ')}`;
  const lines = grid.map((row, idx) => `R${idx + 1}: ${row.join(' ')}`);

  return [
    `Level:${frame.level} Lives:${frame.lives} BricksLeft:${frame.bricks.length}`,
    `BallX:${ballPctX}% PaddleX:${paddlePct}% InterceptX:${interceptPct}% TimeToPaddle:${intercept.timeToPaddleSec.toFixed(2)}s`,
    'Bricks (#=2HP *=1HP .=empty, R1=top..R6=bottom, cols 0..9):',
    ruler,
    ...lines,
  ].join('\n');
}
