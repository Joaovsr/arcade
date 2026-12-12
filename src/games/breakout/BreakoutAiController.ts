import {
  DECISIONS_MODEL,
  DEFAULT_AI_CONFIG,
  GEMINI_DECISIONS_MODEL,
  type AiConfig,
  type AiDecision,
  type AiDecisionMetrics,
  type AiLogEntry,
  type AiRuntimeStatus,
  type AiSnapshot,
  type AiTokenUsage,
  type LmStudioModelInfo,
} from '../../ai/types';
import {
  extractEarlyIndexedMoveId,
  fetchAiServerStatus,
  fetchLmStudioCatalog,
  parseIndexedDecision,
  postDecisionsRequest,
  runSseDecisionStream,
} from '../../platform/aiTransport';
import type {
  GenericAiDecideRequest,
  GenericAiGoalOption,
  GenericAiOption,
} from '../../platform/types';
import {
  decideBreakoutLocally,
  formatBreakoutStateSummary,
  planBreakoutVolleys,
  predictBallIntercept,
} from './breakoutAiPlanner';
import type { BreakoutEngine } from './BreakoutEngine';
import {
  BALL_RADIUS,
  PADDLE_Y,
  WORLD_WIDTH,
  type BreakoutAiTarget,
  type BreakoutEvent,
  type BreakoutRenderFrame,
  type BreakoutVolleyPlan,
} from './types';

export interface BreakoutAiControllerOptions {
  readonly engine: BreakoutEngine;
  readonly initialConfig?: Partial<AiConfig>;
  readonly onTargetChange?: (target: BreakoutAiTarget | null) => void;
}

interface ActiveBreakoutTurn {
  readonly logId: number;
  readonly turnNumber: number;
  readonly volleyId: number;
  readonly startedAt: number;
  readonly plans: readonly BreakoutVolleyPlan[];
  readonly planIds: ReadonlySet<number>;
  readonly abortController: AbortController;
  readonly isLmStudio: boolean;
  outputJsonText: string;
  reasoningText: string;
  appliedPlan: BreakoutVolleyPlan | null;
  streamCompleted: boolean;
  settled: boolean;
  usage: AiTokenUsage | null;
}

const MAX_LOG_ENTRIES = 60;
const STREAM_EMIT_INTERVAL_MS = 60;
const BADGE_AMBER = '#F59E0B';
const BADGE_CYAN = '#22D3EE';
const BADGE_EMERALD = '#34D399';

const BREAKOUT_GOALS: readonly GenericAiGoalOption[] = [
  { value: 'clear', description: 'quebrar tijolos de alto valor ou finalizar fileiras' },
  { value: 'setup_tetris', description: 'abrir túnel até o teto para rebote contínuo acima dos tijolos' },
  { value: 'stack', description: 'enfraquecer tijolos blindados ou manter controle do ângulo' },
  { value: 'survive', description: 'garantir defesa segura no centro da raquete' },
];

const BREAKOUT_SYSTEM_GUIDE = [
  'You are an expert real-time Breakout arcade AI.',
  'The brick field has 6 rows (R1=top high-value..R6=bottom) and 10 columns (0..9 left-to-right): #=2HP armored brick, *=1HP brick, .=empty.',
  'Each shuffled candidate option specifies the horizontal paddle target (raqueteX 0%..100%), ball-to-paddle impact offset (-1.00..+1.00), resulting launch angle (ang in degrees, negative=left, positive=right), and neutral raycast first contact (impacto: brick coordinate+HP or top ceiling).',
  'Evaluate the board geometry and candidate trajectories yourself and choose the moveId that best clears high rows, weakens armored bricks, or opens a top tunnel while keeping reliable paddle control.',
].join(' ');

const BREAKOUT_DANGER_INSTRUCTION =
  'Estimate the probability that the ball is at high risk of slipping past the paddle on this volley.';

function clampStepInterval(ms: number): number {
  if (!Number.isFinite(ms)) {
    return DEFAULT_AI_CONFIG.stepIntervalMs;
  }
  return Math.max(0, Math.min(250, Math.round(ms)));
}

