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
import type { GridPoint } from '../../engine/types';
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
import type { SnakeEngine } from './SnakeEngine';
import {
  decideSnakeRouteLocally,
  formatSnakeBoardAscii,
  isImmediateMoveSafe,
  pickEmergencySafeDirection,
  planSnakeRoutes,
  reanchorSnakeRoute,
} from './snakeAiPlanner';
import type {
  SnakeAiTarget,
  SnakeDirection,
  SnakeEvent,
  SnakeRenderFrame,
  SnakeRoutePlan,
} from './types';

const MAX_LOG_ENTRIES = 40;
const MAX_ACTION_CHIPS = 12;
const STREAM_EMIT_INTERVAL_MS = 70;
const MIN_STEP_INTERVAL_MS = 10;
const MAX_STEP_INTERVAL_MS = 500;

const BADGE_EMERALD = '#4ADE80';
const BADGE_CYAN = '#22D3EE';

const DIRECTION_ARROWS: Readonly<Record<SnakeDirection, string>> = {
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
};

const SNAKE_SYSTEM_GUIDE = [
  'You are an expert real-time Snake AI on an 18x18 grid (x=0..17 left-to-right, y=0..17 top-to-bottom).',
  'Board legend: H = head, o = body, T = tail, * = apple, . = empty.',
  'Each option is a complete multi-step route sequence written as compressed directional runs starting from the head (e.g., "3→ 2↓"); a route reaching the apple stops there and grows the snake by 1.',
  'After each route, apple indicates growth, space counts reachable cells and tail indicates a path to the tail. Prefer short apple routes with an escape path. If trapped, keep space and follow the tail.',
].join(' ');

const SNAKE_DANGER_INSTRUCTION =
  'Is the snake at high risk of trapping itself or running out of safe space on this board?';

const SNAKE_GOALS: readonly GenericAiGoalOption[] = [
  { value: 'clear', description: 'Execute a short route to eat the apple right away.' },
  { value: 'setup_tetris', description: 'Follow a clean multi-step route to collect the apple safely.' },
  { value: 'stack', description: 'Open up space on the grid while keeping options flexible.' },
  { value: 'survive', description: 'Follow the tail or escape tight corridors to avoid getting trapped.' },
];

export interface SnakeAiControllerOptions {
  readonly engine: SnakeEngine;
  readonly initialConfig?: Partial<AiConfig>;
  readonly onTargetChange?: (target: SnakeAiTarget | null) => void;
}

interface ActiveSnakeRouteTurn {
  readonly logId: number;
  readonly turnNumber: number;
  readonly startedAt: number;
  readonly stepId: number;
  readonly foodKey: string;
  readonly routes: readonly SnakeRoutePlan[];
  readonly routeIds: ReadonlySet<number>;
  readonly abortController: AbortController;
  readonly isLmStudio: boolean;
  outputJsonText: string;
  reasoningText: string;
  appliedRoute: SnakeRoutePlan | null;
  streamCompleted: boolean;
  settled: boolean;
  usage: AiTokenUsage | null;
}

function clampStepInterval(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_AI_CONFIG.stepIntervalMs;
  }
  return Math.max(MIN_STEP_INTERVAL_MS, Math.min(MAX_STEP_INTERVAL_MS, Math.round(value)));
}

function buildRouteActionLabels(directions: readonly SnakeDirection[]): readonly string[] {
  if (directions.length <= MAX_ACTION_CHIPS) {
    return directions.map((dir) => DIRECTION_ARROWS[dir]);
  }
  const visible = directions.slice(0, MAX_ACTION_CHIPS - 1).map((dir) => DIRECTION_ARROWS[dir]);
  visible.push(`+${directions.length - (MAX_ACTION_CHIPS - 1)}`);
  return visible;
}

function buildRouteMetaChips(
  route: SnakeRoutePlan,
  executedSteps: number,
): readonly string[] {
  const stepLabel = `${executedSteps} ${executedSteps === 1 ? 'passo' : 'passos'}`;
  const chips: string[] = [stepLabel];
  if (route.eatsFood) {
    chips.push('Come maçã');
  }
  chips.push(`Espaço ${route.postReachableCells}`);
  return chips;
}

function getFoodKey(frame: SnakeRenderFrame): string {
  return `${frame.food.x},${frame.food.y}`;
}

