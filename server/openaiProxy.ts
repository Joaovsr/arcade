import type { IncomingMessage, ServerResponse } from 'node:http';
import OpenAI from 'openai';
import type { DecisionCreateParams } from 'openai/resources/decisions';
import { loadEnv, type Connect, type Plugin } from 'vite';
import {
  DECISIONS_MODEL,
  type AiDecideRequest,
  type AiDecisionMetrics,
  type AiGoal,
  type AiMoveProbability,
  type AiReasoningEffort,
  type CandidateMove,
} from '../src/ai/types';
import { getPieceCells } from '../src/engine/tetrominoes';
import { PIECE_KINDS, type PieceKind, type Rotation } from '../src/engine/types';

const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const DEFAULT_OPENAI_MODEL = 'gpt-6.1-terra';
const DECISIONS_CACHE_KEY = 'tetris-decisions-v1';
const MAX_BODY_BYTES = 128 * 1024;
const MAX_OUTPUT_TOKENS = 180;

const DECISIONS_DEVELOPER_GUIDE = [
  'You are an expert real-time Tetris decision engine evaluating candidate final placements.',
  'Always prefer placements that avoid creating new holes (holesDelta <= 0), keep stack height and surface bumpiness low, preserve a clean side well for Tetris clears when safe, and clear lines promptly when height rises.',
  'Use Hold when the swapped piece produces a significantly cleaner surface or clears lines without trapping holes.',
].join(' ');

const SYSTEM_INSTRUCTIONS = [
  'Você é um jogador especialista de Tetris em tempo real.',
  'Escolha o moveId mais forte da lista de candidatos.',
  'Priorize: evitar criar novos buracos (holesΔ <= 0), manter a pilha baixa e plana (maxH e bump baixos) e limpar linhas (especialmente Tetris de 4 linhas quando seguro).',
  'Escreva reason em português conciso com no máximo 14 palavras.',
].join(' ');

const DECISION_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    moveId: { type: 'integer' },
    goal: {
      type: 'string',
      enum: ['clear', 'stack', 'setup_tetris', 'survive'],
    },
    reason: { type: 'string' },
  },
  required: ['moveId', 'goal', 'reason'],
  additionalProperties: false,
} as const;

class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload excede o limite de 128 KB');
  }
}

interface EnvConfig {
  readonly apiKey: string;
  readonly defaultModel: string;
}