function buildPlanMetaChips(plan: BreakoutVolleyPlan): readonly string[] {
  const pctX = Math.round((plan.targetPaddleX / WORLD_WIDTH) * 100);
  const chips: string[] = [`Raquete ${pctX}%`];
  if (plan.breaksBrick) {
    chips.push('Quebra tijolo');
  } else if (plan.reachesTopGap) {
    chips.push('Túnel topo');
  } else if (plan.hitsBrick) {
    chips.push('Acerta tijolo');
  }
  chips.push(`Margem ${Math.round(plan.safetyMargin * 100)}%`);
  return chips;
}

function buildPlanActionLabels(plan: BreakoutVolleyPlan): readonly string[] {
  const shiftLabel =
    plan.hitOffset < -0.15 ? '←' : plan.hitOffset > 0.15 ? '→' : '•';
  return [shiftLabel, plan.arrow];
}

function formatNeutralPlanDescription(plan: BreakoutVolleyPlan): string {
  const pctX = Math.round((plan.targetPaddleX / WORLD_WIDTH) * 100);
  const offsetSign = plan.hitOffset > 0.005 ? '+' : '';
  const offsetStr = `${offsetSign}${plan.hitOffset.toFixed(2)}`;
  const angleSign = plan.bounceAngleDeg > 0 ? '+' : '';
  const angleStr = `${angleSign}${plan.bounceAngleDeg}°`;
  const impactPct = Math.round((plan.impactX / WORLD_WIDTH) * 100);
  const impactStr =
    plan.hitsBrick && plan.brickRow !== null && plan.brickCol !== null
      ? `tijolo(R${plan.brickRow + 1}C${plan.brickCol} ${plan.brickHp ?? 1}HP)`
      : plan.reachesTopGap
        ? `teto(X=${impactPct}%)`
        : `campo(X=${impactPct}%)`;
  return `raqueteX=${pctX}% offset=${offsetStr} ang=${angleStr} impacto=${impactStr}`;
}

function isBallClearedBelowBrickZone(frame: BreakoutRenderFrame): boolean {
  let lowestBrickBottom = 0;
  for (const brick of frame.bricks) {
    const bottom = brick.y + brick.height;
    if (bottom > lowestBrickBottom) {
      lowestBrickBottom = bottom;
    }
  }
  const triggerY = Math.min(lowestBrickBottom + BALL_RADIUS, PADDLE_Y - 140);
  return frame.ball.y >= triggerY;
}

export class BreakoutAiController {
  private readonly engine: BreakoutEngine;
  private readonly onTargetChange?: (target: BreakoutAiTarget | null) => void;
  private readonly listeners = new Set<(snapshot: AiSnapshot) => void>();
  private unsubscribeEngine: (() => void) | null;
  private readonly finishingControllers = new Set<AbortController>();

  private config: AiConfig;
  private modelExplicitlySet: boolean;
  private lmStudioModelExplicitlySet: boolean;
  private status: AiRuntimeStatus = 'idle';
  private serverConfigured = false;
  private serverDefaultModel: string = DEFAULT_AI_CONFIG.model;
  private geminiConfigured = false;
  private geminiDecisionsModel: string = GEMINI_DECISIONS_MODEL;
  private lmStudioOnline = false;
  private lmStudioModels: readonly string[] = [];
  private lmStudioModelDetails: readonly LmStudioModelInfo[] = [];
  private target: BreakoutAiTarget | null = null;
  private logs: AiLogEntry[] = [];
  private totalTokens: AiTokenUsage = { input: 0, output: 0 };
  private latencySumMs = 0;
  private latencyCount = 0;
  private completedMoves = 0;
  private staleTurns = 0;

  private activeTurn: ActiveBreakoutTurn | null = null;
  private lastPlannedVolleyId = -1;
  private singleVolleyMode = false;
  private singleVolleyActive = false;

  private nextLogId = 1;
  private turnSeq = 0;
  private lastEmitAt = 0;
  private pendingStreamEmit = false;
  private streamEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private snapshot: AiSnapshot;