function targetsEqual(a: SnakeAiTarget | null, b: SnakeAiTarget | null): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  if (
    a.direction !== b.direction ||
    a.nextHead.x !== b.nextHead.x ||
    a.nextHead.y !== b.nextHead.y ||
    a.path.length !== b.path.length
  ) {
    return false;
  }
  for (let i = 0; i < a.path.length; i += 1) {
    const pa = a.path[i];
    const pb = b.path[i];
    if (pa === undefined || pb === undefined || pa.x !== pb.x || pa.y !== pb.y) {
      return false;
    }
  }
  return true;
}

export class SnakeAiController {
  private readonly engine: SnakeEngine;
  private readonly onTargetChange?: (target: SnakeAiTarget | null) => void;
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
  private snakeTarget: SnakeAiTarget | null = null;
  private logs: AiLogEntry[] = [];
  private totalTokens: AiTokenUsage = { input: 0, output: 0 };
  private latencySumMs = 0;
  private latencyCount = 0;
  private completedMoves = 0;
  private staleTurns = 0;

  private activeTurn: ActiveSnakeRouteTurn | null = null;
  private plannedDirections: SnakeDirection[] = [];
  private plannedPath: GridPoint[] = [];
  private plannedFoodKey = '';
  private lastObservedStepId = -1;
  private pendingStepFromId: number | null = null;
  private singleRouteMode = false;
  private singleRouteActive = false;

  private nextLogId = 1;
  private turnSeq = 0;
  private lastEmitAt = 0;
  private pendingStreamEmit = false;
  private streamEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private snapshot: AiSnapshot;