interface ParsedUsage {
  readonly input: number;
  readonly output: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPieceKind(value: unknown): value is PieceKind {
  return typeof value === 'string' && PIECE_KINDS.some((kind) => kind === value);
}

function isRotation(value: unknown): value is Rotation {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function isReasoningEffort(value: unknown): value is AiReasoningEffort {
  return value === 'minimal' || value === 'low' || value === 'medium';
}

function parseCandidateMove(value: unknown): CandidateMove | null {
  if (!isRecord(value)) {
    return null;
  }
  const {
    id,
    useHold,
    piece,
    rotation,
    targetX,
    landingY,
    linesCleared,
    holesDelta,
    totalHoles,
    maxHeight,
    aggregateHeight,
    bumpiness,
    heuristicScore,
  } = value;

  if (
    !isFiniteNumber(id) ||
    !Number.isInteger(id) ||
    typeof useHold !== 'boolean' ||
    !isPieceKind(piece) ||
    !isRotation(rotation) ||
    !isFiniteNumber(targetX) ||
    !isFiniteNumber(landingY) ||
    !isFiniteNumber(linesCleared) ||
    !isFiniteNumber(holesDelta) ||
    !isFiniteNumber(totalHoles) ||
    !isFiniteNumber(maxHeight) ||
    !isFiniteNumber(aggregateHeight) ||
    !isFiniteNumber(bumpiness) ||
    !isFiniteNumber(heuristicScore)
  ) {
    return null;
  }

  return {
    id,
    useHold,
    piece,
    rotation,
    targetX,
    landingY,
    linesCleared,
    holesDelta,
    totalHoles,
    maxHeight,
    aggregateHeight,
    bumpiness,
    heuristicScore,
  };
}

function parseDecideRequest(raw: unknown, defaultModel: string): AiDecideRequest | null {
  if (!isRecord(raw)) {
    return null;
  }

  const modelValue =
    typeof raw.model === 'string' && raw.model.trim().length > 0
      ? raw.model.trim()
      : defaultModel;
  const reasoningEffort: AiReasoningEffort = isReasoningEffort(raw.reasoningEffort)
    ? raw.reasoningEffort
    : 'minimal';

  if (
    !isFiniteNumber(raw.turn) ||
    !isPieceKind(raw.piece) ||
    (raw.hold !== null && !isPieceKind(raw.hold)) ||
    typeof raw.holdLocked !== 'boolean' ||
    !Array.isArray(raw.nextQueue) ||
    raw.nextQueue.length !== 3 ||
    !isPieceKind(raw.nextQueue[0]) ||
    !isPieceKind(raw.nextQueue[1]) ||
    !isPieceKind(raw.nextQueue[2]) ||
    !isFiniteNumber(raw.level) ||
    !isFiniteNumber(raw.score) ||
    !isFiniteNumber(raw.lines) ||
    typeof raw.boardAscii !== 'string' ||
    !Array.isArray(raw.candidates) ||
    raw.candidates.length === 0
  ) {
    return null;
  }

  const candidates: CandidateMove[] = [];
  for (const item of raw.candidates) {
    const parsed = parseCandidateMove(item);
    if (parsed === null) {
      return null;
    }
    candidates.push(parsed);
  }

  return {
    model: modelValue,
    reasoningEffort,
    turn: raw.turn,
    piece: raw.piece,
    hold: raw.hold,
    holdLocked: raw.holdLocked,
    nextQueue: [raw.nextQueue[0], raw.nextQueue[1], raw.nextQueue[2]],
    level: raw.level,
    score: raw.score,
    lines: raw.lines,
    boardAscii: raw.boardAscii,
    candidates,
  };
}

function supportsReasoningEffort(model: string): boolean {
  return /^(?:gpt-[56]|o[134])(?:[-.]|$)/i.test(model.trim());
}

function sanitizeErrorMessage(message: string): string {
  return message.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]');
}

function formatCompactInput(body: AiDecideRequest): string {
  const holdText =
    body.hold === null
      ? body.holdLocked
        ? 'none (locked)'
        : 'none (free)'
      : `${body.hold} (${body.holdLocked ? 'locked' : 'free'})`;
  const nextText = body.nextQueue.join(', ');

  const candidateRows = body.candidates.map((move) => {
    const holdFlag = move.useHold ? '1' : '0';
    const holesDelta = move.holesDelta > 0 ? `+${move.holesDelta}` : `${move.holesDelta}`;
    const score = move.heuristicScore.toFixed(1);
    return `${move.id}|${holdFlag}|${move.rotation}|${move.targetX}|${move.linesCleared}|${holesDelta}|${move.maxHeight}|${move.bumpiness}|${score}`;
  });

  return [
    `Turn: ${body.turn} | Piece: ${body.piece} | Hold: ${holdText} | Next: ${nextText}`,
    `Level: ${body.level} | Score: ${body.score} | Lines: ${body.lines}`,
    '',
    'Board:',
    body.boardAscii,
    '',
    'Candidates (id|hold|rot|col|clear|holesΔ|maxH|bump|hScore):',
    ...candidateRows,
  ].join('\n');
}

function loadServerEnv(mode: string): EnvConfig {
  const env = loadEnv(mode, process.cwd(), '');
  const apiKey = (env.OPENAI_API_KEY ?? process.env.OPENAI_API_KEY ?? '').trim();
  const rawModel = (env.OPENAI_MODEL ?? process.env.OPENAI_MODEL ?? '').trim();
  return {
    apiKey,
    defaultModel: rawModel.length > 0 ? rawModel : DEFAULT_OPENAI_MODEL,
  };
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  if (res.writableEnded) {
    return;
  }
  const serialized = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(serialized);
}

function writeSseEvent(res: ServerResponse, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (error: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
    };

    req.on('data', (chunk: unknown) => {
      if (settled) {
        return;
      }
      const bytes =
        chunk instanceof Uint8Array
          ? chunk
          : typeof chunk === 'string'
            ? new TextEncoder().encode(chunk)
            : null;
      if (bytes === null) {
        fail(new Error('Chunk de requisição inválido'));
        return;
      }
      totalBytes += bytes.byteLength;
      if (totalBytes > maxBytes) {
        fail(new PayloadTooLargeError());
        req.resume();
        return;
      }
      chunks.push(bytes);
    });

    req.on('end', () => {
      if (settled) {
        return;
      }
      settled = true;
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      resolve(new TextDecoder('utf-8').decode(merged));
    });

    req.on('error', (error: Error) => {
      fail(error);
    });

    req.on('aborted', () => {
      fail(new Error('Requisição cancelada pelo cliente'));
    });
  });
}

