import { describe, expect, it } from 'vitest';
import { SnakeAiController } from '../SnakeAiController';
import { getSnakeStepIntervalMs, SnakeEngine } from '../SnakeEngine';
import {
  computePreviewPath,
  decideSnakeLocally,
  evaluateSnakeOptions,
  formatSnakeBoardAscii,
  planSnakeRoutes,
  reanchorSnakeRoute,
} from '../snakeAiPlanner';
import {
  APPLES_PER_LEVEL,
  SNAKE_COLS,
  SNAKE_ROWS,
  type SnakeAiTarget,
  type SnakeEvent,
  type SnakeRenderFrame,
} from '../types';

function createZeroRng(): () => number {
  return () => 0;
}

function createSequenceRng(values: readonly number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index % values.length] ?? 0;
    index += 1;
    return value;
  };
}

function createStartedEngine(options?: { initialBestScore?: number; rng?: () => number }) {
  const engine = new SnakeEngine({
    initialBestScore: options?.initialBestScore,
    rng: options?.rng ?? createZeroRng(),
  });
  const events: SnakeEvent[] = [];
  engine.subscribe((event) => {
    events.push(event);
  });
  engine.start();
  return { engine, events };
}

function navigateToPoint(
  engine: SnakeEngine,
  target: { readonly x: number; readonly y: number },
): void {
  for (let guard = 0; guard < 120; guard += 1) {
    const frame = engine.getRenderFrame();
    if (frame.phase !== 'playing') {
      return;
    }
    const head = frame.segments[0];
    if (head === undefined || (head.x === target.x && head.y === target.y)) {
      return;
    }
    const options = evaluateSnakeOptions(frame);
    let best = options[0];
    let bestDist = Infinity;
    for (const option of options) {
      if (!option.isSafe) {
        continue;
      }
      const dist = Math.abs(option.nextHead.x - target.x) + Math.abs(option.nextHead.y - target.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = option;
      }
    }
    if (best !== undefined) {
      engine.setDirection(best.direction);
    }
    engine.stepNow();
  }
}

describe('getSnakeStepIntervalMs', () => {
  it('starts at 145 ms on level 1 and accelerates smoothly to a 62 ms floor', () => {
    expect(getSnakeStepIntervalMs(1)).toBe(145);
    expect(getSnakeStepIntervalMs(2)).toBeLessThan(getSnakeStepIntervalMs(1));
    expect(getSnakeStepIntervalMs(5)).toBeLessThan(getSnakeStepIntervalMs(2));
    expect(getSnakeStepIntervalMs(10)).toBeLessThan(getSnakeStepIntervalMs(5));
    expect(getSnakeStepIntervalMs(20)).toBe(62);
    expect(getSnakeStepIntervalMs(50)).toBe(62);
  });
});

