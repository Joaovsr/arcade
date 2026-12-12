import { getPieceCells } from '../engine/tetrominoes';
import type { TetrisEngine } from '../engine/TetrisEngine';
import type {
  ActivePiece,
  EngineEvent,
  GameAction,
  HudSnapshot,
  RenderFrame,
} from '../engine/types';
import { decideLocally } from './localHeuristic';
import { buildActionPlan, formatBoardAscii, generateCandidateMoves } from './moveGenerator';
import { extractEarlyMoveId, parseDecision } from './parseDecision';
import {
  fetchAiServerStatus,
  fetchLmStudioCatalog,
  postDecisionsRequest,
  runSseDecisionStream,
} from '../platform/aiTransport';
import {
  DECISIONS_MODEL,
  DEFAULT_AI_CONFIG,
  GEMINI_DECISIONS_MODEL,
  type AiBoardContext,
  type AiConfig,
  type AiDecideRequest,
  type AiDecision,
  type AiDecisionMetrics,
  type AiLogEntry,
  type AiMoveProbability,
  type AiRuntimeStatus,
  type AiSnapshot,
  type AiTokenUsage,
  type CandidateMove,
  type LmStudioModelInfo,
} from './types';

const MAX_LOG_ENTRIES = 40;
const STREAM_EMIT_INTERVAL_MS = 70;
const LOCAL_STREAM_FIRST_CHUNK_MS = 30;
const LOCAL_STREAM_TOTAL_MS = 160;
const MAX_EXECUTION_STEPS = 24;
const MIN_STEP_INTERVAL_MS = 10;
const MAX_STEP_INTERVAL_MS = 500;

export interface AiControllerOptions {
  readonly engine: TetrisEngine;
  readonly initialConfig?: Partial<AiConfig>;
  readonly onTargetChange?: (target: ActivePiece | null) => void;
}

interface LocalStreamChunk {
  readonly atMs: number;
  readonly text: string;
}

interface LocalStreamState {
  elapsedMs: number;
  cursor: number;
  readonly chunks: readonly LocalStreamChunk[];
  readonly decision: AiDecision;
  readonly metrics: AiDecisionMetrics;
}

interface ActiveTurn {
  readonly logId: number;
  readonly turnNumber: number;
  pieceId: number;
  readonly startedAt: number;
  readonly candidates: readonly CandidateMove[];
  readonly abortController: AbortController;
  outputJsonText: string;
  reasoningText: string;
  chosenMove: CandidateMove | null;
  needsHold: boolean;
  stepsExecuted: number;
  rotationBlocked: boolean;
  hardDropped: boolean;
  streamCompleted: boolean;
  settled: boolean;
  usage: AiTokenUsage | null;
  localStream: LocalStreamState | null;
}

function clampStepInterval(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_AI_CONFIG.stepIntervalMs;
  }
  return Math.max(MIN_STEP_INTERVAL_MS, Math.min(MAX_STEP_INTERVAL_MS, Math.round(value)));
}

function buildLocalStreamChunks(moveId: number, decision: AiDecision): LocalStreamChunk[] {
  const safeReason = decision.reason.replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
  const prefix = `{"moveId":${moveId},"goal":"${decision.goal}","reason":"`;
  const words = safeReason.length > 0 ? safeReason.split(/\s+/) : [];

  if (words.length === 0) {
    return [
      { atMs: LOCAL_STREAM_FIRST_CHUNK_MS, text: prefix },
      { atMs: LOCAL_STREAM_TOTAL_MS, text: '"}' },
    ];
  }

  const chunks: LocalStreamChunk[] = [{ atMs: LOCAL_STREAM_FIRST_CHUNK_MS, text: prefix }];
  const spanMs = LOCAL_STREAM_TOTAL_MS - LOCAL_STREAM_FIRST_CHUNK_MS;

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === undefined) {
      continue;
    }
    const isLast = index === words.length - 1;
    const prefixSpace = index === 0 ? '' : ' ';
    const suffix = isLast ? '"}' : '';
    const atMs =
      LOCAL_STREAM_FIRST_CHUNK_MS + Math.round(((index + 1) / words.length) * spanMs);
    chunks.push({ atMs, text: `${prefixSpace}${word}${suffix}` });
  }

  return chunks;
}

function parseDecisionFlexible(
  rawText: string,
  candidates: readonly CandidateMove[],
): AiDecision | null {
  const direct = parseDecision(rawText, candidates);
  if (direct !== null) {
    return direct;
  }
  try {
    const parsed: unknown = JSON.parse(rawText);
    return parseDecision(parsed, candidates);
  } catch {
    return null;
  }
}

function getMoveDisplayCol(move: CandidateMove): number {
  const cells = getPieceCells(move.piece, move.rotation);
  let minX = cells[0]?.x ?? 0;
  for (const cell of cells) {
    if (cell.x < minX) {
      minX = cell.x;
    }
  }
  return move.targetX + minX + 1;
}