  constructor(options: BreakoutAiControllerOptions) {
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
    this.lmStudioModelExplicitlySet = initial?.lmStudioModel !== undefined;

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

    const prevProvider = this.config.provider;
    const prevEnabled = this.config.enabled;
    const prevLmUrl = this.config.lmStudioUrl;

    if (patch.model !== undefined) {
      this.modelExplicitlySet = true;
    }
    if (patch.lmStudioModel !== undefined) {
      this.lmStudioModelExplicitlySet = true;
    }

    const nextModel =
      patch.model !== undefined && patch.model.trim().length > 0
        ? patch.model.trim()
        : this.config.model;
    const nextLmUrl =
      patch.lmStudioUrl !== undefined && patch.lmStudioUrl.trim().length > 0
        ? patch.lmStudioUrl.trim()
        : this.config.lmStudioUrl;
    const nextLmModel =
      patch.lmStudioModel !== undefined && patch.lmStudioModel.trim().length > 0
        ? patch.lmStudioModel.trim()
        : this.config.lmStudioModel;

    this.config = {
      ...this.config,
      ...patch,
      model: nextModel,
      lmStudioUrl: nextLmUrl,
      lmStudioModel: nextLmModel,
      stepIntervalMs:
        patch.stepIntervalMs !== undefined
          ? clampStepInterval(patch.stepIntervalMs)
          : this.config.stepIntervalMs,
    };

    if (!this.config.enabled && prevEnabled) {
      this.singleVolleyMode = false;
      this.singleVolleyActive = false;
      this.cancelActiveTurn(false);
      this.engine.setTargetPaddleX(null);
      this.engine.setPhysicsPausedForAi(false);
      this.setTarget(null);
      this.status = 'idle';
    } else if (this.config.enabled && !prevEnabled) {
      this.singleVolleyMode = false;
      this.singleVolleyActive = false;
      if (this.status === 'error') {
        this.status = 'idle';
      }
      this.lastPlannedVolleyId = -1;
    }

    if (patch.provider !== undefined && patch.provider !== prevProvider) {
      this.cancelActiveTurn(false);
      this.engine.setPhysicsPausedForAi(false);
      this.lastPlannedVolleyId = -1;
      if (this.status === 'error') {
        this.status = 'idle';
      }
      if (patch.provider === 'lmstudio') {
        void this.refreshLmStudioModels();
      }
    }

    if (patch.lmStudioUrl !== undefined && nextLmUrl !== prevLmUrl) {
      void this.refreshLmStudioModels(nextLmUrl);
    }

    this.syncPhysicsPause();
    this.emitSnapshot(true);
  }

  toggleEnabled(): void {
    this.setConfig({ enabled: !this.config.enabled });
  }