function extractUsage(responseObj: Record<string, unknown>): ParsedUsage | null {
  const usage = responseObj.usage;
  if (!isRecord(usage)) {
    return null;
  }
  const input = usage.input_tokens;
  const output = usage.output_tokens;
  if (!isFiniteNumber(input) || !isFiniteNumber(output)) {
    return null;
  }
  return {
    input: Math.max(0, Math.round(input)),
    output: Math.max(0, Math.round(output)),
  };
}

function extractCompletedText(responseObj: Record<string, unknown>, fallback: string): string {
  if (typeof responseObj.output_text === 'string' && responseObj.output_text.length > 0) {
    return responseObj.output_text;
  }
  const output = responseObj.output;
  if (Array.isArray(output)) {
    const parts: string[] = [];
    for (const item of output) {
      if (!isRecord(item) || !Array.isArray(item.content)) {
        continue;
      }
      for (const contentItem of item.content) {
        if (isRecord(contentItem) && typeof contentItem.text === 'string') {
          parts.push(contentItem.text);
        }
      }
    }
    if (parts.length > 0) {
      return parts.join('');
    }
  }
  return fallback;
}

function extractUpstreamErrorMessage(payload: unknown, fallbackStatus: number): string {
  if (isRecord(payload)) {
    if (isRecord(payload.error) && typeof payload.error.message === 'string') {
      return sanitizeErrorMessage(payload.error.message);
    }
    if (isRecord(payload.response) && isRecord(payload.response.error) && typeof payload.response.error.message === 'string') {
      return sanitizeErrorMessage(payload.response.error.message);
    }
    if (typeof payload.message === 'string') {
      return sanitizeErrorMessage(payload.message);
    }
  }
  return `Erro da API OpenAI (HTTP ${fallbackStatus})`;
}

