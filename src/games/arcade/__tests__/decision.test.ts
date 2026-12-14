import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_AI_CONFIG } from '../../../ai/types';
import { decide } from '../decision';
import { Rally } from '../Rally';
import { Fusion } from '../Fusion';
import { Orbit } from '../Orbit';

afterEach(() => vi.unstubAllGlobals());

for (const [provider, endpoint] of [
  ['decisions', '/api/ai/decisions'],
  ['gemini', '/api/ai/gemini/decisions'],
  ['responses', '/api/ai/decide'],
  ['lmstudio', '/api/ai/lmstudio/decide'],
] as const) {
  it(`applies the option selected by ${provider} in all three games`, async () => {
    const decision = { moveId: 1, goal: 'clear', reason: 'Teste' };
    const data = JSON.stringify({ decision, usage: { input: 8, output: 2 } });
    const request = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(endpoint);
      expect(init.signal).toBeInstanceOf(AbortSignal);
      return new Response(endpoint.endsWith('decisions') ? data : `event: done\ndata: ${data}\n\n`);
    });
    vi.stubGlobal('fetch', request);
    for (const game of [new Rally(), new Fusion(() => 0), new Orbit()]) {
      const choices = game.choices();
      const config = { ...DEFAULT_AI_CONFIG, provider };
      const result = await decide(game, choices, config, new AbortController().signal);
      const body = JSON.parse(String(request.mock.lastCall?.[1].body));
      expect(body.gameId).toBe(game.id);
      expect(body.options[1]).toEqual({ id: 1, label: choices[1]!.label, description: choices[1]!.description });
      expect(result.choice.target).toBe(choices[1]!.target);
      expect(result.usage).toEqual({ input: 8, output: 2 });
    }
  });
}

it('rejects unknown moves and keeps local decisions offline', async () => {
  const game = new Rally();
  const request = vi.fn(async () => Response.json({ decision: { moveId: 500 } }));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  const choices = game.choices();
  const local = await decide(game, choices, { ...DEFAULT_AI_CONFIG, provider: 'local' }, signal);
  expect(local.choice.merit).toBe(Math.max(...choices.map(c => c.merit)));
  expect(request).not.toHaveBeenCalled();
  await expect(decide(game, choices, DEFAULT_AI_CONFIG, signal)).rejects.toThrow('inválida');
});
