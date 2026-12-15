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

function event(name: string, data: unknown) {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

it.each(['responses', 'lmstudio'] as const)('acts once before %s finishes and keeps the original move in the log', async provider => {
  const game = new Orbit();
  const choices = game.choices();
  const early = vi.fn();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
  vi.stubGlobal('fetch', async () => new Response(body));
  const request = decide(game, choices, { ...DEFAULT_AI_CONFIG, provider }, new AbortController().signal, undefined, early);
  const encode = new TextEncoder();
  stream.enqueue(encode.encode(event('delta', { delta: '{"moveId":0' }) + event('delta', { delta: ',' })));
  await vi.waitFor(() => expect(early).toHaveBeenCalledWith(choices[0]));
  const usage = { input: 8, output: 2 };
  stream.enqueue(encode.encode(event('delta', { delta: '"reason":"ok"}' }) +
    event('done', { decision: { moveId: 1, reason: 'Outra jogada' }, usage, metrics: { confidence: 0.75 } })));
  stream.close();
  const result = await request;
  expect(early).toHaveBeenCalledTimes(1);
  expect(result.choice).toEqual(choices[0]);
  expect(result.decision.moveId).toBe(0);
  expect(result.decision.reason).not.toBe('Outra jogada');
  expect(result.usage).toEqual(usage);
  expect(result.metrics?.confidence).toBe(0.75);
});

it('does not commit the valid prefix of an out-of-range index', async () => {
  const game = new Rally();
  const early = vi.fn();
  const body = event('delta', { delta: '{"moveId":1' }) + event('delta', { delta: '99}' }) +
    event('done', { decision: { moveId: 199 } });
  vi.stubGlobal('fetch', async () => new Response(body));
  const config = { ...DEFAULT_AI_CONFIG, provider: 'responses' as const };
  await expect(decide(game, game.choices(), config, new AbortController().signal, undefined, early))
    .rejects.toThrow('inválida');
  expect(early).not.toHaveBeenCalled();
});