async function handleDecideRequest(
  req: IncomingMessage,
  res: ServerResponse,
  mode: string,
): Promise<void> {
  const envConfig = loadServerEnv(mode);

  let rawText: string;
  try {
    rawText = await readRequestBody(req, MAX_BODY_BYTES);
  } catch (error: unknown) {
    if (error instanceof PayloadTooLargeError) {
      sendJson(res, 413, { error: error.message });
      return;
    }
    sendJson(res, 400, { error: 'Falha ao ler corpo da requisição' });
    return;
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    sendJson(res, 400, { error: 'JSON inválido na requisição' });
    return;
  }

  const decideRequest = parseDecideRequest(parsedBody, envConfig.defaultModel);
  if (decideRequest === null) {
    sendJson(res, 400, { error: 'Campos obrigatórios inválidos em /api/ai/decide' });
    return;
  }

  if (envConfig.apiKey.length === 0) {
    sendJson(res, 503, { error: 'OPENAI_API_KEY não configurada em .env.local' });
    return;
  }

  const upstreamController = new AbortController();
  const abortUpstream = (): void => {
    if (!upstreamController.signal.aborted) {
      upstreamController.abort();
    }
  };

  req.on('close', () => {
    if (!req.complete || req.aborted) {
      abortUpstream();
    }
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      abortUpstream();
    }
  });

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const payload: Record<string, unknown> = {
    model: decideRequest.model,
    instructions: SYSTEM_INSTRUCTIONS,
    input: formatCompactInput(decideRequest),
    text: {
      format: {
        type: 'json_schema',
        name: 'tetris_decision',
        strict: true,
        schema: DECISION_RESPONSE_SCHEMA,
      },
    },
    max_output_tokens: MAX_OUTPUT_TOKENS,
    stream: true,
  };

  if (supportsReasoningEffort(decideRequest.model)) {
    payload.reasoning = { effort: decideRequest.reasoningEffort };
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(OPENAI_RESPONSES_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${envConfig.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal: upstreamController.signal,
    });
  } catch (error: unknown) {
    if (upstreamController.signal.aborted) {
      res.end();
      return;
    }
    const message =
      error instanceof Error
        ? sanitizeErrorMessage(error.message)
        : 'Falha de rede ao conectar à OpenAI';
    writeSseEvent(res, 'error', { message });
    res.end();
    return;
  }

  if (!upstreamRes.ok) {
    let errorMessage = `Erro da API OpenAI (HTTP ${upstreamRes.status})`;
    try {
      const errorText = await upstreamRes.text();
      if (errorText.trim().length > 0) {
        try {
          const parsedError: unknown = JSON.parse(errorText);
          errorMessage = extractUpstreamErrorMessage(parsedError, upstreamRes.status);
        } catch {
          errorMessage = sanitizeErrorMessage(errorText.slice(0, 300));
        }
      }
    } catch {
      errorMessage = `Erro da API OpenAI (HTTP ${upstreamRes.status})`;
    }
    writeSseEvent(res, 'error', { message: errorMessage, status: upstreamRes.status });
    res.end();
    return;
  }

  if (upstreamRes.body === null) {
    writeSseEvent(res, 'error', { message: 'Stream da OpenAI indisponível' });
    res.end();
    return;
  }

  const reader = upstreamRes.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let accumulatedText = '';
  let emittedTerminal = false;

  const processSseFrame = (rawFrame: string): void => {
    const lines = rawFrame.split('\n');
    let eventName = '';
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

    const dataStr = dataLines.join('\n').trim();
    if (dataStr === '[DONE]') {
      if (!emittedTerminal) {
        emittedTerminal = true;
        writeSseEvent(res, 'done', { text: accumulatedText });
      }
      return;
    }

    let parsedEvent: unknown;
    try {
      parsedEvent = JSON.parse(dataStr);
    } catch {
      return;
    }

    if (!isRecord(parsedEvent)) {
      return;
    }

    const type =
      typeof parsedEvent.type === 'string' && parsedEvent.type.length > 0
        ? parsedEvent.type
        : eventName;

    if (type === 'response.output_text.delta') {
      if (typeof parsedEvent.delta === 'string' && parsedEvent.delta.length > 0) {
        accumulatedText += parsedEvent.delta;
        writeSseEvent(res, 'delta', { delta: parsedEvent.delta });
      }
      return;
    }

    if (type === 'response.reasoning_summary_text.delta') {
      if (typeof parsedEvent.delta === 'string' && parsedEvent.delta.length > 0) {
        writeSseEvent(res, 'reasoning', { delta: parsedEvent.delta });
      }
      return;
    }

    if (type === 'response.completed') {
      const responseObj = isRecord(parsedEvent.response) ? parsedEvent.response : {};
      const finalText = extractCompletedText(responseObj, accumulatedText);
      const usage = extractUsage(responseObj);
      if (usage !== null) {
        writeSseEvent(res, 'usage', usage);
      }
      emittedTerminal = true;
      writeSseEvent(res, 'done', { text: finalText, usage });
      return;
    }

    if (type === 'response.failed' || type === 'error') {
      emittedTerminal = true;
      const message = extractUpstreamErrorMessage(parsedEvent, 502);
      writeSseEvent(res, 'error', { message });
      return;
    }

    if (type === 'response.incomplete') {
      const responseObj = isRecord(parsedEvent.response) ? parsedEvent.response : {};
      const finalText = extractCompletedText(responseObj, accumulatedText);
      const usage = extractUsage(responseObj);
      if (usage !== null) {
        writeSseEvent(res, 'usage', usage);
      }
      emittedTerminal = true;
      if (finalText.length > 0) {
        writeSseEvent(res, 'done', { text: finalText, usage });
      } else {
        writeSseEvent(res, 'error', { message: 'Resposta incompleta da OpenAI' });
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let separatorIndex = buffer.indexOf('\n\n');
      while (separatorIndex !== -1) {
        const frame = buffer.slice(0, separatorIndex);
        buffer = buffer.slice(separatorIndex + 2);
        if (frame.trim().length > 0) {
          processSseFrame(frame);
        }
        separatorIndex = buffer.indexOf('\n\n');
      }
    }

    buffer += decoder.decode().replace(/\r\n/g, '\n');
    if (buffer.trim().length > 0) {
      processSseFrame(buffer);
    }

    if (!emittedTerminal && !upstreamController.signal.aborted) {
      if (accumulatedText.length > 0) {
        writeSseEvent(res, 'done', { text: accumulatedText });
      } else {
        writeSseEvent(res, 'error', { message: 'Stream encerrado sem resposta da OpenAI' });
      }
    }
  } catch (error: unknown) {
    if (!upstreamController.signal.aborted && !emittedTerminal) {
      const message =
        error instanceof Error
          ? sanitizeErrorMessage(error.message)
          : 'Erro durante leitura do stream da OpenAI';
      writeSseEvent(res, 'error', { message });
    }
  } finally {
    reader.releaseLock();
    if (!res.writableEnded) {
      res.end();
    }
  }
}