  triggerSingleMove(): void {
    if (this.disposed) {
      return;
    }
    const frame = this.engine.getRenderFrame();
    if (frame.phase !== 'playing') {
      this.engine.start();
    }
    const live = this.engine.getRenderFrame();
    if (live.ball.docked) {
      this.engine.launchBall();
    }
    if (this.status === 'error') {
      this.status = 'idle';
    }
    this.singleVolleyMode = true;
    this.singleVolleyActive = false;
    this.lastPlannedVolleyId = -1;
    this.update(0);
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

  update(_deltaMs: number): void {
    if (this.disposed) {
      return;
    }

    const frame = this.engine.getRenderFrame();

    if (frame.phase !== 'playing') {
      const hadState = this.activeTurn !== null || this.target !== null;
      this.cancelActiveTurn(false);
      this.singleVolleyMode = false;
      this.singleVolleyActive = false;
      this.engine.setTargetPaddleX(null);
      this.engine.setPhysicsPausedForAi(false);
      this.setTarget(null);
      if (this.status !== 'error' && this.status !== 'idle') {
        this.status = 'idle';
        this.emitSnapshot(true);
      } else if (hadState) {
        this.emitSnapshot(true);
      }
      return;
    }

    const shouldRun = (this.config.enabled || this.singleVolleyMode) && this.status !== 'error';
    if (!shouldRun) {
      return;
    }

    if (frame.ball.docked) {
      this.engine.launchBall();
      return;
    }

    if (
      this.isAssisted() &&
      this.activeTurn !== null &&
      this.activeTurn.appliedPlan === null &&
      this.config.realTimeGravity &&
      !this.singleVolleyMode
    ) {
      const safeIntercept = predictBallIntercept(frame);
      this.engine.setTargetPaddleX(safeIntercept.interceptX);
    }

    const waitSingleSlotLm =
      this.config.provider === 'lmstudio' && this.finishingControllers.size > 0;
    const readyForVolleyPlan =
      this.singleVolleyMode || isBallClearedBelowBrickZone(frame);

    const needsPlan =
      frame.ball.vy > 0 &&
      readyForVolleyPlan &&
      frame.volleyId !== this.lastPlannedVolleyId &&
      this.activeTurn === null &&
      !waitSingleSlotLm;

    if (needsPlan) {
      if (this.singleVolleyMode && this.singleVolleyActive) {
        this.singleVolleyMode = false;
        this.singleVolleyActive = false;
      } else {
        if (this.singleVolleyMode) {
          this.singleVolleyActive = true;
        }
        this.startVolleyTurn(frame);
      }
    }

    const nextStatus: AiRuntimeStatus =
      this.status === 'error'
        ? 'error'
        : this.activeTurn !== null && this.activeTurn.appliedPlan === null
          ? 'thinking'
          : this.target !== null
            ? 'executing'
            : 'idle';

    if (nextStatus !== this.status) {
      this.status = nextStatus;
      this.emitSnapshot(true);
    }

    this.syncPhysicsPause();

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
    this.cancelActiveTurn(false);
    for (const controller of this.finishingControllers) {
      controller.abort();
    }
    this.finishingControllers.clear();
    if (this.streamEmitTimer !== null) {
      clearTimeout(this.streamEmitTimer);
      this.streamEmitTimer = null;
    }
    this.engine.setTargetPaddleX(null);
    this.engine.setPhysicsPausedForAi(false);
    this.setTarget(null);
    this.listeners.clear();
  }

  private readonly handleEngineEvent = (event: BreakoutEvent): void => {
    if (this.disposed) {
      return;
    }
    if (event.kind === 'start' || event.kind === 'levelClear' || event.kind === 'lifeLost') {
      this.cancelActiveTurn(false);
      this.lastPlannedVolleyId = -1;
      this.setTarget(null);
      this.engine.setTargetPaddleX(null);
      if (event.kind === 'start' && this.status === 'error') {
        this.status = 'idle';
      }
      this.emitSnapshot(true);
    } else if (event.kind === 'paddleHit') {
      if (this.singleVolleyMode && this.singleVolleyActive) {
        this.singleVolleyMode = false;
        this.singleVolleyActive = false;
      }
      this.setTarget(null);
    } else if (event.kind === 'gameOver') {
      this.cancelActiveTurn(false);
      this.singleVolleyMode = false;
      this.singleVolleyActive = false;
      this.engine.setTargetPaddleX(null);
      this.engine.setPhysicsPausedForAi(false);
      this.setTarget(null);
      if (this.status !== 'error') {
        this.status = 'idle';
      }
      this.emitSnapshot(true);
    }
  };

  private setTarget(next: BreakoutAiTarget | null): void {
    this.target = next;
    this.onTargetChange?.(next);
  }

  private isAssisted(): boolean {
    return this.config.provider === 'local';
  }

  private syncPhysicsPause(): void {
    const frame = this.engine.getRenderFrame();
    const isThinking = this.activeTurn !== null && this.activeTurn.appliedPlan === null;
    const shouldPause =
      frame.phase === 'playing' &&
      isThinking &&
      (!this.config.realTimeGravity || this.singleVolleyMode);
    this.engine.setPhysicsPausedForAi(shouldPause);
  }

  private startVolleyTurn(frame: BreakoutRenderFrame): void {
    const provider = this.config.provider;
    const plans = planBreakoutVolleys(
      frame,
      provider === 'local' ? undefined : { mode: 'blind' },
    );
    if (plans.length === 0) {
      return;
    }

    this.lastPlannedVolleyId = frame.volleyId;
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
              ? 'trajectory-v1'
              : this.config.model;

    const entry: AiLogEntry = {
      id: logId,
      turn: this.turnSeq,
      pieceId: frame.volleyId,
      piece: 'I',
      badgeLabel: plans[0]?.arrow ?? '↑',
      badgeColor: BADGE_AMBER,
      metaChips: [],
      actionLabels: [],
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

    const turn: ActiveBreakoutTurn = {
      logId,
      turnNumber: this.turnSeq,
      volleyId: frame.volleyId,
      startedAt,
      plans,
      planIds: new Set(plans.map((plan) => plan.id)),
      abortController: new AbortController(),
      isLmStudio: provider === 'lmstudio',
      outputJsonText: '',
      reasoningText: '',
      appliedPlan: null,
      streamCompleted: false,
      settled: false,
      usage: null,
    };

    this.activeTurn = turn;
    this.status = 'thinking';
    this.syncPhysicsPause();

    if (provider === 'local') {
      const localResult = decideBreakoutLocally(plans);
      const chosen = plans.find((plan) => plan.id === localResult.moveId) ?? plans[0];
      if (chosen !== undefined) {
        const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
        this.latencySumMs += latencyMs;
        this.latencyCount += 1;
        this.applyPlanExecution(turn, chosen);
        turn.streamCompleted = true;
        turn.settled = true;
        this.activeTurn = null;
        this.updateLogEntry(logId, (item) => ({
          ...item,
          status: 'done',
          latencyMs,
          decision: {
            moveId: chosen.id,
            goal: localResult.goal,
            reason: localResult.reason,
          },
          metrics: localResult.metrics,
          streamText: localResult.reason,
        }));
        this.syncPhysicsPause();
        this.emitSnapshot(true);
      }
      return;
    }

    this.emitSnapshot(true);

    const genericOptions: GenericAiOption[] = plans.map((plan) => ({
      id: plan.id,
      label: `Opção ${plan.id}`,
      description: formatNeutralPlanDescription(plan),
      dangerHint: Math.max(0.05, Math.min(0.95, 1 - plan.safetyMargin)),
    }));

    const payload: GenericAiDecideRequest = {
      gameId: 'breakout',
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
      systemGuide: BREAKOUT_SYSTEM_GUIDE,
      stateSummary: formatBreakoutStateSummary(frame),
      dangerInstruction: BREAKOUT_DANGER_INSTRUCTION,
      goals: BREAKOUT_GOALS,
      options: genericOptions,
    };

    if (provider === 'decisions') {
      void this.runDecisionsRequest(
        turn,
        payload,
        '/api/ai/decisions',
        DECISIONS_MODEL,
        'OpenAI Decisions',
      );
      return;
    }

    if (provider === 'gemini') {
      void this.runDecisionsRequest(
        turn,
        payload,
        '/api/ai/gemini/decisions',
        this.geminiDecisionsModel,
        'Gemini Decisions',
      );
      return;
    }

    const endpoint = provider === 'lmstudio' ? '/api/ai/lmstudio/decide' : '/api/ai/decide';
    void this.runSseRequest(turn, payload, endpoint);
  }

  private applyPlanExecution(turn: ActiveBreakoutTurn, chosen: BreakoutVolleyPlan): void {
    if (turn.appliedPlan !== null) {
      return;
    }
    const live = this.engine.getRenderFrame();
    if (live.phase !== 'playing') {
      return;
    }
    if (live.volleyId !== turn.volleyId && live.ball.vy < 0) {
      this.handleStaleTurn(turn, 'Bola já rebateu antes da resposta');
      return;
    }

    turn.appliedPlan = chosen;
    this.completedMoves += 1;
    this.engine.setTargetPaddleX(chosen.targetPaddleX);
    this.setTarget({
      targetPaddleX: chosen.targetPaddleX,
      interceptX: chosen.interceptX,
      strategy: chosen.strategy,
      arrow: chosen.arrow,
      pathPoints: chosen.pathPoints,
    });

    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      badgeLabel: chosen.arrow,
      badgeColor: chosen.breaksBrick
        ? BADGE_EMERALD
        : chosen.reachesTopGap
          ? BADGE_CYAN
          : BADGE_AMBER,
      metaChips: buildPlanMetaChips(chosen),
      actionLabels: buildPlanActionLabels(chosen),
      status: turn.streamCompleted ? 'done' : 'executing',
    }));

