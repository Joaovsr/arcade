import { afterEach, describe, expect, it, vi } from 'vitest';
import { BreakoutAiController } from '../BreakoutAiController';
import { BreakoutEngine } from '../BreakoutEngine';
import {
  formatBreakoutStateSummary,
  planBreakoutVolleys,
  predictBallIntercept,
} from '../breakoutAiPlanner';
import {
  INITIAL_LIVES,
  PADDLE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type BreakoutAiTarget,
  type BreakoutEvent,
} from '../types';

function createFixedRng(value = 0.5): () => number {
  return () => value;
}

describe('BreakoutEngine', () => {
  it('starts docked on the paddle, launches cleanly, and clamps paddle within walls', () => {
    const engine = new BreakoutEngine({ rng: createFixedRng(0.5) });
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'menu' });

    engine.start();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });
    expect(engine.getHudSnapshot().ballDocked).toBe(true);
    expect(engine.getHudSnapshot().stats.lives).toBe(INITIAL_LIVES);

    engine.setPaddlePositionImmediate(-100);
    const leftFrame = engine.getRenderFrame();
    expect(leftFrame.paddle.x).toBe(leftFrame.paddle.width / 2);
    expect(leftFrame.ball.x).toBe(leftFrame.paddle.x);

    engine.setPaddlePositionImmediate(WORLD_WIDTH + 200);
    const rightFrame = engine.getRenderFrame();
    expect(rightFrame.paddle.x).toBe(WORLD_WIDTH - rightFrame.paddle.width / 2);

    const launched = engine.launchBall(0.25);
    expect(launched).toBe(true);
    expect(engine.getHudSnapshot().ballDocked).toBe(false);
    expect(engine.getRenderFrame().ball.vy).toBeLessThan(0);
  });

  it('breaks bricks, increments score and combo, and bounces back down', () => {
    const events: BreakoutEvent[] = [];
    const engine = new BreakoutEngine({ rng: createFixedRng(0.5) });
    engine.subscribe((e) => events.push(e));
    engine.start();
    engine.launchBall(0.15);

    const initialBricks = engine.getRenderFrame().bricks.length;
    for (let i = 0; i < 180; i += 1) {
      engine.tick(16);
      if (engine.getRenderFrame().bricks.length < initialBricks) {
        break;
      }
    }

    const snap = engine.getHudSnapshot();
    expect(snap.stats.bricksBroken).toBeGreaterThanOrEqual(1);
    expect(snap.stats.score).toBeGreaterThan(0);
    expect(events.some((e) => e.kind === 'brickHit' && e.destroyed)).toBe(true);
  });

  it('loses lives when ball falls below the floor and triggers gameover after last life', () => {
    const events: BreakoutEvent[] = [];
    const engine = new BreakoutEngine({ initialBestScore: 0, rng: createFixedRng(0.5) });
    engine.subscribe((e) => events.push(e));
    engine.start();

    for (let attempt = 0; attempt < INITIAL_LIVES; attempt += 1) {
      engine.setPaddlePositionImmediate(WORLD_WIDTH / 2);
      engine.launchBall(0.22);
      engine.setPaddlePositionImmediate(0);
      for (let i = 0; i < 600; i += 1) {
        engine.tick(16);
        if (engine.getHudSnapshot().ballDocked || engine.getHudSnapshot().phase.kind === 'gameover') {
          break;
        }
      }
    }

    expect(engine.getHudSnapshot().stats.lives).toBe(0);
    expect(engine.getHudSnapshot().phase.kind).toBe('gameover');
    expect(events.some((e) => e.kind === 'gameOver')).toBe(true);
  });

  it('supports pause, resume, togglePause, and restart confirmation flows', () => {
    const engine = new BreakoutEngine({ rng: createFixedRng(0.5) });
    engine.start();
    engine.launchBall(0.2);
    engine.tick(32);

    const beforePause = engine.getRenderFrame().ball;
    engine.pause();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'paused' });
    engine.tick(200);
    expect(engine.getRenderFrame().ball).toEqual(beforePause);

    engine.togglePause();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });

    engine.requestRestart();
    expect(engine.getHudSnapshot().phase).toEqual({
      kind: 'confirm_restart',
      returnTo: 'playing',
    });

    engine.cancelRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });

    engine.requestRestart();
    engine.confirmRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });
    expect(engine.getHudSnapshot().ballDocked).toBe(true);
  });
});