function buildLocalMetrics(
  candidates: readonly CandidateMove[],
  chosen: CandidateMove,
): AiDecisionMetrics {
  const top = candidates.slice(0, 6);
  const maxScore = top.reduce((best, item) => Math.max(best, item.heuristicScore), -Infinity);
  const weights = top.map((item) => Math.exp((item.heuristicScore - maxScore) / 3.5));
  const sum = weights.reduce((acc, w) => acc + w, 0) || 1;
  const topProbabilities: AiMoveProbability[] = top.slice(0, 3).map((item, idx) => {
    const holdPrefix = item.useHold ? 'Hold ' : '';
    const clearSuffix = item.linesCleared > 0 ? ` +${item.linesCleared}L` : '';
    return {
      moveId: item.id,
      label: `${holdPrefix}${item.piece} C${getMoveDisplayCol(item)} R${item.rotation}${clearSuffix}`,
      probability: (weights[idx] ?? 0) / sum,
    };
  });
  const confidence = topProbabilities[0]?.probability ?? 1;
  const dangerProbability = Math.max(0, Math.min(1, (chosen.maxHeight - 7) / 10));
  return {
    confidence,
    dangerProbability,
    cachedTokens: 0,
    topProbabilities,
  };
}

export class AiController {
  private readonly engine: TetrisEngine;
  private readonly onTargetChange?: (target: ActivePiece | null) => void;
  private readonly listeners = new Set<(snapshot: AiSnapshot) => void>();
  private unsubscribeEngine: (() => void) | null;
  private readonly finishingControllers = new Set<AbortController>();
  private readonly finishingLocalTurns = new Set<ActiveTurn>();

  private config: AiConfig;
  private modelExplicitlySet: boolean;
  private status: AiRuntimeStatus = 'idle';
  private serverConfigured = false;
  private serverDefaultModel: string = DEFAULT_AI_CONFIG.model;
  private geminiConfigured = false;
  private geminiDecisionsModel: string = GEMINI_DECISIONS_MODEL;
  private lmStudioOnline = false;
  private lmStudioModels: readonly string[] = [];
  private lmStudioModelDetails: readonly LmStudioModelInfo[] = [];
  private lmStudioModelExplicitlySet = false;
  private activeTarget: ActivePiece | null = null;
  private logs: AiLogEntry[] = [];
  private totalTokens: AiTokenUsage = { input: 0, output: 0 };
  private latencySumMs = 0;
  private latencyCount = 0;
  private completedMoves = 0;
  private staleTurns = 0;

  private activeTurn: ActiveTurn | null = null;
  private stepAccumulatorMs = 0;
  private executedPieceId = -1;
  private singleMoveMode = false;
  private singleMovePieceId: number | null = null;
  private holdingForMove = false;

  private nextLogId = 1;
  private turnSeq = 0;
  private pieceSeq = 1;
  private sawEnginePieceEvent = false;
  private lastRawPieceId = 0;
  private lastPiecesPlaced = -1;

  private lastEmitAt = 0;
  private pendingStreamEmit = false;
  private streamEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  private snapshot: AiSnapshot;

  constructor(options: AiControllerOptions) {
    this.engine = options.engine;
    this.onTargetChange = options.onTargetChange;
    const initial = options.initialConfig;
    this.config = {
      ...DEFAULT_AI_CONFIG,
      ...initial,
      stepIntervalMs: clampStepInterval(
        initial?.stepIntervalMs ?? DEFAULT_AI_CONFIG.stepIntervalMs,
      ),
    };
    this.modelExplicitlySet = initial?.model !== undefined;

    this.unsubscribeEngine = this.engine.subscribe(this.handleEngineEvent);
    this.snapshot = this.buildSnapshot();
  }