function getDisplayCol(move: CandidateMove): number {
  const cells = getPieceCells(move.piece, move.rotation);
  let minX = cells[0]?.x ?? 0;
  for (const cell of cells) {
    if (cell.x < minX) {
      minX = cell.x;
    }
  }
  return move.targetX + minX + 1;
}

function formatMoveShortLabel(move: CandidateMove): string {
  const holdPrefix = move.useHold ? 'Hold ' : '';
  const clearSuffix = move.linesCleared > 0 ? ` +${move.linesCleared}L` : '';
  return `${holdPrefix}${move.piece} C${getDisplayCol(move)} R${move.rotation}${clearSuffix}`;
}

function parseMoveChoiceValue(value: string | boolean): number | null {
  if (typeof value !== 'string' || !value.startsWith('move_')) {
    return null;
  }
  const parsed = Number.parseInt(value.slice(5), 10);
  return Number.isInteger(parsed) ? parsed : null;
}

function isAiGoal(value: string | boolean): value is AiGoal {
  return value === 'clear' || value === 'stack' || value === 'setup_tetris' || value === 'survive';
}

function buildDecisionsSummaryReason(
  move: CandidateMove,
  confidence: number,
  dangerProbability: number | null,
): string {
  const col = getDisplayCol(move);
  const confPct = Math.round(confidence * 100);
  const holdText = move.useHold ? `Usa Hold para ${move.piece}` : `Posiciona ${move.piece}`;
  const clearText =
    move.linesCleared > 0
      ? `limpando ${move.linesCleared} ${move.linesCleared === 1 ? 'linha' : 'linhas'}`
      : move.holesDelta <= 0
        ? 'sem novos buracos'
        : `com ${move.holesDelta > 0 ? '+' : ''}${move.holesDelta} buraco`;
  const dangerText =
    dangerProbability !== null ? ` · risco ${Math.round(dangerProbability * 100)}%` : '';
  return `${holdText} na col ${col} (${clearText}) · confiança ${confPct}%${dangerText}.`;
}

