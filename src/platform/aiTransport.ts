import {
  DECISIONS_MODEL,
  DEFAULT_AI_CONFIG,
  GEMINI_DECISIONS_MODEL,
  type AiDecision,
  type AiDecisionMetrics,
  type AiGoal,
  type AiMoveProbability,
  type AiTokenUsage,
  type LmStudioModelInfo,
} from '../ai/types';

const EARLY_MOVE_ID_PATTERN = /"moveId"\s*:\s*(\d+)(?=[,}\s])/;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  return error instanceof Error && error.name === 'AbortError';
}

export function normalizeAiGoal(value: unknown): AiGoal {
  switch (value) {
    case 'clear':
    case 'stack':
    case 'setup_tetris':
    case 'survive':
      return value;
    default:
      return 'stack';
  }
}

export function parseJsonLoose(input: string): unknown {
  const withoutThink = input.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (withoutThink.length === 0) {
    return null;
  }
  try {
    return JSON.parse(withoutThink);
  } catch {
    const start = withoutThink.indexOf('{');
    const end = withoutThink.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
      return null;
    }
    try {
      return JSON.parse(withoutThink.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

export function parseIndexedDecision(
  raw: unknown,
  validIds: ReadonlySet<number>,
  fallbackReason: string,
): AiDecision | null {
  const parsed: unknown = typeof raw === 'string' ? parseJsonLoose(raw) : raw;
  if (!isRecord(parsed)) {
    return null;
  }
  const moveId = parsed.moveId;
  if (typeof moveId !== 'number' || !Number.isInteger(moveId) || !validIds.has(moveId)) {
    return null;
  }
  const goal = normalizeAiGoal(parsed.goal);
  const rawReason = parsed.reason;
  const trimmedReason = typeof rawReason === 'string' ? rawReason.trim() : '';
  return {
    moveId,
    goal,
    reason: trimmedReason.length > 0 ? trimmedReason : fallbackReason,
  };
}

export function extractEarlyIndexedMoveId(
  partialJson: string,
  validIds: ReadonlySet<number>,
): number | null {
  const match = EARLY_MOVE_ID_PATTERN.exec(partialJson);
  const digits = match?.[1];
  if (digits === undefined) {
    return null;
  }
  const moveId = Number.parseInt(digits, 10);
  if (!Number.isSafeInteger(moveId)) {
    return null;
  }
  return validIds.has(moveId) ? moveId : null;
}

export function parseTokenUsage(raw: unknown): AiTokenUsage | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (!isFiniteNumber(raw.input) || !isFiniteNumber(raw.output)) {
    return null;
  }
  return {
    input: Math.max(0, Math.round(raw.input)),
    output: Math.max(0, Math.round(raw.output)),
  };
}

export function parseDecisionMetrics(raw: unknown): AiDecisionMetrics | null {
  if (!isRecord(raw) || !isFiniteNumber(raw.confidence)) {
    return null;
  }
  const dangerProbability =
    raw.dangerProbability === null
      ? null
      : isFiniteNumber(raw.dangerProbability)
        ? Math.max(0, Math.min(1, raw.dangerProbability))
        : null;
  const cachedTokens = isFiniteNumber(raw.cachedTokens)
    ? Math.max(0, Math.round(raw.cachedTokens))
    : 0;
  const topProbabilities: AiMoveProbability[] = [];
  if (Array.isArray(raw.topProbabilities)) {
    for (const item of raw.topProbabilities) {
      if (
        isRecord(item) &&
        isFiniteNumber(item.moveId) &&
        typeof item.label === 'string' &&
        isFiniteNumber(item.probability)
      ) {
        topProbabilities.push({
          moveId: Math.round(item.moveId),
          label: item.label,
          probability: Math.max(0, Math.min(1, item.probability)),
        });
      }
    }
  }
  return {
    confidence: Math.max(0, Math.min(1, raw.confidence)),
    dangerProbability,
    cachedTokens,
    topProbabilities,
  };
}

export interface AiServerStatusResult {
  readonly configured: boolean;
  readonly geminiConfigured: boolean;
  readonly geminiDecisionsModel: string;
  readonly defaultModel: string;
  readonly lmStudioUrl: string | null;
  readonly lmStudioModel: string | null;
}

export async function fetchAiServerStatus(): Promise<AiServerStatusResult | null> {
  try {
    const response = await fetch('/api/ai/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return null;
    }
    const data: unknown = await response.json();
    if (!isRecord(data)) {
      return null;
    }
    return {
      configured: data.configured === true,
      geminiConfigured: data.geminiConfigured === true,
      geminiDecisionsModel:
        typeof data.geminiDecisionsModel === 'string' && data.geminiDecisionsModel.trim().length > 0
          ? data.geminiDecisionsModel.trim()
          : GEMINI_DECISIONS_MODEL,
      defaultModel:
        typeof data.defaultModel === 'string' && data.defaultModel.trim().length > 0
          ? data.defaultModel.trim()
          : DEFAULT_AI_CONFIG.model,
      lmStudioUrl:
        typeof data.lmStudioUrl === 'string' && data.lmStudioUrl.trim().length > 0
          ? data.lmStudioUrl.trim()
          : null,
      lmStudioModel:
        typeof data.lmStudioModel === 'string' && data.lmStudioModel.trim().length > 0
          ? data.lmStudioModel.trim()
          : null,
    };
  } catch {
    return null;
  }
}

export interface LmStudioCatalogResult {
  readonly online: boolean;
  readonly models: readonly string[];
  readonly modelDetails: readonly LmStudioModelInfo[];
  readonly preferredModel: string | null;
}

export async function fetchLmStudioCatalog(baseUrl: string): Promise<LmStudioCatalogResult> {
  const targetUrl = baseUrl.trim();
  const query = targetUrl.length > 0 ? `?baseUrl=${encodeURIComponent(targetUrl)}` : '';
  try {
    const response = await fetch(`/api/ai/lmstudio/models${query}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return { online: false, models: [], modelDetails: [], preferredModel: null };
    }
    const data: unknown = await response.json();
    if (!isRecord(data)) {
      return { online: false, models: [], modelDetails: [], preferredModel: null };
    }

    const models: string[] = [];
    if (Array.isArray(data.models)) {
      for (const item of data.models) {
        if (typeof item === 'string' && item.trim().length > 0) {
          models.push(item.trim());
        }
      }
    }

    const modelDetails: LmStudioModelInfo[] = [];
    if (Array.isArray(data.modelDetails)) {
      for (const item of data.modelDetails) {
        if (isRecord(item) && typeof item.id === 'string' && item.id.trim().length > 0) {
          modelDetails.push({
            id: item.id.trim(),
            type: typeof item.type === 'string' ? item.type.trim() : 'unknown',
            state: typeof item.state === 'string' ? item.state.trim() : 'unknown',
          });
        }
      }
    }

    const preferredModel =
      typeof data.preferredModel === 'string' && data.preferredModel.trim().length > 0
        ? data.preferredModel.trim()
        : null;

    return {
      online: data.online === true,
      models,
      modelDetails,
      preferredModel,
    };
  } catch {
    return { online: false, models: [], modelDetails: [], preferredModel: null };
  }
}

export interface DecisionsApiResponseData {
  readonly rawDecision: unknown;
  readonly metrics: AiDecisionMetrics | null;
  readonly usage: AiTokenUsage | null;
  readonly model: string;
  readonly latencyMs: number | null;
}

export type DecisionsApiResult =
  | { readonly ok: true; readonly data: DecisionsApiResponseData }
  | { readonly ok: false; readonly aborted: boolean; readonly error: string };

export interface DecisionsRequestOptions {
  readonly endpoint?: string;
  readonly defaultModel?: string;
  readonly providerLabel?: string;
}

export async function postDecisionsRequest(
  payload: unknown,
  signal: AbortSignal,
  options?: DecisionsRequestOptions,
): Promise<DecisionsApiResult> {
  const endpoint = options?.endpoint ?? '/api/ai/decisions';
  const defaultModel = options?.defaultModel ?? DECISIONS_MODEL;
  const providerLabel = options?.providerLabel ?? 'OpenAI Decisions';
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });

    if (signal.aborted) {
      return { ok: false, aborted: true, error: '' };
    }

    if (!response.ok) {
      let message = `Erro HTTP ${response.status} ao consultar ${providerLabel}`;
      try {
        const errorJson: unknown = await response.json();
        if (
          isRecord(errorJson) &&
          typeof errorJson.error === 'string' &&
          errorJson.error.trim().length > 0
        ) {
          message = errorJson.error.trim();
        }
      } catch {
        message = `Erro HTTP ${response.status} ao consultar ${providerLabel}`;
      }
      return { ok: false, aborted: false, error: message };
    }

    const rawData: unknown = await response.json();
    if (signal.aborted) {
      return { ok: false, aborted: true, error: '' };
    }
    if (!isRecord(rawData)) {
      return { ok: false, aborted: false, error: `Resposta inválida da ${providerLabel} API` };
    }

    return {
      ok: true,
      data: {
        rawDecision: rawData.decision,
        metrics: parseDecisionMetrics(rawData.metrics),
        usage: parseTokenUsage(rawData.usage),
        model:
          typeof rawData.model === 'string' && rawData.model.trim().length > 0
            ? rawData.model.trim()
            : defaultModel,
        latencyMs: isFiniteNumber(rawData.latencyMs)
          ? Math.max(1, Math.round(rawData.latencyMs))
          : null,
      },
    };
  } catch (error: unknown) {
    if (signal.aborted || isAbortError(error)) {
      return { ok: false, aborted: true, error: '' };
    }
    const message =
      error instanceof Error && error.message.length > 0
        ? error.message
        : `Erro de rede ao consultar ${providerLabel} API`;
    return { ok: false, aborted: false, error: message };
  }
}

export interface SseDonePayload {
  readonly text: string | null;
  readonly decision: unknown;
  readonly usage: AiTokenUsage | null;
  readonly model?: string;
  readonly metrics?: AiDecisionMetrics;
}

export interface SseStreamCallbacks {
  readonly shouldStop: () => boolean;
  readonly onDelta: (chunk: string) => void;
  readonly onReasoning: (chunk: string) => void;
  readonly onUsage: (usage: AiTokenUsage) => void;
  readonly onDone: (payload: SseDonePayload) => void;
  readonly onError: (message: string) => void;
  readonly onStreamEndWithoutDone: () => void;
}

export async function runSseDecisionStream(
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
  callbacks: SseStreamCallbacks,
): Promise<void> {
  let receivedTerminal = false;

  const processFrame = (rawFrame: string): void => {
    if (callbacks.shouldStop() || signal.aborted) {
      return;
    }

    const lines = rawFrame.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(dataLines.join('\n'));
    } catch {
      return;
    }

    if (!isRecord(parsed)) {
      return;
    }

    if (eventName === 'delta') {
      const chunk =
        typeof parsed.delta === 'string'
          ? parsed.delta
          : typeof parsed.text === 'string'
            ? parsed.text
            : '';
      if (chunk.length > 0) {
        callbacks.onDelta(chunk);
      }
      return;
    }

    if (eventName === 'reasoning') {
      const chunk =
        typeof parsed.delta === 'string'
          ? parsed.delta
          : typeof parsed.text === 'string'
            ? parsed.text
            : '';
      if (chunk.length > 0) {
        callbacks.onReasoning(chunk);
      }
      return;
    }

    if (eventName === 'usage') {
      const usage = parseTokenUsage(parsed);
      if (usage !== null) {
        callbacks.onUsage(usage);
      }
      return;
    }

    if (eventName === 'done') {
      receivedTerminal = true;
      callbacks.onDone({
        text: typeof parsed.text === 'string' && parsed.text.length > 0 ? parsed.text : null,
        decision: parsed.decision,
        usage: parseTokenUsage(parsed.usage),
        model:
          typeof parsed.model === 'string' && parsed.model.trim().length > 0
            ? parsed.model.trim()
            : undefined,
        metrics: parseDecisionMetrics(parsed.metrics) ?? undefined,
      });
      return;
    }

    if (eventName === 'error') {
      receivedTerminal = true;
      const message =
        typeof parsed.message === 'string' && parsed.message.trim().length > 0
          ? parsed.message.trim()
          : 'Erro retornado pela IA';
      callbacks.onError(message);
    }
  };

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal,
    });

    if (callbacks.shouldStop() || signal.aborted) {
      return;
    }

    if (!response.ok) {
      let message = `Erro HTTP ${response.status} ao consultar IA`;
      try {
        const errorJson: unknown = await response.json();
        if (
          isRecord(errorJson) &&
          typeof errorJson.error === 'string' &&
          errorJson.error.trim().length > 0
        ) {
          message = errorJson.error.trim();
        }
      } catch {
        message = `Erro HTTP ${response.status} ao consultar IA`;
      }
      callbacks.onError(message);
      return;
    }

    if (response.body === null) {
      callbacks.onError('Stream SSE indisponível na resposta do servidor');
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done || callbacks.shouldStop() || signal.aborted) {
          break;
        }
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        let separatorIndex = buffer.indexOf('\n\n');
        while (separatorIndex !== -1) {
          const rawFrame = buffer.slice(0, separatorIndex);
          buffer = buffer.slice(separatorIndex + 2);
          if (rawFrame.trim().length > 0) {
            processFrame(rawFrame);
          }
          separatorIndex = buffer.indexOf('\n\n');
        }
      }

      if (!callbacks.shouldStop() && !signal.aborted) {
        buffer += decoder.decode().replace(/\r\n/g, '\n');
        if (buffer.trim().length > 0) {
          processFrame(buffer);
        }
        if (!receivedTerminal && !callbacks.shouldStop()) {
          callbacks.onStreamEndWithoutDone();
        }
      }
    } finally {
      reader.releaseLock();
    }
  } catch (error: unknown) {
    if (callbacks.shouldStop() || signal.aborted || isAbortError(error)) {
      return;
    }
    const message =
      error instanceof Error && error.message.length > 0
        ? error.message
        : 'Erro de rede ao conectar com o servidor da IA';
    callbacks.onError(message);
  }
}