  subscribe(listener: (snapshot: AiSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): AiSnapshot {
    return this.snapshot;
  }

  setConfig(patch: Partial<AiConfig>): void {
    if (this.disposed) {
      return;
    }

    if (patch.model !== undefined) {
      this.modelExplicitlySet = true;
    }
    if (patch.lmStudioModel !== undefined) {
      this.lmStudioModelExplicitlySet = true;
    }

    const wasEnabled = this.config.enabled;
    const providerChanged =
      patch.provider !== undefined && patch.provider !== this.config.provider;
    const modelChanged =
      (patch.model !== undefined && patch.model !== this.config.model) ||
      (patch.lmStudioModel !== undefined && patch.lmStudioModel !== this.config.lmStudioModel) ||
      (patch.lmStudioUrl !== undefined && patch.lmStudioUrl !== this.config.lmStudioUrl);
    const nextStepInterval =
      patch.stepIntervalMs !== undefined
        ? clampStepInterval(patch.stepIntervalMs)
        : this.config.stepIntervalMs;

    this.config = {
      ...this.config,
      ...patch,
      stepIntervalMs: nextStepInterval,
    };

    const configClearedError =
      this.status === 'error' &&
      (patch.enabled === true ||
        patch.provider !== undefined ||
        patch.model !== undefined ||
        patch.lmStudioModel !== undefined ||
        patch.lmStudioUrl !== undefined ||
        patch.reasoningEffort !== undefined);

    if (configClearedError) {
      this.status = 'idle';
    }

    if (
      (providerChanged || modelChanged) &&
      this.activeTurn !== null &&
      this.activeTurn.chosenMove === null
    ) {
      this.cancelActiveTurn(false);
      if (this.status !== 'error') {
        this.status = 'idle';
      }
    }

    if (wasEnabled && !this.config.enabled && !this.singleMoveMode) {
      this.cancelActiveTurn(false);
      if (this.status !== 'error') {
        this.status = 'idle';
      }
    }

    this.syncGravityPause();
    this.emitSnapshot(true);
  }

  toggleEnabled(): void {
    this.setConfig({ enabled: !this.config.enabled });
  }

  triggerSingleMove(): void {
    if (this.disposed) {
      return;
    }

    const hud = this.engine.getHudSnapshot();
    if (hud.phase.kind === 'menu' || hud.phase.kind === 'gameover') {
      this.engine.start();
    } else if (hud.phase.kind === 'paused') {
      this.engine.resume();
    } else if (hud.phase.kind === 'confirm_restart') {
      this.engine.cancelRestart();
      if (this.engine.getHudSnapshot().phase.kind === 'paused') {
        this.engine.resume();
      }
    }

    if (this.status === 'error') {
      this.status = 'idle';
    }

    if (!this.config.enabled) {
      this.singleMoveMode = true;
      this.singleMovePieceId = null;
    }

    this.update(0);
    this.emitSnapshot(true);
  }

  clearLogs(): void {
    if (this.disposed) {
      return;
    }
    this.logs = [];
    this.totalTokens = { input: 0, output: 0 };
    this.latencySumMs = 0;
    this.latencyCount = 0;
    this.completedMoves = 0;
    this.staleTurns = 0;
    this.emitSnapshot(true);
  }

  async refreshServerStatus(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const result = await fetchAiServerStatus();
    if (this.disposed) {
      return;
    }
    if (result === null) {
      this.serverConfigured = false;
      this.geminiConfigured = false;
      this.emitSnapshot(true);
      return;
    }
    this.serverConfigured = result.configured;
    this.geminiConfigured = result.geminiConfigured;
    this.geminiDecisionsModel = result.geminiDecisionsModel;
    this.serverDefaultModel = result.defaultModel;
    this.config = {
      ...this.config,
      model: this.modelExplicitlySet ? this.config.model : result.defaultModel,
      lmStudioUrl: result.lmStudioUrl ?? this.config.lmStudioUrl,
      lmStudioModel: this.lmStudioModelExplicitlySet
        ? this.config.lmStudioModel
        : (result.lmStudioModel ?? this.config.lmStudioModel),
    };
    this.emitSnapshot(true);
  }

  async refreshLmStudioModels(baseUrlOverride?: string): Promise<void> {
    if (this.disposed) {
      return;
    }
    const catalog = await fetchLmStudioCatalog(baseUrlOverride ?? this.config.lmStudioUrl);
    if (this.disposed) {
      return;
    }
    this.lmStudioOnline = catalog.online;
    this.lmStudioModels = catalog.models;
    this.lmStudioModelDetails = catalog.modelDetails;

    if (
      catalog.online &&
      catalog.preferredModel !== null &&
      (!this.lmStudioModelExplicitlySet || this.config.lmStudioModel.trim().length === 0)
    ) {
      this.config = {
        ...this.config,
        lmStudioModel: catalog.preferredModel,
      };
    }
    this.emitSnapshot(true);
  }

  update(deltaMs: number): void {
    if (this.disposed) {
      return;
    }

    const safeDelta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
    this.advanceFinishingLocalTurns(safeDelta);

    const frame = this.engine.getRenderFrame();
    const hud = this.engine.getHudSnapshot();

    if (frame.phase !== 'playing' || frame.active === null) {
      const hadActive = this.activeTurn !== null || this.activeTarget !== null;
      this.cancelActiveTurn(false);
      this.singleMoveMode = false;
      this.singleMovePieceId = null;
      this.engine.setGravityPaused(false);
      if (this.status !== 'error' && this.status !== 'idle') {
        this.status = 'idle';
        this.emitSnapshot(true);
      } else if (hadActive) {
        this.emitSnapshot(true);
      }
      return;
    }

    const currentPieceId = this.resolveCurrentPieceId(frame, hud);

    if (this.activeTurn !== null && currentPieceId !== this.activeTurn.pieceId) {
      this.handleStaleOrInterruptedTurn(this.activeTurn);
    }

    if (
      this.singleMoveMode &&
      this.singleMovePieceId !== null &&
      currentPieceId !== this.singleMovePieceId
    ) {
      this.singleMoveMode = false;
      this.singleMovePieceId = null;
    }

    const shouldRun = (this.config.enabled || this.singleMoveMode) && this.status !== 'error';

    const waitForSingleSlotLm =
      this.config.provider === 'lmstudio' && this.finishingControllers.size > 0;

    if (
      shouldRun &&
      !waitForSingleSlotLm &&
      this.activeTurn === null &&
      this.executedPieceId !== currentPieceId
    ) {
      if (this.singleMoveMode && this.singleMovePieceId === null) {
        this.singleMovePieceId = currentPieceId;
      }
      this.startTurn(currentPieceId, frame, hud);
    }

    if (this.activeTurn !== null) {
      if (this.activeTurn.localStream !== null) {
        this.advanceLocalStream(this.activeTurn, safeDelta);
      }
      if (this.activeTurn !== null && this.activeTurn.chosenMove !== null) {
        this.stepExecution(safeDelta);
      }
    }

    const nextStatus: AiRuntimeStatus =
      this.status === 'error'
        ? 'error'
        : this.activeTurn === null
          ? 'idle'
          : this.activeTurn.chosenMove !== null
            ? 'executing'
            : 'thinking';

    if (nextStatus !== this.status) {
      this.status = nextStatus;
      this.emitSnapshot(true);
    }

    this.syncGravityPause();

    if (this.pendingStreamEmit && performance.now() - this.lastEmitAt >= STREAM_EMIT_INTERVAL_MS) {
      this.emitSnapshot(true);
    }
  }

  attach(): void {
    if (!this.disposed) {
      return;
    }
    this.disposed = false;
    this.unsubscribeEngine = this.engine.subscribe(this.handleEngineEvent);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribeEngine?.();
    this.unsubscribeEngine = null;

    if (this.streamEmitTimer !== null) {
      clearTimeout(this.streamEmitTimer);
      this.streamEmitTimer = null;
    }

    this.cancelActiveTurn(false);
    for (const controller of this.finishingControllers) {
      controller.abort();
    }
    this.finishingControllers.clear();
    this.finishingLocalTurns.clear();

    this.setActiveTarget(null);
    this.engine.setGravityPaused(false);
    this.listeners.clear();
  }

  private readonly handleEngineEvent = (event: EngineEvent): void => {
    if (
      event.kind === 'start' ||
      event.kind === 'lock' ||
      event.kind === 'hold' ||
      event.kind === 'gameOver'
    ) {
      this.pieceSeq += 1;
      this.sawEnginePieceEvent = true;
      if (event.kind === 'start' && !this.holdingForMove) {
        this.executedPieceId = -1;
      }
    }
  };

  private resolveCurrentPieceId(frame: RenderFrame, hud: HudSnapshot): number {
    if (frame.active === null) {
      return 0;
    }

    if (this.sawEnginePieceEvent) {
      this.sawEnginePieceEvent = false;
      this.lastRawPieceId = frame.pieceId;
      this.lastPiecesPlaced = hud.stats.piecesPlaced;
      return this.pieceSeq;
    }

    const rawChanged =
      this.lastRawPieceId !== 0 && frame.pieceId !== 0 && frame.pieceId !== this.lastRawPieceId;
    const placedChanged =
      this.lastPiecesPlaced !== -1 && hud.stats.piecesPlaced !== this.lastPiecesPlaced;

    if (rawChanged || placedChanged) {
      this.pieceSeq += 1;
    }

    this.lastRawPieceId = frame.pieceId;
    this.lastPiecesPlaced = hud.stats.piecesPlaced;
    return this.pieceSeq;
  }

  private syncGravityPause(): void {
    const shouldPause = !this.config.realTimeGravity && this.status === 'thinking';
    this.engine.setGravityPaused(shouldPause);
  }

  private setActiveTarget(target: ActivePiece | null): void {
    const unchanged =
      this.activeTarget === target ||
      (this.activeTarget !== null &&
        target !== null &&
        this.activeTarget.kind === target.kind &&
        this.activeTarget.rotation === target.rotation &&
        this.activeTarget.x === target.x &&
        this.activeTarget.y === target.y);
    if (unchanged) {
      return;
    }
    this.activeTarget = target;
    this.onTargetChange?.(target);
  }

  private startTurn(pieceId: number, frame: RenderFrame, hud: HudSnapshot): void {
    if (frame.active === null) {
      return;
    }

    const context: AiBoardContext = {
      pieceId,
      grid: frame.grid,
      active: frame.active,
      hold: hud.hold,
      holdLocked: hud.holdLocked,
      nextQueue: hud.nextQueue,
      level: hud.stats.level,
      score: hud.stats.score,
      lines: hud.stats.lines,
    };

    const provider = this.config.provider;
    const candidates = generateCandidateMoves(
      context,
      provider === 'local' ? undefined : { mode: 'blind' },
    );
    if (candidates.length === 0) {
      return;
    }

    this.turnSeq += 1;
    const logId = this.nextLogId;
    this.nextLogId += 1;

    const startedAt = performance.now();
    const modelLabel =
      provider === 'decisions'
        ? DECISIONS_MODEL
        : provider === 'gemini'
          ? this.geminiDecisionsModel
          : provider === 'lmstudio'
            ? this.config.lmStudioModel
            : provider === 'local'
              ? 'heuristic-v1'
              : this.config.model;

    const entry: AiLogEntry = {
      id: logId,
      turn: this.turnSeq,
      pieceId,
      piece: frame.active.kind,
      provider,
      model: modelLabel,
      status: 'thinking',
      startedAt,
      latencyMs: null,
      tokens: null,
      decision: null,
      metrics: null,
      chosenMove: null,
      actions: [],
      streamText: '',
      errorMessage: null,
    };

    this.logs = [entry, ...this.logs].slice(0, MAX_LOG_ENTRIES);

    const turn: ActiveTurn = {
      logId,
      turnNumber: this.turnSeq,
      pieceId,
      startedAt,
      candidates,
      abortController: new AbortController(),
      outputJsonText: '',
      reasoningText: '',
      chosenMove: null,
      needsHold: false,
      stepsExecuted: 0,
      rotationBlocked: false,
      hardDropped: false,
      streamCompleted: false,
      settled: false,
      usage: null,
      localStream: null,
    };

    this.activeTurn = turn;
    this.stepAccumulatorMs = this.config.stepIntervalMs;
    this.status = 'thinking';
    this.syncGravityPause();
    this.emitSnapshot(true);

    if (provider === 'local') {
      const decision = decideLocally(candidates, context);
      const matched = candidates.find((c) => c.id === decision.moveId) ?? candidates[0];
      if (matched === undefined) {
        return;
      }
      turn.localStream = {
        elapsedMs: 0,
        cursor: 0,
        chunks: buildLocalStreamChunks(matched.id, decision),
        decision: {
          moveId: matched.id,
          goal: decision.goal,
          reason: decision.reason,
        },
        metrics: buildLocalMetrics(candidates, matched),
      };
      return;
    }

    const requestBody: AiDecideRequest = {
      model:
        provider === 'decisions'
          ? DECISIONS_MODEL
          : provider === 'gemini'
            ? this.geminiDecisionsModel
            : provider === 'lmstudio'
              ? this.config.lmStudioModel
              : this.config.model,
      baseUrl: provider === 'lmstudio' ? this.config.lmStudioUrl : undefined,
      reasoningEffort: this.config.reasoningEffort,
      turn: turn.turnNumber,
      piece: context.active.kind,
      hold: context.hold,
      holdLocked: context.holdLocked,
      nextQueue: context.nextQueue,
      level: context.level,
      score: context.score,
      lines: context.lines,
      boardAscii: formatBoardAscii(context.grid),
      candidates,
    };

    if (provider === 'decisions') {
      void this.runDecisionsRequest(
        turn,
        requestBody,
        '/api/ai/decisions',
        DECISIONS_MODEL,
        'OpenAI Decisions',
      );
      return;
    }

    if (provider === 'gemini') {
      void this.runDecisionsRequest(
        turn,
        requestBody,
        '/api/ai/gemini/decisions',
        this.geminiDecisionsModel,
        'Gemini Decisions',
      );
      return;
    }

    if (provider === 'lmstudio') {
      void this.runOpenAiStream(turn, requestBody, '/api/ai/lmstudio/decide');
      return;
    }

    void this.runOpenAiStream(turn, requestBody, '/api/ai/decide');
  }

  private async runDecisionsRequest(
    turn: ActiveTurn,
    payload: AiDecideRequest,
    endpoint: string,
    defaultModel: string,
    providerLabel: string,
  ): Promise<void> {
    try {
      const result = await postDecisionsRequest(payload, turn.abortController.signal, {
        endpoint,
        defaultModel,
        providerLabel,
      });
      if (this.disposed || turn.abortController.signal.aborted || turn.settled) {
        return;
      }
      if (!result.ok) {
        if (!result.aborted) {
          this.handleTurnError(turn, result.error);
        }
        return;
      }

      const parsedDecision = parseDecision(result.data.rawDecision, turn.candidates);
      if (parsedDecision === null) {
        this.handleTurnError(turn, `${providerLabel} retornou jogada fora da lista de candidatos`);
        return;
      }

      this.handleDecisionsResult(
        turn,
        parsedDecision,
        result.data.metrics,
        result.data.usage,
        result.data.model,
      );
    } finally {
      this.finishingControllers.delete(turn.abortController);
    }
  }

  private handleDecisionsResult(
    turn: ActiveTurn,
    decision: AiDecision,
    metrics: AiDecisionMetrics | null,
    usage: AiTokenUsage | null,
    modelUsed: string,
  ): void {
    if (this.disposed || turn.streamCompleted || turn.settled) {
      return;
    }

    turn.streamCompleted = true;
    const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));