  constructor(options: SnakeAiControllerOptions) {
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

    if (providerChanged || modelChanged) {
      this.cancelActiveTurn(false);
      this.clearPlannedRoute();
      if (this.status !== 'error') {
        this.status = 'idle';
      }
    }

    if (wasEnabled && !this.config.enabled && !this.singleRouteMode) {
      this.cancelActiveTurn(false);
      this.clearPlannedRoute();
      if (this.status !== 'error') {
        this.status = 'idle';
      }
    }

    this.syncAutoStepPause();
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
      this.singleRouteMode = true;
      this.singleRouteActive = false;
      this.clearPlannedRoute();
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

  update(_deltaMs: number): void {
    if (this.disposed) {
      return;
    }

    const frame = this.engine.getRenderFrame();

    if (frame.phase !== 'playing' || frame.segments.length === 0) {
      const hadState =
        this.activeTurn !== null ||
        this.snakeTarget !== null ||
        this.plannedDirections.length > 0;
      this.cancelActiveTurn(false);
      this.clearPlannedRoute();
      this.singleRouteMode = false;
      this.singleRouteActive = false;
      this.engine.setAutoStepPaused(false);
      if (this.status !== 'error' && this.status !== 'idle') {
        this.status = 'idle';
        this.emitSnapshot(true);
      } else if (hadState) {
        this.emitSnapshot(true);
      }
      return;
    }

    const foodKey = getFoodKey(frame);

    if (this.plannedDirections.length > 0 && foodKey !== this.plannedFoodKey) {
      this.clearPlannedRoute();
      if (this.singleRouteMode && this.singleRouteActive) {
        this.singleRouteMode = false;
        this.singleRouteActive = false;
      }
    }

    if (frame.stepId !== this.lastObservedStepId) {
      this.lastObservedStepId = frame.stepId;
      this.pendingStepFromId = null;

      if (this.plannedDirections.length > 0) {
        const nextDir = this.plannedDirections.shift();
        this.plannedPath.shift();
        if (nextDir !== undefined) {
          if (!this.isAssisted() || isImmediateMoveSafe(frame, nextDir)) {
            this.engine.setDirection(nextDir);
            this.pendingStepFromId = frame.stepId;
            this.syncTargetFromPlannedQueue(nextDir, frame);
          } else {
            this.clearPlannedRoute();
            const safe = pickEmergencySafeDirection(frame);
            if (safe !== null) {
              this.engine.setDirection(safe);
              this.pendingStepFromId = frame.stepId;
            }
          }
        }
      } else {
        this.setSnakeTarget(null);
        if (this.singleRouteMode && this.singleRouteActive) {
          this.singleRouteMode = false;
          this.singleRouteActive = false;
        }
        if (
          this.isAssisted() &&
          this.activeTurn !== null &&
          this.config.realTimeGravity &&
          !this.singleRouteMode
        ) {
          if (!isImmediateMoveSafe(frame, frame.direction)) {
            const safe = pickEmergencySafeDirection(frame);
            if (safe !== null) {
              this.engine.setDirection(safe);
            }
          }
        }
      }
    }

    if (
      this.activeTurn !== null &&
      this.activeTurn.appliedRoute === null &&
      foodKey !== this.activeTurn.foodKey
    ) {
      this.handleStaleTurn(this.activeTurn, 'Maçã mudou de posição antes da resposta');
    }

    const shouldRun = (this.config.enabled || this.singleRouteMode) && this.status !== 'error';
    const waitSingleSlotLm =
      this.config.provider === 'lmstudio' && this.finishingControllers.size > 0;
    const isExecutingPlan =
      this.plannedDirections.length > 0 || this.pendingStepFromId !== null;

    if (
      shouldRun &&
      !waitSingleSlotLm &&
      this.activeTurn === null &&
      !isExecutingPlan
    ) {
      if (this.singleRouteMode && this.singleRouteActive) {
        this.singleRouteMode = false;
        this.singleRouteActive = false;
      } else {
        if (this.singleRouteMode) {
          this.singleRouteActive = true;
        }
        this.startRouteTurn(frame);
      }
    }

    const nextStatus: AiRuntimeStatus =
      this.status === 'error'
        ? 'error'
        : this.activeTurn !== null && this.activeTurn.appliedRoute === null
          ? 'thinking'
          : this.plannedDirections.length > 0 || this.pendingStepFromId !== null
            ? 'executing'
            : 'idle';

    if (nextStatus !== this.status) {
      this.status = nextStatus;
      this.emitSnapshot(true);
    }

    this.syncAutoStepPause(shouldRun && waitSingleSlotLm && !isExecutingPlan);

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
    this.clearPlannedRoute();
    for (const controller of this.finishingControllers) {
      controller.abort();
    }
    this.finishingControllers.clear();
    if (this.streamEmitTimer !== null) {
      clearTimeout(this.streamEmitTimer);
      this.streamEmitTimer = null;
    }
    this.engine.setAutoStepPaused(false);
    this.listeners.clear();
  }

  private readonly handleEngineEvent = (event: SnakeEvent): void => {
    if (this.disposed) {
      return;
    }
    if (event.kind === 'start') {
      this.cancelActiveTurn(false);
      this.clearPlannedRoute();
      this.lastObservedStepId = -1;
      this.singleRouteActive = false;
      if (this.status === 'error') {
        this.status = 'idle';
      }
      this.emitSnapshot(true);
    } else if (event.kind === 'gameOver') {
      this.cancelActiveTurn(false);
      this.clearPlannedRoute();
      this.singleRouteMode = false;
      this.singleRouteActive = false;
      this.engine.setAutoStepPaused(false);
      if (this.status !== 'error') {
        this.status = 'idle';
      }
      this.emitSnapshot(true);
    }
  };

  private clearPlannedRoute(): void {
    this.plannedDirections = [];
    this.plannedPath = [];
    this.plannedFoodKey = '';
    this.pendingStepFromId = null;
    this.setSnakeTarget(null);
  }

  private syncTargetFromPlannedQueue(currentDir: SnakeDirection, frame: SnakeRenderFrame): void {
    const nextPt = this.plannedPath[0] ?? frame.segments[0];
    if (nextPt === undefined || this.plannedPath.length === 0) {
      this.setSnakeTarget(null);
      return;
    }
    this.setSnakeTarget({
      direction: currentDir,
      nextHead: nextPt,
      path: [...this.plannedPath],
    });
  }

  private setSnakeTarget(target: SnakeAiTarget | null): void {
    if (targetsEqual(this.snakeTarget, target)) {
      return;
    }
    this.snakeTarget = target;
    this.onTargetChange?.(target);
  }

  private isAssisted(): boolean {
    return this.config.provider === 'local';
  }

  private syncAutoStepPause(waitingForModel = false): void {
    const isThinking = this.activeTurn !== null && this.activeTurn.appliedRoute === null;
    const shouldPause =
      (isThinking || waitingForModel) &&
      (!this.config.realTimeGravity || this.singleRouteMode);
    this.engine.setAutoStepPaused(shouldPause);
  }

  private startRouteTurn(frame: SnakeRenderFrame): void {
    const provider = this.config.provider;
    const startedAt = performance.now();
    const routes = planSnakeRoutes(
      frame,
      provider === 'local' ? undefined : { mode: 'blind' },
    );
    if (routes.length === 0) {
      return;
    }

    this.turnSeq += 1;
    const logId = this.nextLogId;
    this.nextLogId += 1;
    const modelLabel =
      provider === 'decisions'
        ? DECISIONS_MODEL
        : provider === 'gemini'
          ? this.geminiDecisionsModel
          : provider === 'lmstudio'
            ? this.config.lmStudioModel
            : provider === 'local'
              ? 'bfs-route-v2'
              : this.config.model;

    const firstRoute = routes[0];
    const initialDir = firstRoute?.directions[0] ?? frame.direction;

    const entry: AiLogEntry = {
      id: logId,
      turn: this.turnSeq,
      pieceId: frame.stepId,
      piece: 'S',
      badgeLabel: DIRECTION_ARROWS[initialDir],
      badgeColor: BADGE_EMERALD,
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

    const turn: ActiveSnakeRouteTurn = {
      logId,
      turnNumber: this.turnSeq,
      startedAt,
      stepId: frame.stepId,
      foodKey: getFoodKey(frame),
      routes,
      routeIds: new Set(routes.map((route) => route.id)),
      abortController: new AbortController(),
      isLmStudio: provider === 'lmstudio',
      outputJsonText: '',
      reasoningText: '',
      appliedRoute: null,
      streamCompleted: false,
      settled: false,
      usage: null,
    };

    this.activeTurn = turn;
    this.status = 'thinking';
    this.syncAutoStepPause();

    if (provider === 'local') {
      const localResult = decideSnakeRouteLocally(routes);
      const chosen = routes.find((route) => route.id === localResult.moveId) ?? routes[0];
      if (chosen !== undefined) {
        const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
        this.latencySumMs += latencyMs;
        this.latencyCount += 1;
        this.applyRouteExecution(turn, chosen);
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
        this.syncAutoStepPause();
        this.emitSnapshot(true);
      }
      return;
    }

    this.emitSnapshot(true);

    const genericOptions: GenericAiOption[] = routes.map((route) => ({
      id: route.id,
      label: `Rota ${route.id} (${route.steps}p)`,
      description: `seq=${route.sequenceCompact} end=(${route.targetCell.x},${route.targetCell.y}) apple=${route.eatsFood} space=${route.postReachableCells} tail=${route.postCanReachTail}`,
      dangerHint: route.isSafe ? (route.postCanReachTail ? 0.1 : 0.65) : 0.98,
    }));

    const payload: GenericAiDecideRequest = {
      gameId: 'snake',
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
      systemGuide: SNAKE_SYSTEM_GUIDE,
      stateSummary: formatSnakeBoardAscii(frame),
      dangerInstruction: SNAKE_DANGER_INSTRUCTION,
      goals: SNAKE_GOALS,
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

  private applyRouteExecution(turn: ActiveSnakeRouteTurn, chosen: SnakeRoutePlan): void {
    if (turn.appliedRoute !== null) {
      return;
    }
    const liveFrame = this.engine.getRenderFrame();
    if (liveFrame.phase !== 'playing' || liveFrame.segments.length === 0) {
      return;
    }

    const anchored = liveFrame.stepId === turn.stepId && chosen.isSafe
      ? chosen
      : reanchorSnakeRoute(liveFrame, chosen, { allowReplan: this.isAssisted() });
    if (anchored === null || anchored.directions.length === 0) {
      this.handleStaleTurn(turn, 'Rota expirou durante o movimento em tempo real');
      return;
    }

    turn.appliedRoute = chosen;
    this.completedMoves += 1;

    const remainingDirs = [...anchored.directions];
    const remainingPath = [...anchored.path];
    const firstDir = remainingDirs.shift();
    const firstCell = remainingPath[0];

    this.plannedDirections = remainingDirs;
    this.plannedPath = remainingPath;
    this.plannedFoodKey = getFoodKey(liveFrame);
    this.lastObservedStepId = liveFrame.stepId;

    if (firstDir !== undefined) {
      this.engine.setDirection(firstDir);
      this.pendingStepFromId = liveFrame.stepId;
      if (firstCell !== undefined) {
        this.setSnakeTarget({
          direction: firstDir,
          nextHead: firstCell,
          path: [...remainingPath],
        });
      }
      if (!this.config.realTimeGravity || this.singleRouteMode) {
        this.engine.setAutoStepPaused(false);
      }
    }

    const executedDirList = anchored.directions;
    const badgeDir = executedDirList[0] ?? liveFrame.direction;

    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      badgeLabel: DIRECTION_ARROWS[badgeDir],
      badgeColor: chosen.eatsFood || chosen.postCanReachTail ? BADGE_EMERALD : BADGE_CYAN,
      metaChips: buildRouteMetaChips(chosen, executedDirList.length),
      actionLabels: buildRouteActionLabels(executedDirList),
      status: turn.streamCompleted ? 'done' : 'executing',
    }));

    this.syncAutoStepPause();
  }

  private async runDecisionsRequest(
    turn: ActiveSnakeRouteTurn,
    payload: GenericAiDecideRequest,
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

      const parsedDecision = parseIndexedDecision(
        result.data.rawDecision,
        turn.routeIds,
        'Rota selecionada.',
      );
      if (parsedDecision === null) {
        this.handleTurnError(turn, `${providerLabel} retornou rota fora da lista`);
        return;
      }

      const chosen = turn.routes.find((route) => route.id === parsedDecision.moveId);
      if (chosen === undefined) {
        this.handleTurnError(turn, 'Rota selecionada não encontrada');
        return;
      }

      const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));
      if (result.data.usage !== null) {
        this.totalTokens = {
          input: this.totalTokens.input + result.data.usage.input,
          output: this.totalTokens.output + result.data.usage.output,
        };
      }
      this.latencySumMs += latencyMs;
      this.latencyCount += 1;