    this.syncPhysicsPause();
  }

  private async runDecisionsRequest(
    turn: ActiveBreakoutTurn,
    payload: GenericAiDecideRequest,
    endpoint: string,
    defaultModel: string,
    providerLabel: string,
  ): Promise<void> {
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

    const decision = parseIndexedDecision(
      result.data.rawDecision,
      turn.planIds,
      'Ângulo selecionado.',
    );
    if (decision === null) {
      this.handleTurnError(turn, `${providerLabel} API retornou opção inválida.`);
      return;
    }

    const chosen = turn.plans.find((plan) => plan.id === decision.moveId);
    if (chosen === undefined) {
      this.handleTurnError(turn, 'Plano selecionado não encontrado.');
      return;
    }

    const usage = result.data.usage;
    if (usage !== null) {
      turn.usage = usage;
      this.totalTokens = {
        input: this.totalTokens.input + usage.input,
        output: this.totalTokens.output + usage.output,
      };
    }

    const latencyMs =
      result.data.latencyMs ?? Math.max(1, Math.round(performance.now() - turn.startedAt));
    this.latencySumMs += latencyMs;
    this.latencyCount += 1;

    turn.streamCompleted = true;
    this.applyPlanExecution(turn, chosen);

    if (!turn.settled) {
      turn.settled = true;
      if (this.activeTurn === turn) {
        this.activeTurn = null;
      }
      this.updateLogEntry(turn.logId, (entry) => ({
        ...entry,
        model: result.data.model,
        status: 'done',
        latencyMs,
        tokens: usage,
        decision,
        metrics: result.data.metrics,
        streamText: decision.reason,
      }));
    }

    this.syncPhysicsPause();
    this.emitSnapshot(true);
  }

  private async runSseRequest(
    turn: ActiveBreakoutTurn,
    payload: GenericAiDecideRequest,
    endpoint: string,
  ): Promise<void> {
    if (turn.isLmStudio) {
      this.finishingControllers.add(turn.abortController);
    }
    try {
      await runSseDecisionStream(endpoint, payload, turn.abortController.signal, {
        shouldStop: () => this.disposed || turn.settled,
        onDelta: (chunk) => {
          turn.outputJsonText += chunk;
          this.updateLogEntry(turn.logId, (entry) => ({
            ...entry,
            streamText: turn.outputJsonText.slice(-260),
          }));
          if (turn.appliedPlan === null && this.activeTurn === turn) {
            const earlyId = extractEarlyIndexedMoveId(turn.outputJsonText, turn.planIds);
            if (earlyId !== null) {
              const earlyPlan = turn.plans.find((plan) => plan.id === earlyId);
              if (earlyPlan !== undefined) {
                this.applyPlanExecution(turn, earlyPlan);
                if (this.activeTurn === turn) {
                  this.activeTurn = null;
                  this.finishingControllers.add(turn.abortController);
                }
              }
            }
          }
          this.scheduleStreamEmit();
        },
        onReasoning: (chunk) => {
          turn.reasoningText += chunk;
          if (turn.outputJsonText.length === 0) {
            this.updateLogEntry(turn.logId, (entry) => ({
              ...entry,
              streamText: turn.reasoningText.slice(-260),
            }));
            this.scheduleStreamEmit();
          }
        },
        onUsage: (usage) => {
          turn.usage = usage;
        },
        onDone: (done) => {
          const rawDecision =
            done.decision !== undefined ? done.decision : (done.text ?? turn.outputJsonText);
          this.finalizeSseTurn(
            turn,
            rawDecision,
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
            this.finalizeSseTurn(turn, turn.outputJsonText, turn.usage);
          } else {
            this.handleTurnError(turn, 'Conexão SSE encerrada sem decisão.');
          }
        },
      });
    } finally {
      this.finishingControllers.delete(turn.abortController);
    }
  }

  private finalizeSseTurn(
    turn: ActiveBreakoutTurn,
    rawDecision: unknown,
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
      turn.usage = usage;
      this.totalTokens = {
        input: this.totalTokens.input + usage.input,
        output: this.totalTokens.output + usage.output,
      };
    }

    const parsedDecision = parseIndexedDecision(
      rawDecision,
      turn.planIds,
      'Ângulo selecionado.',
    );
    if (parsedDecision === null && turn.appliedPlan === null) {
      this.handleTurnError(turn, 'Modelo não retornou uma opção válida.');
      return;
    }

    this.latencySumMs += latencyMs;
    this.latencyCount += 1;

    const finalDecision: AiDecision = parsedDecision ?? {
      moveId: turn.appliedPlan?.id ?? 1,
      goal: 'stack',
      reason: 'Ângulo aplicado via streaming antecipado.',
    };

    if (turn.appliedPlan === null && this.activeTurn === turn) {
      const matched = turn.plans.find((plan) => plan.id === finalDecision.moveId);
      if (matched !== undefined) {
        this.applyPlanExecution(turn, matched);
      }
    }

    if (turn.settled) {
      return;
    }

    turn.settled = true;
    if (this.activeTurn === turn) {
      this.activeTurn = null;
    }

    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      model: modelOverride ?? entry.model,
      status: 'done',
      latencyMs,
      tokens: usage,
      decision: finalDecision,
      metrics: metricsOverride ?? entry.metrics,
      streamText: finalDecision.reason,
    }));

    this.syncPhysicsPause();
    this.emitSnapshot(true);
  }

  private handleStaleTurn(turn: ActiveBreakoutTurn, message: string): void {
    if (turn.settled) {
      return;
    }
    turn.settled = true;
    this.staleTurns += 1;
    if (this.activeTurn === turn) {
      this.activeTurn = null;
    }
    turn.abortController.abort();
    this.finishingControllers.delete(turn.abortController);
    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      status: 'stale',
      latencyMs: Math.max(1, Math.round(performance.now() - turn.startedAt)),
      errorMessage: message,
    }));
    this.syncPhysicsPause();
    this.emitSnapshot(true);
  }

  private handleTurnError(turn: ActiveBreakoutTurn, message: string): void {
    if (turn.settled) {
      return;
    }
    turn.settled = true;
    turn.abortController.abort();
    this.finishingControllers.delete(turn.abortController);
    if (this.activeTurn === turn) {
      this.activeTurn = null;
    }
    this.singleVolleyMode = false;
    this.singleVolleyActive = false;
    this.config = { ...this.config, enabled: false };
    this.status = 'error';
    this.engine.setTargetPaddleX(null);
    this.engine.setPhysicsPausedForAi(false);
    this.setTarget(null);
    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      status: 'error',
      latencyMs: Math.max(1, Math.round(performance.now() - turn.startedAt)),
      errorMessage: message,
    }));
    this.emitSnapshot(true);
  }

  private cancelActiveTurn(markStale: boolean): void {
    const turn = this.activeTurn;
    if (turn === null) {
      return;
    }
    turn.abortController.abort();
    this.finishingControllers.delete(turn.abortController);
    this.activeTurn = null;

    if (!turn.settled) {
      turn.settled = true;
      if (markStale) {
        const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));
        this.staleTurns += 1;
        this.updateLogEntry(turn.logId, (entry) => ({
          ...entry,
          status: 'stale',
          latencyMs,
          errorMessage: 'Turno interrompido antes da resposta',
        }));
      } else {
        this.logs = this.logs.filter((entry) => entry.id !== turn.logId);
      }
    }
  }

  private updateLogEntry(logId: number, updater: (entry: AiLogEntry) => AiLogEntry): void {
    const idx = this.logs.findIndex((item) => item.id === logId);
    if (idx === -1) {
      return;
    }
    const next = [...this.logs];
    next[idx] = updater(next[idx]!);
    this.logs = next;
  }

  private scheduleStreamEmit(): void {
    const elapsed = performance.now() - this.lastEmitAt;
    if (elapsed >= STREAM_EMIT_INTERVAL_MS) {
      this.emitSnapshot(true);
      return;
    }
    this.pendingStreamEmit = true;
    if (this.streamEmitTimer === null) {
      this.streamEmitTimer = setTimeout(() => {
        this.streamEmitTimer = null;
        if (!this.disposed && this.pendingStreamEmit) {
          this.emitSnapshot(true);
        }
      }, STREAM_EMIT_INTERVAL_MS - elapsed);
    }
  }

  private buildSnapshot(): AiSnapshot {
    return {
      config: { ...this.config },
      status: this.status,
      serverConfigured: this.serverConfigured,
      serverDefaultModel: this.serverDefaultModel,
      geminiConfigured: this.geminiConfigured,
      geminiDecisionsModel: this.geminiDecisionsModel,
      lmStudioOnline: this.lmStudioOnline,
      lmStudioModels: this.lmStudioModels,
      lmStudioModelDetails: this.lmStudioModelDetails,
      activeTarget: null,
      logs: this.logs,
      totalTokens: { ...this.totalTokens },
      avgLatencyMs:
        this.latencyCount > 0 ? Math.round(this.latencySumMs / this.latencyCount) : null,
      completedMoves: this.completedMoves,
      staleTurns: this.staleTurns,
    };
  }

  private emitSnapshot(immediate: boolean): void {
    if (this.disposed) {
      return;
    }
    if (immediate) {
      this.pendingStreamEmit = false;
      this.lastEmitAt = performance.now();
    }
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}