describe('SnakeEngine', () => {
  it('spawns a 3-segment centered snake facing right with food on an unoccupied cell', () => {
    const { engine, events } = createStartedEngine();
    const frame = engine.getRenderFrame();
    const hud = engine.getHudSnapshot();

    expect(hud.phase).toEqual({ kind: 'playing' });
    expect(frame.direction).toBe('right');
    expect(frame.segments).toEqual([
      { x: 9, y: 9 },
      { x: 8, y: 9 },
      { x: 7, y: 9 },
    ]);
    expect(frame.food.x).toBeGreaterThanOrEqual(0);
    expect(frame.food.x).toBeLessThan(SNAKE_COLS);
    expect(frame.food.y).toBeGreaterThanOrEqual(0);
    expect(frame.food.y).toBeLessThan(SNAKE_ROWS);
    expect(
      frame.segments.some((seg) => seg.x === frame.food.x && seg.y === frame.food.y),
    ).toBe(false);

    expect(events.some((e) => e.kind === 'start')).toBe(true);
    expect(events.some((e) => e.kind === 'cue' && e.cue === 'start')).toBe(true);
    expect(events.some((e) => e.kind === 'hud')).toBe(true);
  });

  it('moves smoothly on tick, rejects 180-degree reversals, and buffers 2 turns cleanly', () => {
    const { engine, events } = createStartedEngine();
    events.length = 0;

    engine.tick(72.5);
    const midFrame = engine.getRenderFrame();
    expect(midFrame.stepProgress).toBeCloseTo(0.5, 2);
    expect(midFrame.segments[0]).toEqual({ x: 9, y: 9 });
    expect(events.filter((e) => e.kind === 'hud').length).toBe(0);

    engine.setDirection('left');
    engine.stepNow();
    expect(engine.getRenderFrame().direction).toBe('right');
    expect(engine.getRenderFrame().segments[0]).toEqual({ x: 10, y: 9 });

    engine.setDirection('up');
    engine.setDirection('up');
    engine.setDirection('down');
    engine.setDirection('left');

    engine.stepNow();
    expect(engine.getRenderFrame().direction).toBe('up');
    expect(engine.getRenderFrame().segments[0]).toEqual({ x: 10, y: 8 });
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });

    engine.stepNow();
    expect(engine.getRenderFrame().direction).toBe('left');
    expect(engine.getRenderFrame().segments[0]).toEqual({ x: 9, y: 8 });
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });
  });

  it('grows snake, awards score, and levels up after 4 apples', () => {
    const { engine, events } = createStartedEngine({
      rng: createSequenceRng([0.05, 0.25, 0.5, 0.75, 0.9]),
    });

    for (let appleIndex = 0; appleIndex < APPLES_PER_LEVEL; appleIndex += 1) {
      const targetFood = engine.getRenderFrame().food;
      navigateToPoint(engine, targetFood);
      const hud = engine.getHudSnapshot();
      expect(hud.stats.apples).toBe(appleIndex + 1);
      expect(hud.stats.length).toBe(3 + appleIndex + 1);
      expect(hud.stats.score).toBeGreaterThan(0);
    }

    const finalHud = engine.getHudSnapshot();
    expect(finalHud.stats.apples).toBe(APPLES_PER_LEVEL);
    expect(finalHud.stats.level).toBe(2);
    expect(finalHud.stats.applesIntoLevel).toBe(0);
    expect(finalHud.stats.stepIntervalMs).toBe(getSnakeStepIntervalMs(2));

    const eatEvents = events.filter((e) => e.kind === 'eat');
    expect(eatEvents.length).toBe(APPLES_PER_LEVEL);
    expect(eatEvents[APPLES_PER_LEVEL - 1]?.levelUp).toBe(true);
    expect(events.some((e) => e.kind === 'cue' && e.cue === 'clear')).toBe(true);
    expect(events.some((e) => e.kind === 'cue' && e.cue === 'levelUp')).toBe(true);
  });

  it('allows stepping onto the vacating tail cell when not eating', () => {
    const { engine } = createStartedEngine({ rng: createZeroRng() });
    const firstFood = engine.getRenderFrame().food;
    navigateToPoint(engine, firstFood);

    expect(engine.getRenderFrame().segments.length).toBe(4);
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });

    navigateToPoint(engine, { x: 8, y: 8 });
    const setupFrame = engine.getRenderFrame();
    if (setupFrame.direction === 'left') {
      engine.setDirection('up');
      engine.stepNow();
    }
    engine.setDirection('right');
    engine.stepNow();
    engine.setDirection('down');
    engine.stepNow();
    engine.setDirection('left');
    engine.stepNow();

    const beforeTailStep = engine.getRenderFrame();
    const head = beforeTailStep.segments[0];
    const tail = beforeTailStep.segments[beforeTailStep.segments.length - 1];
    expect(head).toBeDefined();
    expect(tail).toBeDefined();
    expect(head?.x).toBe(tail?.x);
    expect(head?.y).toBe((tail?.y ?? 0) + 1);

    engine.setDirection('up');
    engine.stepNow();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });
    expect(engine.getRenderFrame().segments[0]).toEqual(tail);
  });

  it('triggers gameover on wall collision with accurate isNewRecord flag', () => {
    const { engine: noRecordEngine, events: noRecordEvents } = createStartedEngine({
      initialBestScore: 100,
    });
    for (let i = 0; i < SNAKE_COLS; i += 1) {
      noRecordEngine.stepNow();
    }
    expect(noRecordEngine.getHudSnapshot().phase).toEqual({
      kind: 'gameover',
      isNewRecord: false,
    });
    expect(
      noRecordEvents.some((e) => e.kind === 'gameOver' && e.isNewRecord === false),
    ).toBe(true);

    const { engine: recordEngine, events: recordEvents } = createStartedEngine({
      initialBestScore: 5,
    });
    const food = recordEngine.getRenderFrame().food;
    navigateToPoint(recordEngine, food);
    expect(recordEngine.getHudSnapshot().stats.score).toBeGreaterThan(5);

    for (let i = 0; i < SNAKE_COLS + 2; i += 1) {
      if (recordEngine.getHudSnapshot().phase.kind === 'gameover') {
        break;
      }
      recordEngine.stepNow();
    }

    expect(recordEngine.getHudSnapshot().phase).toEqual({
      kind: 'gameover',
      isNewRecord: true,
    });
    expect(
      recordEvents.some((e) => e.kind === 'gameOver' && e.isNewRecord === true),
    ).toBe(true);
  });

  it('triggers gameover on self-collision', () => {
    const { engine } = createStartedEngine({
      rng: createSequenceRng([0.0, 0.01, 0.02, 0.03]),
    });

    for (let i = 0; i < 3; i += 1) {
      navigateToPoint(engine, engine.getRenderFrame().food);
    }
    expect(engine.getRenderFrame().segments.length).toBeGreaterThanOrEqual(6);

    navigateToPoint(engine, { x: 9, y: 9 });
    engine.setDirection('right');
    engine.stepNow();
    engine.setDirection('down');
    engine.stepNow();
    engine.setDirection('left');
    engine.stepNow();
    engine.setDirection('up');
    engine.stepNow();

    expect(engine.getHudSnapshot().phase.kind).toBe('gameover');
  });

  it('supports pause, resume, togglePause, and restart confirmation flows', () => {
    const engine = new SnakeEngine({ rng: createZeroRng() });
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'menu' });

    engine.requestRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });

    engine.pause();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'paused' });
    const pausedHead = engine.getRenderFrame().segments[0];
    engine.tick(500);
    expect(engine.getRenderFrame().segments[0]).toEqual(pausedHead);

    engine.resume();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });

    engine.togglePause();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'paused' });

    engine.requestRestart();
    expect(engine.getHudSnapshot().phase).toEqual({
      kind: 'confirm_restart',
      returnTo: 'paused',
    });

    engine.cancelRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'paused' });

    engine.resume();
    engine.stepNow();
    engine.requestRestart();
    expect(engine.getHudSnapshot().phase).toEqual({
      kind: 'confirm_restart',
      returnTo: 'playing',
    });

    engine.confirmRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });
    expect(engine.getRenderFrame().segments[0]).toEqual({ x: 9, y: 9 });
  });
});