      turn.streamCompleted = true;
      this.applyRouteExecution(turn, chosen);
      if (turn.settled) {
        return;
      }

      turn.settled = true;
      if (this.activeTurn === turn) {
        this.activeTurn = null;
      }

      this.updateLogEntry(turn.logId, (entry) => ({
        ...entry,
        model: result.data.model,
        status: 'done',
        latencyMs,
        tokens: result.data.usage,
        decision: parsedDecision,
        metrics: result.data.metrics,
        streamText: parsedDecision.reason,
      }));

      this.syncAutoStepPause();
      this.emitSnapshot(true);
    } finally {
      this.finishingControllers.delete(turn.abortController);
    }
  }

  private async runSseRequest(
    turn: ActiveSnakeRouteTurn,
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
            streamText: turn.outputJsonText,
          }));
          if (turn.appliedRoute === null && this.activeTurn === turn) {
            const earlyId = extractEarlyIndexedMoveId(turn.outputJsonText, turn.routeIds);
            if (earlyId !== null) {
              const matched = turn.routes.find((route) => route.id === earlyId);
              if (matched !== undefined) {
                this.applyRouteExecution(turn, matched);
                if (this.activeTurn === turn) {
                  this.activeTurn = null;
                  this.finishingControllers.add(turn.abortController);
                }
              }
            }
          }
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
            this.handleTurnError(turn, 'Conexão SSE encerrada sem rota');
          }
        },
      });
    } finally {
      this.finishingControllers.delete(turn.abortController);
    }
  }

  private handleStreamDone(
    turn: ActiveSnakeRouteTurn,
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

    const parsedDecision = parseIndexedDecision(finalText, turn.routeIds, 'Rota selecionada.');
    if (parsedDecision === null && turn.appliedRoute === null) {
      this.handleTurnError(turn, 'Resposta da IA inválida ou fora da lista de rotas');
      return;
    }

    this.latencySumMs += latencyMs;
    this.latencyCount += 1;

    let finalDecision: AiDecision;
    if (parsedDecision !== null) {
      finalDecision = parsedDecision;
    } else {
      finalDecision = {
        moveId: turn.appliedRoute?.id ?? 1,
        goal: 'stack',
        reason: 'Rota executada via streaming antecipado.',
      };
    }

    if (turn.appliedRoute === null && this.activeTurn === turn) {
      const matched = turn.routes.find((route) => route.id === finalDecision.moveId);
      if (matched !== undefined) {
        this.applyRouteExecution(turn, matched);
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

    this.syncAutoStepPause();
    this.emitSnapshot(true);
  }

  private handleStaleTurn(turn: ActiveSnakeRouteTurn, reason: string): void {
    turn.abortController.abort();
    this.finishingControllers.delete(turn.abortController);
    if (this.activeTurn === turn) {
      this.activeTurn = null;
    }
    if (!turn.settled) {
      turn.settled = true;
      const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));
      this.staleTurns += 1;
      this.updateLogEntry(turn.logId, (entry) => ({
        ...entry,
        status: 'stale',
        latencyMs,
        errorMessage: reason,
      }));
    }
    this.syncAutoStepPause();
    this.emitSnapshot(true);
  }

  private handleTurnError(turn: ActiveSnakeRouteTurn, message: string): void {
    if (this.disposed || turn.settled) {
      return;
    }
    turn.settled = true;
    this.finishingControllers.delete(turn.abortController);
    const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));

    this.updateLogEntry(turn.logId, (entry) => ({
      ...entry,
      status: 'error',
      latencyMs,
      errorMessage: message,
    }));

    if (this.activeTurn === turn) {
      this.activeTurn = null;
      this.status = 'error';
      this.config = { ...this.config, enabled: false };
      this.singleRouteMode = false;
      this.singleRouteActive = false;
      this.clearPlannedRoute();
      this.syncAutoStepPause();
    }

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
      activeTarget: null,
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