describe('Breakout AI planner and controller', () => {
  it('predicts deterministic wall-reflected intercept and generates aim plans', () => {
    const engine = new BreakoutEngine({ rng: createFixedRng(0.5) });
    engine.start();
    engine.launchBall(0.35);

    for (let i = 0; i < 200; i += 1) {
      engine.tick(16);
      if (engine.getRenderFrame().ball.vy > 0) {
        break;
      }
    }

    const frame = engine.getRenderFrame();
    expect(frame.ball.vy).toBeGreaterThan(0);

    const intercept = predictBallIntercept(frame);
    expect(intercept.interceptX).toBeGreaterThanOrEqual(frame.ball.radius);
    expect(intercept.interceptX).toBeLessThanOrEqual(WORLD_WIDTH - frame.ball.radius);
    expect(intercept.incomingPath.length).toBeGreaterThanOrEqual(2);
    expect(intercept.incomingPath[intercept.incomingPath.length - 1]?.y).toBeCloseTo(
      PADDLE_Y - frame.ball.radius,
      1,
    );

    const plans = planBreakoutVolleys(frame);
    expect(plans.length).toBeGreaterThanOrEqual(2);
    expect(plans[0]?.pathPoints.length).toBeGreaterThanOrEqual(3);

    const summary = formatBreakoutStateSummary(frame);
    expect(summary).toContain('Level:1');
    expect(summary).toContain('InterceptX:');
  });

  it('traces sharp rebounds through a clear lane all the way to the ceiling', () => {
    const engine = new BreakoutEngine();
    engine.start();
    const frame = engine.getRenderFrame();
    const plans = planBreakoutVolleys({ ...frame, bricks: [] });
    expect(plans.find((plan) => plan.strategy === 'sharp_left')?.reachesTopGap).toBe(true);
    expect(plans.find((plan) => plan.strategy === 'sharp_right')?.reachesTopGap).toBe(true);
  });

  it('plays multiple volleys in local mode, breaking bricks with 1 decision per volley', () => {
    const engine = new BreakoutEngine({ rng: createFixedRng(0.42) });
    let lastTarget: BreakoutAiTarget | null = null;
    const controller = new BreakoutAiController({
      engine,
      initialConfig: { provider: 'local', enabled: true },
      onTargetChange: (target) => {
        if (target !== null) {
          lastTarget = target;
        }
      },
    });

    engine.start();
    for (let i = 0; i < 550; i += 1) {
      engine.tick(16);
      controller.update(16);
      if (engine.getHudSnapshot().phase.kind === 'gameover') {
        break;
      }
    }

    const snap = controller.getSnapshot();
    const hud = engine.getHudSnapshot();

    expect(hud.phase.kind).toBe('playing');
    expect(hud.stats.lives).toBe(INITIAL_LIVES);
    expect(hud.stats.bricksBroken).toBeGreaterThanOrEqual(3);
    expect(snap.completedMoves).toBeGreaterThanOrEqual(1);
    expect(snap.completedMoves).toBeLessThanOrEqual(12);
    expect(snap.staleTurns).toBe(0);
    expect(snap.logs[0]?.metaChips?.length).toBeGreaterThan(0);
    expect(snap.logs[0]?.actionLabels?.length).toBeGreaterThan(0);
    expect(lastTarget).not.toBeNull();
    expect(WORLD_HEIGHT).toBeGreaterThan(PADDLE_Y);

    controller.dispose();
  });

  it('shuffles breakout plans in blind mode and includes column ruler in state summary', () => {
    const engine = new BreakoutEngine({ rng: createFixedRng(0.5) });
    engine.start();
    engine.launchBall(0.28);

    for (let i = 0; i < 200; i += 1) {
      engine.tick(16);
      if (engine.getRenderFrame().ball.vy > 0) {
        break;
      }
    }

    const frame = engine.getRenderFrame();
    let state = 4242;
    const lcgRng = (): number => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };

    const heuristicPlans = planBreakoutVolleys(frame);
    const blindPlans = planBreakoutVolleys(frame, { mode: 'blind', rng: lcgRng });

    expect(blindPlans.length).toBe(heuristicPlans.length);
    expect(blindPlans.map((p) => p.id)).toEqual(
      Array.from({ length: blindPlans.length }, (_, idx) => idx + 1),
    );
    expect(new Set(blindPlans.map((p) => p.strategy))).toEqual(
      new Set(heuristicPlans.map((p) => p.strategy)),
    );

    const summary = formatBreakoutStateSummary(frame);
    expect(summary).toContain('0 1 2 3 4 5 6 7 8 9');
    expect(summary).toContain('R1:');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends neutral options without safety-net catch, parses SSE/decision metrics, and loads LM Studio modelDetails', async () => {
    const encoder = new TextEncoder();
    let capturedBody: Record<string, unknown> | null = null;
    let releaseStream: () => void = () => {};
    const streamGate = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.startsWith('/api/ai/lmstudio/models')) {
        return new Response(
          JSON.stringify({
            online: true,
            models: ['laya', 'qwen-7b'],
            modelDetails: [
              { id: 'laya', type: 'decision', state: 'loaded' },
              { id: 'qwen-7b', type: 'llm', state: 'not-loaded' },
            ],
            preferredModel: 'laya',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === '/api/ai/lmstudio/decide') {
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        const stream = new ReadableStream<Uint8Array>({
          async start(streamController) {
            await streamGate;
            const payload = [
              'event: reasoning\ndata: {"delta":"Comparando trajetórias."}\n\n',
              'event: delta\ndata: {"delta":"{\\"analysis\\":\\"Opção 1 acerta tijolo.\\",\\"goal\\":\\"clear\\",\\"moveId\\":1,\\"reason\\":\\"Acerta tijolo superior.\\"}"}\n\n',
              'event: usage\ndata: {"input":120,"output":24}\n\n',
              'event: done\ndata: {"text":"{\\"analysis\\":\\"Opção 1 acerta tijolo.\\",\\"goal\\":\\"clear\\",\\"moveId\\":1,\\"reason\\":\\"Acerta tijolo superior.\\"}","usage":{"input":120,"output":24},"model":"laya","metrics":{"confidence":0.87,"dangerProbability":0.12,"cachedTokens":64,"topProbabilities":[{"moveId":1,"label":"Opção 1","probability":0.87}]}}\n\n',
            ].join('');
            streamController.enqueue(encoder.encode(payload));
            streamController.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return new Response(JSON.stringify({ error: 'unexpected url' }), { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const engine = new BreakoutEngine({ rng: createFixedRng(0.5) });
    const controller = new BreakoutAiController({
      engine,
      initialConfig: {
        provider: 'lmstudio',
        enabled: true,
        realTimeGravity: true,
      },
    });

    await controller.refreshLmStudioModels();
    expect(controller.getSnapshot().lmStudioOnline).toBe(true);
    expect(controller.getSnapshot().lmStudioModelDetails).toEqual([
      { id: 'laya', type: 'decision', state: 'loaded' },
      { id: 'qwen-7b', type: 'llm', state: 'not-loaded' },
    ]);
    expect(controller.getSnapshot().config.lmStudioModel).toBe('laya');

    engine.start();
    engine.launchBall(0.32);
    for (let i = 0; i < 200; i += 1) {
      engine.tick(16);
      if (engine.getRenderFrame().ball.vy > 0) {
        break;
      }
    }

    const paddleXBeforeThink = engine.getRenderFrame().paddle.x;
    controller.update(16);
    expect(controller.getSnapshot().status).toBe('thinking');

    // Advance engine while LLM is still thinking: non-local mode must NOT secretly move the paddle
    engine.tick(16);
    controller.update(16);
    engine.tick(16);
    expect(engine.getRenderFrame().paddle.x).toBe(paddleXBeforeThink);

    expect(capturedBody).not.toBeNull();
    const sentOptions = (capturedBody as { options?: { label: string; description: string }[] } | null)?.options ?? [];
    expect(sentOptions.length).toBeGreaterThanOrEqual(2);
    for (const opt of sentOptions) {
      expect(opt.label).toMatch(/^Opção \d+$/);
      expect(opt.description).toContain('raqueteX=');
      expect(opt.description).toContain('impacto=');
      expect(opt.description).not.toMatch(/Centro seguro|margem=|quebra tijolo|abre túnel/);
    }

    releaseStream();
    await vi.waitFor(() => {
      expect(controller.getSnapshot().logs[0]?.status).toBe('done');
    });

    const latestLog = controller.getSnapshot().logs[0];
    expect(latestLog?.model).toBe('laya');
    expect(latestLog?.decision?.moveId).toBe(1);
    expect(latestLog?.metrics?.confidence).toBeCloseTo(0.87, 2);
    expect(controller.getSnapshot().totalTokens).toEqual({ input: 120, output: 24 });

    controller.dispose();
  });

  it('marks turn as error instead of silently falling back when LLM returns invalid JSON', async () => {
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(
            encoder.encode('event: done\ndata: {"text":"not-valid-json","model":"qwen-7b"}\n\n'),
          );
          streamController.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    vi.stubGlobal('fetch', fetchMock);

    const engine = new BreakoutEngine({ rng: createFixedRng(0.5) });
    const controller = new BreakoutAiController({
      engine,
      initialConfig: { provider: 'responses', enabled: true },
    });

    engine.start();
    engine.launchBall(0.3);
    for (let i = 0; i < 200; i += 1) {
      engine.tick(16);
      if (engine.getRenderFrame().ball.vy > 0) {
        break;
      }
    }

    controller.update(16);

    await vi.waitFor(() => {
      expect(controller.getSnapshot().status).toBe('error');
    });
    expect(controller.getSnapshot().completedMoves).toBe(0);
    expect(controller.getSnapshot().logs[0]?.status).toBe('error');

    controller.dispose();
  });

  it('removes cancelled thinking logs on pause and resets telemetry on clearLogs', async () => {
    const fetchMock = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const engine = new BreakoutEngine({ rng: createFixedRng(0.5) });
    const controller = new BreakoutAiController({
      engine,
      initialConfig: { provider: 'responses', enabled: true },
    });

    engine.start();
    engine.launchBall(0.3);
    for (let i = 0; i < 200; i += 1) {
      engine.tick(16);
      if (engine.getRenderFrame().ball.vy > 0) {
        break;
      }
    }

    controller.update(16);
    expect(controller.getSnapshot().logs).toHaveLength(1);
    expect(controller.getSnapshot().logs[0]?.status).toBe('thinking');

    engine.pause();
    controller.update(16);
    expect(controller.getSnapshot().logs).toHaveLength(0);
    expect(controller.getSnapshot().status).toBe('idle');

    controller.setConfig({ provider: 'local', enabled: true });
    engine.resume();
    for (let i = 0; i < 200; i += 1) {
      engine.tick(16);
      controller.update(16);
      if (controller.getSnapshot().completedMoves >= 1) {
        break;
      }
    }
    expect(controller.getSnapshot().completedMoves).toBeGreaterThanOrEqual(1);

    controller.clearLogs();
    const cleared = controller.getSnapshot();
    expect(cleared.logs).toHaveLength(0);
    expect(cleared.completedMoves).toBe(0);
    expect(cleared.staleTurns).toBe(0);
    expect(cleared.avgLatencyMs).toBeNull();
    expect(cleared.totalTokens).toEqual({ input: 0, output: 0 });

    controller.dispose();
  });

  it('accounts for descending brick side collisions in predictBallIntercept', () => {
    const engine = new BreakoutEngine({ rng: createFixedRng(0.5) });
    engine.start();
    const baseFrame = engine.getRenderFrame();
    const singleBrick = {
      id: 99,
      row: 3,
      col: 4,
      x: 200,
      y: 260,
      width: 40,
      height: 20,
      hp: 1,
      maxHp: 1,
      color: '#34D399',
      points: 30,
    };

    const descendingIntoBrick = {
      ...baseFrame,
      bricks: [singleBrick],
      ball: {
        ...baseFrame.ball,
        x: 180,
        y: 250,
        vx: 200,
        vy: 200,
        docked: false,
      },
    };

    const withoutBrick = predictBallIntercept({ ...descendingIntoBrick, bricks: [] });
    const withBrick = predictBallIntercept(descendingIntoBrick);

    expect(withBrick.interceptX).not.toBeCloseTo(withoutBrick.interceptX, 0);
  });
});