describe('snakeAiPlanner', () => {
  it('avoids dead-end pockets even when food is closer inside the trap', () => {
    const trapBody = [
      { x: 3, y: 2 },
      { x: 3, y: 3 },
      { x: 3, y: 4 },
      { x: 2, y: 4 },
      { x: 1, y: 4 },
      { x: 0, y: 4 },
      { x: 0, y: 3 },
      { x: 0, y: 2 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
      { x: 4, y: 0 },
    ];
    const frame: SnakeRenderFrame = {
      segments: trapBody,
      previousSegments: trapBody,
      food: { x: 1, y: 3 },
      direction: 'up',
      stepProgress: 0,
      phase: 'playing',
      stepId: 10,
    };

    const options = evaluateSnakeOptions(frame);
    const leftIntoPocket = options.find((opt) => opt.direction === 'left');
    const upOutside = options.find((opt) => opt.direction === 'up');

    expect(leftIntoPocket).toBeDefined();
    expect(upOutside).toBeDefined();
    expect(leftIntoPocket?.reachableCells).toBeLessThan(trapBody.length);
    expect(leftIntoPocket?.canReachTail).toBe(false);
    expect(upOutside?.reachableCells).toBeGreaterThan(200);
    expect(options[0]?.direction).not.toBe('left');
  });

  it('prefers eating adjacent food safely and computes preview path & ASCII board', () => {
    const segments = [
      { x: 9, y: 9 },
      { x: 8, y: 9 },
      { x: 7, y: 9 },
    ];
    const frame: SnakeRenderFrame = {
      segments,
      previousSegments: segments,
      food: { x: 10, y: 9 },
      direction: 'right',
      stepProgress: 0,
      phase: 'playing',
      stepId: 1,
    };

    const options = evaluateSnakeOptions(frame);
    expect(options[0]?.direction).toBe('right');
    expect(options[0]?.eatsFood).toBe(true);
    expect(options[0]?.description).toContain('Come maçã!');

    const local = decideSnakeLocally(options);
    expect(local.moveId).toBe(options[0]?.id);
    expect(local.goal).toBe('clear');
    expect(local.metrics.confidence).toBeGreaterThan(0.5);
    expect(local.metrics.dangerProbability).not.toBeNull();

    const preview = computePreviewPath(frame, 'right');
    expect(preview).toEqual([{ x: 10, y: 9 }]);

    const ascii = formatSnakeBoardAscii(frame);
    expect(ascii).toContain('Head:(9,9)');
    expect(ascii).toContain('ToH*');
  });
});

describe('SnakeAiController', () => {
  it('plans multi-step routes to the apple and reanchors cleanly after real-time drift', () => {
    const segments = [
      { x: 5, y: 9 },
      { x: 4, y: 9 },
      { x: 3, y: 9 },
    ];
    const frame: SnakeRenderFrame = {
      segments,
      previousSegments: segments,
      food: { x: 9, y: 12 },
      direction: 'right',
      stepProgress: 0,
      phase: 'playing',
      stepId: 1,
    };

    const routes = planSnakeRoutes(frame);
    expect(routes.length).toBeGreaterThanOrEqual(2);
    const bestRoute = routes[0];
    expect(bestRoute).toBeDefined();
    expect(bestRoute?.eatsFood).toBe(true);
    expect(bestRoute?.steps).toBe(7);
    expect(bestRoute?.targetCell).toEqual({ x: 9, y: 12 });

    const driftedSegments = [
      { x: 7, y: 9 },
      { x: 6, y: 9 },
      { x: 5, y: 9 },
    ];
    const driftedFrame: SnakeRenderFrame = {
      ...frame,
      segments: driftedSegments,
      previousSegments: driftedSegments,
      stepId: 3,
    };

    const turningRoute = {
      ...bestRoute!,
      directions: ['right', 'right', 'down'] as const,
      path: [{ x: 6, y: 9 }, { x: 7, y: 9 }, { x: 7, y: 10 }],
    };
    expect(reanchorSnakeRoute(driftedFrame, turningRoute)?.directions).toEqual(['down']);

    const reanchored = reanchorSnakeRoute(driftedFrame, bestRoute!);
    expect(reanchored).not.toBeNull();
    expect(reanchored?.directions.length).toBe(5);
    expect(reanchored?.path[reanchored.path.length - 1]).toEqual({ x: 9, y: 12 });
  });

  it('executes a full multi-step route per AI decision to eat apples with zero stale turns', () => {
    const engine = new SnakeEngine({ rng: createZeroRng() });
    let lastTarget: SnakeAiTarget | null = null;
    const controller = new SnakeAiController({
      engine,
      initialConfig: { provider: 'local', enabled: false },
      onTargetChange: (target) => {
        lastTarget = target;
      },
    });

    controller.triggerSingleMove();
    const afterSingle = controller.getSnapshot();
    expect(afterSingle.completedMoves).toBe(1);
    expect(afterSingle.staleTurns).toBe(0);
    expect(afterSingle.logs.length).toBe(1);
    expect(afterSingle.logs[0]?.badgeLabel).toBeDefined();
    expect(afterSingle.logs[0]?.badgeColor).toBeDefined();
    expect(afterSingle.logs[0]?.metaChips?.length).toBeGreaterThan(0);
    expect(afterSingle.logs[0]?.actionLabels?.length).toBeGreaterThan(1);
    expect(afterSingle.logs[0]?.metrics?.topProbabilities.length).toBeGreaterThan(0);
    expect(lastTarget).not.toBeNull();

    controller.setConfig({ enabled: true });
    for (let i = 0; i < 40; i += 1) {
      engine.tick(150);
      controller.update(150);
    }

    const finalSnapshot = controller.getSnapshot();
    const applesEaten = engine.getHudSnapshot().stats.apples;
    expect(applesEaten).toBeGreaterThanOrEqual(2);
    expect(finalSnapshot.completedMoves).toBeGreaterThanOrEqual(2);
    expect(finalSnapshot.completedMoves).toBeLessThanOrEqual(applesEaten + 2);
    expect(finalSnapshot.staleTurns).toBe(0);

    controller.dispose();
  });

  it('does not re-plan duplicate routes across 60fps frames before a committed step executes', () => {
    const engine = new SnakeEngine({ rng: createSequenceRng([0.35, 0.72, 0.18, 0.84, 0.51]) });
    const controller = new SnakeAiController({
      engine,
      initialConfig: { provider: 'local', enabled: true },
    });
    engine.start();

    for (let frame = 0; frame < 300; frame += 1) {
      engine.tick(16);
      controller.update(16);
    }

    const snap = controller.getSnapshot();
    const applesEaten = engine.getHudSnapshot().stats.apples;
    expect(applesEaten).toBeGreaterThanOrEqual(2);
    expect(snap.completedMoves).toBeLessThanOrEqual(applesEaten + 1);
    expect(snap.staleTurns).toBe(0);

    controller.dispose();
  });

  it('shuffles all snake routes without truncation in blind mode and disables replanning when allowReplan is false', () => {
    let state = 1337;
    const lcgRng = (): number => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };

    const segments = [
      { x: 5, y: 9 },
      { x: 4, y: 9 },
      { x: 3, y: 9 },
    ];
    const frame: SnakeRenderFrame = {
      segments,
      previousSegments: segments,
      food: { x: 9, y: 12 },
      direction: 'right',
      stepProgress: 0,
      phase: 'playing',
      stepId: 1,
    };

    const heuristicRoutes = planSnakeRoutes(frame);
    const blindRoutes = planSnakeRoutes(frame, { mode: 'blind', rng: lcgRng });

    expect(blindRoutes.length).toBeGreaterThanOrEqual(heuristicRoutes.length);
    expect(blindRoutes.map((r) => r.id)).toEqual(
      Array.from({ length: blindRoutes.length }, (_, idx) => idx + 1),
    );
    const blindDirKeys = new Set(blindRoutes.map((r) => r.directions.join(',')));
    for (const route of heuristicRoutes) {
      expect(blindDirKeys.has(route.directions.join(','))).toBe(true);
    }

    const driftedSegments = [
      { x: 7, y: 9 },
      { x: 6, y: 9 },
      { x: 5, y: 9 },
    ];
    const driftedFrame: SnakeRenderFrame = {
      ...frame,
      segments: driftedSegments,
      previousSegments: driftedSegments,
      stepId: 3,
    };

    const impossibleRoute = {
      ...heuristicRoutes[0]!,
      directions: ['left', 'up'] as const,
      path: [
        { x: 4, y: 9 },
        { x: 4, y: 8 },
      ],
    };

    expect(reanchorSnakeRoute(driftedFrame, impossibleRoute, { allowReplan: false })).toBeNull();
    expect(reanchorSnakeRoute(driftedFrame, impossibleRoute)).not.toBeNull();
  });
});
