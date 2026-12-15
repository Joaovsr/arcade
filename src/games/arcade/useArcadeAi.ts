import { useEffect, useRef, useState } from 'react';
import { DEFAULT_AI_CONFIG, type AiConfig, type AiLogEntry, type AiSnapshot } from '../../ai/types';
import { fetchAiServerStatus, fetchLmStudioCatalog } from '../../platform/aiTransport';
import { getGameMeta } from '../registry';
import { decide, type ArcadeChoice, type ArcadeGame } from './decision';

const emptyHistory = {
  logs: [], completedMoves: 0, staleTurns: 0, avgLatencyMs: null, totalTokens: { input: 0, output: 0 },
};

function idle() {
  return {
    turn: -1, target: null as number | null, single: false, nextAt: 0,
    pending: null as AbortController | null,
  };
}

export function useArcadeAi() {
  const [snapshot, set] = useState<AiSnapshot>({
    ...emptyHistory, config: { ...DEFAULT_AI_CONFIG, provider: 'local', realTimeGravity: false },
    status: 'idle', serverConfigured: false, serverDefaultModel: DEFAULT_AI_CONFIG.model,
    lmStudioOnline: false, lmStudioModels: [], activeTarget: null,
  });
  const { config } = snapshot;
  const pilot = useRef(idle());
  const sequence = useRef(0);
  const catalog = useRef(0);

  async function refresh(baseUrl = config.lmStudioUrl) {
    const id = ++catalog.current;
    const data = await fetchLmStudioCatalog(baseUrl);
    if (id !== catalog.current) return;
    set(s => ({
      ...s, lmStudioOnline: data.online, lmStudioModels: data.models, lmStudioModelDetails: data.modelDetails,
      config: { ...s.config, lmStudioModel: data.models.includes(s.config.lmStudioModel)
        ? s.config.lmStudioModel : data.preferredModel ?? data.models[0] ?? s.config.lmStudioModel },
    }));
  }

  useEffect(() => {
    let active = true;
    void fetchAiServerStatus().then(status => {
      if (!active || !status) return;
      set(s => ({
        ...s, serverConfigured: status.configured, serverDefaultModel: status.defaultModel,
        geminiConfigured: status.geminiConfigured, geminiDecisionsModel: status.geminiDecisionsModel,
        config: { ...s.config, lmStudioUrl: status.lmStudioUrl ?? s.config.lmStudioUrl,
          lmStudioModel: status.lmStudioModel ?? s.config.lmStudioModel },
      }));
    });
    return () => {
      active = false;
      catalog.current++;
      pilot.current.pending?.abort();
    };
  }, []);

  function reset(patch: Partial<AiConfig> = {}) {
    pilot.current.pending?.abort();
    pilot.current = idle();
    set(s => ({ ...s, status: 'idle', config: { ...s.config, ...patch } }));
  }

  async function request(game: ArcadeGame) {
    const state = pilot.current;
    state.turn = game.turn;
    const startedAt = performance.now();
    const choices = game.choices(config.provider === 'local');
    if (!choices.length) return;
    const controller = new AbortController();
    state.pending = controller;
    const id = ++sequence.current;
    const meta = getGameMeta(game.id);
    const entry: AiLogEntry = {
      id, turn: id, startedAt, pieceId: game.turn, piece: 'I', badgeLabel: meta.gridLabel,
      badgeColor: meta.accentColor, metaChips: [`${game.score} pts`], provider: config.provider,
      model: config.provider, status: 'thinking', latencyMs: null, tokens: null, decision: null,
      metrics: null, chosenMove: null, actions: [], streamText: '', errorMessage: null,
    };
    let appliedAt: number | null = null;
    function apply(choice: ArcadeChoice) {
      if (appliedAt !== null || controller.signal.aborted || game.ended || game.turn !== state.turn) return;
      if (typeof choice.target === 'number') state.target = choice.target;
      else if (game.id === '2048') {
        game.move(choice.target);
        state.nextAt = performance.now() + 185;
      }
      appliedAt = performance.now();
      state.single = false;
    }

    set(s => ({ ...s, status: 'thinking' }));
    try {
      const result = await decide(game, choices, config, controller.signal, snapshot.geminiDecisionsModel, choice => {
        apply(choice);
        if (appliedAt !== null) set(s => ({ ...s, status: 'executing' }));
      });
      if (controller.signal.aborted) return;
      const { choice, decision, model, usage, metrics } = result;
      apply(choice);
      const stale = appliedAt === null;
      const latencyMs = Math.round((appliedAt ?? performance.now()) - startedAt);
      const log: AiLogEntry = { ...entry, model, status: stale ? 'stale' : 'done', decision,
        metrics, tokens: usage, latencyMs, actionLabels: [choice.label] };
      set(s => ({
        ...s, status: 'idle', logs: [log, ...s.logs].slice(0, 40),
        completedMoves: s.completedMoves + Number(!stale), staleTurns: s.staleTurns + Number(stale),
        avgLatencyMs: stale ? s.avgLatencyMs :
          ((s.avgLatencyMs ?? 0) * s.completedMoves + latencyMs) / (s.completedMoves + 1),
        totalTokens: {
          input: s.totalTokens.input + (usage?.input ?? 0), output: s.totalTokens.output + (usage?.output ?? 0),
        },
      }));
    } catch (error) {
      if (controller.signal.aborted) return;
      const log: AiLogEntry = { ...entry, status: 'error', errorMessage: String(error) };
      set(s => ({ ...s, status: 'error', config: { ...s.config, enabled: false }, logs: [log, ...s.logs].slice(0, 40) }));
      state.target = null;
    } finally {
      state.pending = null;
      state.single = false;
    }
  }

  function step(game: ArcadeGame) {
    const state = pilot.current;
    if (state.turn !== game.turn) state.target = null;
    if ((config.enabled || state.single) && !state.pending && state.turn !== game.turn &&
        performance.now() >= state.nextAt && !game.ended) {
      void request(game);
    }
    const waiting = !!state.pending && !config.realTimeGravity && state.target === null &&
      (config.enabled || state.single);
    return { waiting, target: state.target };
  }

  return {
    snapshot, step, reset, refresh,
    single() { reset({ enabled: false }); pilot.current.single = true; },
    manual() {
      if (pilot.current.single) reset();
      pilot.current.target = null;
    },
    clear() { set(s => ({ ...s, ...emptyHistory })); },
  };
}