async function handleDecisionsApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  mode: string,
): Promise<void> {
  const envConfig = loadServerEnv(mode);
  if (envConfig.apiKey.length === 0) {
    sendJson(res, 503, { error: 'OPENAI_API_KEY não configurada em .env.local' });
    return;
  }

  let rawBody: string;
  try {
    rawBody = await readRequestBody(req, MAX_BODY_BYTES);
  } catch (error: unknown) {
    if (error instanceof PayloadTooLargeError) {
      sendJson(res, 413, { error: error.message });
      return;
    }
    sendJson(res, 400, { error: 'Falha ao ler corpo da requisição' });
    return;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    sendJson(res, 400, { error: 'JSON inválido na requisição' });
    return;
  }

  const body = parseDecideRequest(parsedJson, DECISIONS_MODEL);
  if (body === null) {
    sendJson(res, 400, { error: 'Parâmetros inválidos para /api/ai/decisions' });
    return;
  }

  const firstCandidate = body.candidates[0];
  if (firstCandidate === undefined) {
    sendJson(res, 400, { error: 'Nenhuma jogada candidata informada' });
    return;
  }

  if (body.candidates.length === 1) {
    const metrics: AiDecisionMetrics = {
      confidence: 1,
      dangerProbability: firstCandidate.maxHeight >= 15 ? 0.9 : 0.1,
      cachedTokens: 0,
      topProbabilities: [
        {
          moveId: firstCandidate.id,
          label: formatMoveShortLabel(firstCandidate),
          probability: 1,
        },
      ],
    };
    sendJson(res, 200, {
      model: DECISIONS_MODEL,
      decision: {
        moveId: firstCandidate.id,
        goal: firstCandidate.linesCleared > 0 ? 'clear' : 'survive',
        reason: buildDecisionsSummaryReason(firstCandidate, 1, metrics.dangerProbability),
      },
      metrics,
      usage: { input: 0, output: 0 },
    });
    return;
  }

  const upstreamController = new AbortController();
  const abortUpstream = (): void => {
    if (!upstreamController.signal.aborted) {
      upstreamController.abort();
    }
  };
  req.on('close', () => {
    if (!req.complete) {
      abortUpstream();
    }
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      abortUpstream();
    }
  });

  const questions: DecisionCreateParams['questions'] = [
    {
      type: 'choice',
      name: 'best_move',
      instructions:
        'Pick the strongest legal Tetris placement from the candidates to maximize survival, avoid holes, keep the stack flat, and clear lines.',
      choices: body.candidates.map((move) => ({
        value: `move_${move.id}`,
        description: `${move.useHold ? 'Hold ' : ''}${move.piece} rot=${move.rotation} col=${getDisplayCol(move)} clear=${move.linesCleared} holesDelta=${move.holesDelta} maxH=${move.maxHeight} bump=${move.bumpiness} h=${move.heuristicScore.toFixed(1)}`,
      })),
    },
    {
      type: 'choice',
      name: 'strategy_goal',
      instructions: 'Select the primary tactical goal for this Tetris turn.',
      choices: [
        { value: 'clear', description: 'Clear lines immediately to reduce height or score.' },
        { value: 'setup_tetris', description: 'Keep the board clean and preserve a Tetris well.' },
        { value: 'stack', description: 'Stack pieces flat without creating holes.' },
        { value: 'survive', description: 'Defend against a high stack or emergency danger.' },
      ],
    },
    {
      type: 'predicate',
      name: 'board_danger',
      instructions:
        'Is the Tetris stack dangerously high or severely fragmented with holes requiring defensive play?',
    },
  ];

  const client = new OpenAI({ apiKey: envConfig.apiKey });

  try {
    const response = await client.decisions.create(
      {
        model: DECISIONS_MODEL,
        prompt_cache_key: DECISIONS_CACHE_KEY,
        input: [
          {
            role: 'developer',
            content: [
              {
                type: 'input_text',
                text: DECISIONS_DEVELOPER_GUIDE,
                prompt_cache_breakpoint: { mode: 'explicit' },
              },
            ],
          },
          {
            role: 'user',
            content: formatCompactInput(body),
          },
        ],
        questions,
      },
      { signal: upstreamController.signal },
    );

    if (upstreamController.signal.aborted || res.writableEnded) {
      return;
    }

    const candidateById = new Map<number, CandidateMove>();
    for (const candidate of body.candidates) {
      candidateById.set(candidate.id, candidate);
    }

    let chosenMove: CandidateMove = firstCandidate;
    let confidence = 0;
    let topProbabilities: AiMoveProbability[] = [];
    let goal: AiGoal = firstCandidate.linesCleared > 0 ? 'clear' : 'stack';
    let dangerProbability: number | null = null;

    for (const answer of response.answers) {
      if (answer.type === 'choice' && answer.name === 'best_move') {
        const parsedId = parseMoveChoiceValue(answer.choice);
        if (parsedId !== null) {
          const matched = candidateById.get(parsedId);
          if (matched !== undefined) {
            chosenMove = matched;
          }
        }
        confidence = Math.max(0, Math.min(1, answer.confidence));
        const ranked: AiMoveProbability[] = [];
        for (const item of answer.probabilities) {
          const id = parseMoveChoiceValue(item.value);
          if (id === null) {
            continue;
          }
          const candidate = candidateById.get(id);
          if (candidate === undefined) {
            continue;
          }
          ranked.push({
            moveId: id,
            label: formatMoveShortLabel(candidate),
            probability: Math.max(0, Math.min(1, item.probability)),
          });
        }
        ranked.sort((a, b) => b.probability - a.probability);
        topProbabilities = ranked.slice(0, 3);
      } else if (answer.type === 'choice' && answer.name === 'strategy_goal') {
        if (isAiGoal(answer.choice)) {
          goal = answer.choice;
        }
      } else if (answer.type === 'predicate' && answer.name === 'board_danger') {
        dangerProbability = Math.max(0, Math.min(1, answer.probability));
      }
    }

    const metrics: AiDecisionMetrics = {
      confidence,
      dangerProbability,
      cachedTokens: response.usage.input_tokens_details.cached_tokens,
      topProbabilities,
    };

    sendJson(res, 200, {
      model: response.model,
      decision: {
        moveId: chosenMove.id,
        goal,
        reason: buildDecisionsSummaryReason(chosenMove, confidence, dangerProbability),
      },
      metrics,
      usage: {
        input: response.usage.input_tokens,
        output: response.usage.output_tokens,
      },
    });
  } catch (error: unknown) {
    if (upstreamController.signal.aborted || res.writableEnded) {
      return;
    }
    const status =
      isRecord(error) && isFiniteNumber(error.status) && error.status >= 400 && error.status < 600
        ? Math.round(error.status)
        : 502;
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? sanitizeErrorMessage(error.message.trim())
        : 'Falha ao consultar OpenAI Decisions API';
    sendJson(res, status, { error: message });
  }
}

function attachOpenAiMiddleware(middlewares: Connect.Server, mode: string): void {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url ?? '';
    const pathname = new URL(rawUrl, 'http://localhost').pathname;

    if (pathname === '/api/ai/status') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'Método não permitido' });
        return;
      }
      const envConfig = loadServerEnv(mode);
      sendJson(res, 200, {
        configured: envConfig.apiKey.length > 0,
        defaultModel: envConfig.defaultModel,
        decisionsModel: DECISIONS_MODEL,
      });
      return;
    }

    if (pathname === '/api/ai/decisions') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Método não permitido' });
        return;
      }
      void handleDecisionsApiRequest(req, res, mode);
      return;
    }

    if (pathname === '/api/ai/decide') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Método não permitido' });
        return;
      }
      void handleDecideRequest(req, res, mode);
      return;
    }

    next();
  });
}

export function createOpenAiProxyPlugin(): Plugin {
  return {
    name: 'tetris-openai-proxy',
    configureServer(server) {
      attachOpenAiMiddleware(server.middlewares, server.config.mode);
    },
    configurePreviewServer(server) {
      attachOpenAiMiddleware(server.middlewares, server.config.mode);
    },
  };
}
