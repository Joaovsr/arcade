import { afterEach, expect, it, vi } from 'vitest';
import { TetrisEngine } from '../../engine/TetrisEngine';
import { BreakoutAiController } from '../../games/breakout/BreakoutAiController';
import { BreakoutEngine } from '../../games/breakout/BreakoutEngine';
import { SnakeAiController } from '../../games/snake/SnakeAiController';
import { SnakeEngine } from '../../games/snake/SnakeEngine';
import { AiController } from '../AiController';

afterEach(() => vi.unstubAllGlobals());

it('executes the local Tetris decision immediately and retains its metrics', () => {
  const engine = new TetrisEngine({ rng: () => 0.25 });
  const ai = new AiController({ engine, initialConfig: { provider: 'local' } });
  ai.triggerSingleMove();
  const entry = ai.getSnapshot().logs[0]!;
  expect(entry.decision).not.toBeNull();
  expect(entry.decision?.moveId).toBe(entry.chosenMove?.id);
  expect(entry.metrics?.topProbabilities.length).toBeGreaterThan(0);
  for (let i = 0; i < 60; i++) ai.update(16);
  expect(engine.getHudSnapshot().stats.piecesPlaced).toBe(1);
  ai.dispose();
});

for (const provider of ['decisions', 'gemini', 'responses', 'lmstudio'] as const) {
  it(`holds each game until ${provider} answers, then applies the selected move`, async () => {
    const decision = { moveId: 1, goal: 'stack', reason: 'Teste' };
    const event = JSON.stringify({ text: JSON.stringify(decision) });
    const request = vi.fn(async () =>
      provider === 'decisions' || provider === 'gemini'
        ? new Response(JSON.stringify({ decision }))
        : new Response(`event: done\ndata: ${event}\n\n`, {
            headers: { 'Content-Type': 'text/event-stream' },
          }),
    );
    vi.stubGlobal('fetch', request);
    const initialConfig = { enabled: true, provider };
    const rng = () => 0.25;
    const snake = new SnakeEngine({ rng });
    const breakout = new BreakoutEngine({ rng });
    const tetris = new TetrisEngine({ rng });
    const games = [
      [snake, new SnakeAiController({ engine: snake, initialConfig })],
      [breakout, new BreakoutAiController({ engine: breakout, initialConfig })],
      [tetris, new AiController({ engine: tetris, initialConfig })],
    ] as const;

    for (const [engine, ai] of games) {
      engine.start();
      for (let i = 0; i < 250 && ai.getSnapshot().status !== 'thinking'; i++) {
        ai.update(16);
        engine.tick(16);
      }
      expect(ai.getSnapshot().status).toBe('thinking');
      const before = engine.getRenderFrame();
      // Simulate two seconds before yielding to the response microtask.
      for (let i = 0; i < 125; i++) {
        ai.update(16);
        engine.tick(16);
      }
      expect(engine.getRenderFrame()).toEqual(before);
    }
    expect(request).toHaveBeenCalledTimes(3);
    await vi.waitFor(() => {
      for (const [, ai] of games) expect(ai.getSnapshot().logs[0]?.decision).toEqual(decision);
    });
    for (const [engine, ai] of games) {
      const before = engine.getRenderFrame();
      ai.update(16);
      engine.tick(16);
      expect(engine.getRenderFrame()).not.toEqual(before);
      expect(ai.getSnapshot().staleTurns).toBe(0);
      ai.dispose();
    }
  });
}
