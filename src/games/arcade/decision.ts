import { DECISIONS_MODEL, GEMINI_DECISIONS_MODEL, type AiConfig, type AiDecisionMetrics, type AiTokenUsage } from '../../ai/types';
import { extractEarlyIndexedMoveId, parseIndexedDecision, postDecisionsRequest, runSseDecisionStream } from '../../platform/aiTransport';
import type { GenericAiDecideRequest } from '../../platform/types';
import type { Fusion } from './Fusion';
import type { Orbit } from './Orbit';
import type { Rally } from './Rally';

export type ArcadeGame = Rally | Fusion | Orbit;
export type ArcadeChoice = ReturnType<ArcadeGame['choices']>[number];

const guides = {
  pong: 'Vença com 9 pontos. Escolha uma defesa alcançável e mire nos cantos ou no bônus duplo.',
  '2048': 'Forme 2048. Mantenha a maior peça no canto, as demais em ordem e preserve espaço livre.',
  invaders: 'Desvie dos pulsos e alinhe a nave com os drones para eliminar a onda.',
};

export async function decide(
  game: ArcadeGame,
  choices: ReturnType<ArcadeGame['choices']>,
  config: AiConfig,
  signal: AbortSignal,
  geminiModel = GEMINI_DECISIONS_MODEL,
  onEarlyChoice?: (choice: ArcadeChoice) => void,
) {
  const { provider } = config;
  const validIds = new Set(choices.keys());
  let earlyId: number | null = null;
  let model = 'Local';
  let usage: AiTokenUsage | null = null;
  let metrics: AiDecisionMetrics | null = null;
  let raw: unknown;

  if (provider === 'local' || choices.length === 1) {
    const moveId = choices.reduce((best, choice, i) => choice.merit > choices[best]!.merit ? i : best, 0);
    const best = choices[moveId]!;
    raw = { moveId, goal: 'clear', reason: game.id === '2048'
      ? 'Preserva espaço livre e aproxima peças de valores semelhantes.' : best.description };
  } else {
    model = { decisions: DECISIONS_MODEL, gemini: geminiModel, responses: config.model, lmstudio: config.lmStudioModel }[provider];
    const payload: GenericAiDecideRequest = {
      gameId: game.id, model, turn: game.turn, reasoningEffort: config.reasoningEffort,
      baseUrl: provider === 'lmstudio' ? config.lmStudioUrl : undefined,
      systemGuide: guides[game.id],
      stateSummary: game.id === '2048'
        ? `Grade 4x4 por linha: ${game.cells.join(' ')}. Próxima: ${game.next}. Combo: ${game.combo}.`
        : game.id === 'pong' ? `Placar ${game.score} a ${game.secondary}. Raquete em ${game.x}.`
        : `Onda ${game.level}. Vidas: ${game.secondary}. Nave em ${game.x}.`,
      dangerInstruction: 'Evite perder a partida mesmo que isso reduza o ganho imediato.',
      goals: [{ value: 'clear', description: 'Pontuar' }, { value: 'survive', description: 'Evitar a derrota' }],
      options: choices.map(({ label, description }, id) => ({ id, label, description })),
    };
    if (provider === 'decisions' || provider === 'gemini') {
      const response = await postDecisionsRequest(payload, signal, provider === 'gemini'
        ? { endpoint: '/api/ai/gemini/decisions', defaultModel: model, providerLabel: 'Gemini' }
        : undefined);
      if (!response.ok) throw new Error(response.error);
      ({ rawDecision: raw, usage, metrics, model } = response.data);
    } else {
      let text = '';
      let error = '';
      const endpoint = provider === 'lmstudio' ? '/api/ai/lmstudio/decide' : '/api/ai/decide';
      await runSseDecisionStream(endpoint, payload, signal, {
        shouldStop: () => signal.aborted,
        onDelta: chunk => {
          text += chunk;
          if (!onEarlyChoice || earlyId !== null) return;
          earlyId = extractEarlyIndexedMoveId(text, validIds);
          if (earlyId !== null) onEarlyChoice(choices[earlyId]!);
        },
        onReasoning: () => {},
        onUsage: value => { usage = value; },
        onDone: done => {
          raw = done.decision ?? done.text ?? text;
          model = done.model ?? model;
          usage = done.usage ?? usage;
          metrics = done.metrics ?? null;
        },
        onError: message => { error = message; },
        onStreamEndWithoutDone: () => { error = 'Resposta interrompida.'; },
      });
      if (error) throw new Error(error);
    }
  }
  let decision = parseIndexedDecision(raw, validIds, 'Jogada selecionada pela IA.');
  if (earlyId !== null && decision?.moveId !== earlyId) {
    decision = { moveId: earlyId, goal: 'clear', reason: 'A resposta final divergiu da jogada antecipada.' };
  }
  if (!decision) throw new Error('A IA devolveu uma jogada inválida.');
  return { choice: choices[decision.moveId]!, decision, model, usage, metrics };
}