    if (usage !== null) {
      this.totalTokens = {
        input: this.totalTokens.input + usage.input,
        output: this.totalTokens.output + usage.output,
      };
    }

    this.latencySumMs += latencyMs;
    this.latencyCount += 1;

    if (turn.chosenMove === null && this.activeTurn === turn) {
      const matched = turn.candidates.find((move) => move.id === decision.moveId);
      if (matched !== undefined) {
        this.beginExecution(turn, matched);
      }
    }

    const isFinished = turn.hardDropped || this.activeTurn !== turn;
    if (isFinished) {
      turn.settled = true;
    }

    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      model: modelUsed,
      status: isFinished ? 'done' : 'executing',
      latencyMs,
      tokens: usage,
      decision,
      metrics,
      streamText: decision.reason,
    }));

    this.emitSnapshot(true);
  }

  private async runOpenAiStream(
    turn: ActiveTurn,
    payload: AiDecideRequest,
    endpoint: string,
  ): Promise<void> {
    try {
      await runSseDecisionStream(endpoint, payload, turn.abortController.signal, {
        shouldStop: () => this.disposed || turn.settled,
        onDelta: (chunk) => {
          turn.outputJsonText += chunk;
          this.updateLogEntry(turn.logId, (entry) => ({
            ...entry,
            streamText: turn.outputJsonText,
          }));
          this.tryLockInEarlyMove(turn);
          this.scheduleStreamNotify();
        },
        onReasoning: (chunk) => {
          turn.reasoningText += chunk;
          if (turn.outputJsonText.length === 0) {
            this.updateLogEntry(turn.logId, (entry) => ({
              ...entry,
              streamText: turn.reasoningText,
            }));
            this.scheduleStreamNotify();
          }
        },
        onUsage: (usage) => {
          turn.usage = usage;
        },
        onDone: (done) => {
          const text = done.text ?? turn.outputJsonText;
          this.handleStreamDone(
            turn,
            text,
            done.usage ?? turn.usage,
            done.model,
            done.metrics,
          );
        },
        onError: (message) => {
          this.handleTurnError(turn, message);
        },
        onStreamEndWithoutDone: () => {
          if (turn.outputJsonText.length > 0) {
            this.handleStreamDone(turn, turn.outputJsonText, turn.usage);
          } else {
            this.handleTurnError(turn, 'Conexão SSE encerrada sem decisão');
          }
        },
      });
    } finally {
      this.finishingControllers.delete(turn.abortController);
    }
  }

  private tryLockInEarlyMove(turn: ActiveTurn): void {
    if (turn.chosenMove !== null || this.activeTurn !== turn) {
      return;
    }
    const earlyMoveId = extractEarlyMoveId(turn.outputJsonText, turn.candidates);
    if (earlyMoveId === null) {
      return;
    }
    const candidate = turn.candidates.find((move) => move.id === earlyMoveId);
    if (candidate === undefined) {
      return;
    }
    this.beginExecution(turn, candidate);
  }

  private beginExecution(turn: ActiveTurn, chosenMove: CandidateMove): void {
    if (turn.chosenMove !== null || this.activeTurn !== turn) {
      return;
    }

    const frame = this.engine.getRenderFrame();
    const hud = this.engine.getHudSnapshot();
    if (frame.phase !== 'playing' || frame.active === null) {
      return;
    }

    const livePieceId = this.resolveCurrentPieceId(frame, hud);
    if (livePieceId !== turn.pieceId) {
      return;
    }

    turn.chosenMove = chosenMove;
    turn.needsHold = chosenMove.useHold;
    turn.stepsExecuted = 0;
    turn.rotationBlocked = false;

    const plannedActions = buildActionPlan(frame.active, chosenMove, chosenMove.useHold);
    this.stepAccumulatorMs = this.config.stepIntervalMs;

    const target: ActivePiece = {
      kind: chosenMove.piece,
      rotation: chosenMove.rotation,
      x: chosenMove.targetX,
      y: chosenMove.landingY,
    };
    this.setActiveTarget(target);

    this.status = 'executing';
    this.syncGravityPause();

    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      status: entry.status === 'done' ? 'done' : 'executing',
      chosenMove,
      actions: [...plannedActions],
    }));

    this.emitSnapshot(true);
  }

  private handleStreamDone(
    turn: ActiveTurn,
    finalText: string,
    usage: AiTokenUsage | null,
    modelOverride?: string,
    metricsOverride?: AiDecisionMetrics,
  ): void {
    if (this.disposed || turn.streamCompleted || turn.settled) {
      return;
    }

    turn.streamCompleted = true;
    const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));

    if (usage !== null) {
      this.totalTokens = {
        input: this.totalTokens.input + usage.input,
        output: this.totalTokens.output + usage.output,
      };
    }

    const parsedDecision = parseDecisionFlexible(finalText, turn.candidates);

    if (parsedDecision === null && turn.chosenMove === null) {
      this.handleTurnError(turn, 'Resposta da IA inválida ou fora da lista de candidatos');
      return;
    }

    this.latencySumMs += latencyMs;
    this.latencyCount += 1;

    let finalDecision: AiDecision;
    if (parsedDecision !== null) {
      finalDecision = parsedDecision;
    } else {
      const executedMove = turn.chosenMove;
      finalDecision = {
        moveId: executedMove !== null ? executedMove.id : 0,
        goal: 'stack',
        reason: 'Jogada executada via streaming antecipado',
      };
    }

    if (turn.chosenMove === null && this.activeTurn === turn) {
      const matched = turn.candidates.find((move) => move.id === finalDecision.moveId);
      if (matched !== undefined) {
        this.beginExecution(turn, matched);
      }
    }

    const isFinished = turn.hardDropped || this.activeTurn !== turn;
    if (isFinished) {
      turn.settled = true;
    }

    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      model: modelOverride ?? entry.model,
      status: isFinished ? 'done' : 'executing',
      latencyMs,
      tokens: usage,
      decision: finalDecision,
      metrics: metricsOverride ?? turn.localStream?.metrics ?? entry.metrics,
      streamText: finalText.length > 0 ? finalText : entry.streamText,
    }));

    this.emitSnapshot(true);
  }

  private handleTurnError(turn: ActiveTurn, message: string): void {
    if (this.disposed || turn.settled) {
      return;
    }
    turn.settled = true;
    const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));

    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      status: 'error',
      latencyMs,
      errorMessage: message,
    }));

    if (this.activeTurn === turn) {
      this.activeTurn = null;
      this.setActiveTarget(null);
      this.status = 'error';
      this.config = { ...this.config, enabled: false };
      this.singleMoveMode = false;
      this.singleMovePieceId = null;
      this.syncGravityPause();
    }

    this.emitSnapshot(true);
  }

  private handleStaleOrInterruptedTurn(turn: ActiveTurn): void {
    turn.abortController.abort();
    this.finishingLocalTurns.delete(turn);
    this.setActiveTarget(null);
    this.activeTurn = null;

    if (!turn.settled) {
      turn.settled = true;
      const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));

      if (turn.chosenMove === null || !turn.streamCompleted) {
        this.staleTurns += 1;
        this.updateLogEntry(turn.logId, (entry) => ({
          ...entry,
          status: 'stale',
          latencyMs,
          errorMessage: 'Peça travou antes da resposta em tempo real',
        }));
      } else {
        this.updateLogEntry(turn.logId, (entry) => ({
          ...entry,
          status: 'done',
          latencyMs: entry.latencyMs ?? latencyMs,
        }));
      }
    }

    this.emitSnapshot(true);
  }

  private cancelActiveTurn(markStale: boolean): void {
    const turn = this.activeTurn;
    if (turn === null) {
      this.setActiveTarget(null);
      return;
    }

    turn.abortController.abort();
    this.activeTurn = null;
    this.setActiveTarget(null);

    if (markStale && !turn.settled) {
      turn.settled = true;
      this.staleTurns += 1;
      const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));
      this.updateLogEntry(turn.logId, (entry) => ({
        ...entry,
        status: 'stale',
        latencyMs,
        errorMessage: 'Peça travou antes da resposta em tempo real',
      }));
    } else if (!turn.settled) {
      turn.settled = true;
      const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));
      this.updateLogEntry(turn.logId, (entry) => ({
        ...entry,
        status: entry.decision !== null ? 'done' : 'stale',
        latencyMs: entry.latencyMs ?? latencyMs,
        errorMessage: entry.decision !== null ? entry.errorMessage : 'Execução interrompida',
      }));
    }
  }

  private advanceLocalStream(turn: ActiveTurn, deltaMs: number): void {
    const local = turn.localStream;
    if (local === null || turn.streamCompleted || turn.settled) {
      return;
    }

    local.elapsedMs += deltaMs;
    let appended = false;

    while (local.cursor < local.chunks.length) {
      const chunk = local.chunks[local.cursor];
      if (chunk === undefined || chunk.atMs > local.elapsedMs) {
        break;
      }
      turn.outputJsonText += chunk.text;
      local.cursor += 1;
      appended = true;
    }

    if (appended) {
      this.updateLogEntry(turn.logId, (entry) => ({
        ...entry,
        streamText: turn.outputJsonText,
      }));
      this.tryLockInEarlyMove(turn);
      this.scheduleStreamNotify();
    }

    if (local.cursor >= local.chunks.length) {
      this.finishingLocalTurns.delete(turn);
      this.handleStreamDone(turn, turn.outputJsonText, null);
    }
  }

  private advanceFinishingLocalTurns(deltaMs: number): void {
    if (this.finishingLocalTurns.size === 0) {
      return;
    }
    for (const turn of Array.from(this.finishingLocalTurns)) {
      this.advanceLocalStream(turn, deltaMs);
    }
  }

  private stepExecution(deltaMs: number): void {
    this.stepAccumulatorMs += deltaMs;

    while (
      this.activeTurn !== null &&
      this.activeTurn.chosenMove !== null &&
      this.stepAccumulatorMs >= this.config.stepIntervalMs
    ) {
      this.stepAccumulatorMs -= this.config.stepIntervalMs;
      this.executeNextStep(this.activeTurn);
    }
  }

  private executeNextStep(turn: ActiveTurn): void {
    const chosenMove = turn.chosenMove;
    if (chosenMove === null) {
      return;
    }

    const frame = this.engine.getRenderFrame();
    if (frame.phase !== 'playing' || frame.active === null) {
      this.cancelActiveTurn(false);
      return;
    }

    if (turn.needsHold) {
      turn.needsHold = false;
      this.holdingForMove = true;
      this.engine.dispatch('hold');
      this.holdingForMove = false;

      const postHoldFrame = this.engine.getRenderFrame();
      const postHoldHud = this.engine.getHudSnapshot();
      const postHoldPieceId = this.resolveCurrentPieceId(postHoldFrame, postHoldHud);
      turn.pieceId = postHoldPieceId;
      if (this.singleMoveMode) {
        this.singleMovePieceId = postHoldPieceId;
      }
      if (postHoldFrame.active !== null) {
        const postHoldActions = buildActionPlan(postHoldFrame.active, chosenMove, false);
        this.updateLogEntry(turn.logId, (entry) => ({
          ...entry,
          actions: ['hold', ...postHoldActions],
        }));
      }
      return;
    }

    const liveActive = frame.active;
    turn.stepsExecuted += 1;

    if (turn.stepsExecuted > MAX_EXECUTION_STEPS) {
      this.finishWithHardDrop(turn);
      return;
    }

    if (liveActive.rotation !== chosenMove.rotation && !turn.rotationBlocked) {
      const diff = (chosenMove.rotation - liveActive.rotation + 4) % 4;
      const rotateAction: GameAction = diff === 3 ? 'rotateCCW' : 'rotateCW';
      this.engine.dispatch(rotateAction);

      const after = this.engine.getRenderFrame().active;
      if (after !== null && after.rotation === liveActive.rotation) {
        if (liveActive.x !== chosenMove.targetX) {
          turn.rotationBlocked = true;
        } else {
          this.finishWithHardDrop(turn);
        }
      }
      return;
    }

    if (liveActive.x !== chosenMove.targetX) {
      const moveAction: GameAction =
        liveActive.x < chosenMove.targetX ? 'moveRight' : 'moveLeft';
      this.engine.dispatch(moveAction);

      const after = this.engine.getRenderFrame().active;
      if (after !== null && after.x === liveActive.x) {
        this.finishWithHardDrop(turn);
      } else if (turn.rotationBlocked) {
        turn.rotationBlocked = false;
      }
      return;
    }

    this.finishWithHardDrop(turn);
  }

  private finishWithHardDrop(turn: ActiveTurn): void {
    const lockedPieceId = turn.pieceId;
    turn.hardDropped = true;
    this.executedPieceId = lockedPieceId;
    this.setActiveTarget(null);
    this.activeTurn = null;
    this.completedMoves += 1;

    if (this.singleMoveMode) {
      this.singleMoveMode = false;
      this.singleMovePieceId = null;
    }

    if (turn.streamCompleted) {
      turn.settled = true;
      this.updateLogEntry(turn.logId, (entry) => ({
        ...entry,
        status: 'done',
      }));
    } else if (turn.localStream !== null) {
      this.finishingLocalTurns.add(turn);
    } else {
      this.finishingControllers.add(turn.abortController);
    }

    this.engine.dispatch('hardDrop');
    this.status = 'idle';
    this.syncGravityPause();
    this.emitSnapshot(true);
  }

  private updateLogEntry(
    logId: number,
    updater: (entry: AiLogEntry) => AiLogEntry,
  ): void {
    const index = this.logs.findIndex((entry) => entry.id === logId);
    if (index === -1) {
      return;
    }
    const existing = this.logs[index];
    if (existing === undefined) {
      return;
    }
    const next = [...this.logs];
    next[index] = updater(existing);
    this.logs = next;
  }

  private scheduleStreamNotify(): void {
    const now = performance.now();
    if (now - this.lastEmitAt >= STREAM_EMIT_INTERVAL_MS) {
      this.emitSnapshot(true);
      return;
    }
    this.pendingStreamEmit = true;
    if (this.streamEmitTimer === null) {
      const waitMs = Math.max(10, STREAM_EMIT_INTERVAL_MS - (now - this.lastEmitAt));
      this.streamEmitTimer = setTimeout(() => {
        this.streamEmitTimer = null;
        if (!this.disposed && this.pendingStreamEmit) {
          this.emitSnapshot(true);
        }
      }, waitMs);
    }
  }

  private buildSnapshot(): AiSnapshot {
    const avgLatencyMs =
      this.latencyCount > 0 ? Math.round(this.latencySumMs / this.latencyCount) : null;
    return {
      config: this.config,
      status: this.status,
      serverConfigured: this.serverConfigured,
      serverDefaultModel: this.serverDefaultModel,
      geminiConfigured: this.geminiConfigured,
      geminiDecisionsModel: this.geminiDecisionsModel,
      lmStudioOnline: this.lmStudioOnline,
      lmStudioModels: this.lmStudioModels,
      lmStudioModelDetails: this.lmStudioModelDetails,
      activeTarget: this.activeTarget,
      logs: this.logs,
      totalTokens: this.totalTokens,
      avgLatencyMs,
      completedMoves: this.completedMoves,
      staleTurns: this.staleTurns,
    };
  }

  private emitSnapshot(immediate: boolean): void {
    if (this.disposed) {
      return;
    }
    if (!immediate) {
      this.scheduleStreamNotify();
      return;
    }
    if (this.streamEmitTimer !== null) {
      clearTimeout(this.streamEmitTimer);
      this.streamEmitTimer = null;
    }
    this.pendingStreamEmit = false;
    this.lastEmitAt = performance.now();
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}
