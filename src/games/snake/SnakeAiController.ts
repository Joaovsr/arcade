import {
  DECISIONS_MODEL,
  DEFAULT_AI_CONFIG,
  type AiConfig,
  type AiDecision,
  type AiDecisionMetrics,
  type AiGoal,
  type AiLogEntry,
  type AiMoveProbability,
  type AiRuntimeStatus,
  type AiSnapshot,
  type AiTokenUsage,
  type LmStudioModelInfo,
} from '../../ai/types';
import type { GridPoint } from '../../engine/types';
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
const EARLY_MOVE_ID_PATTERN = /"moveId"\s*:\s*(\d+)(?=[,}\s])/;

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
  'Simulate the candidate routes on the board yourself and choose the moveId that collects the apple without trapping the snake afterwards.',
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
  readonly foodKey: string;
  readonly routes: readonly SnakeRoutePlan[];
  readonly abortController: AbortController;
  readonly isLmStudio: boolean;
  outputJsonText: string;
  reasoningText: string;
  appliedRoute: SnakeRoutePlan | null;
  streamCompleted: boolean;
  settled: boolean;
  usage: AiTokenUsage | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  return error instanceof Error && error.name === 'AbortError';
}

function clampStepInterval(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_AI_CONFIG.stepIntervalMs;
  }
  return Math.max(MIN_STEP_INTERVAL_MS, Math.min(MAX_STEP_INTERVAL_MS, Math.round(value)));
}

function normalizeGoal(value: unknown): AiGoal {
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

function parseJsonLoose(input: string): unknown {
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

function parseRouteDecision(
  raw: unknown,
  routes: readonly SnakeRoutePlan[],
): AiDecision | null {
  const parsed: unknown = typeof raw === 'string' ? parseJsonLoose(raw) : raw;
  if (!isRecord(parsed)) {
    return null;
  }
  const moveId = parsed.moveId;
  if (typeof moveId !== 'number' || !Number.isInteger(moveId)) {
    return null;
  }
  if (!routes.some((route) => route.id === moveId)) {
    return null;
  }
  const goal = normalizeGoal(parsed.goal);
  const rawReason = parsed.reason;
  const trimmedReason = typeof rawReason === 'string' ? rawReason.trim() : '';
  return {
    moveId,
    goal,
    reason: trimmedReason.length > 0 ? trimmedReason : 'Rota selecionada.',
  };
}

function extractEarlyRouteId(
  partialJson: string,
  routes: readonly SnakeRoutePlan[],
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
  return routes.some((route) => route.id === moveId) ? moveId : null;
}

function parseTokenUsage(raw: unknown): AiTokenUsage | null {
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

function parseDecisionMetrics(raw: unknown): AiDecisionMetrics | null {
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
  private readonly unsubscribeEngine: () => void;
  private readonly finishingControllers = new Set<AbortController>();

  private config: AiConfig;
  private modelExplicitlySet: boolean;
  private lmStudioModelExplicitlySet: boolean;
  private status: AiRuntimeStatus = 'idle';
  private serverConfigured = false;
  private serverDefaultModel: string = DEFAULT_AI_CONFIG.model;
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
    try {
      const response = await fetch('/api/ai/status', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok || this.disposed) {
        return;
      }
      const data: unknown = await response.json();
      if (!isRecord(data) || this.disposed) {
        return;
      }
      const configured = typeof data.configured === 'boolean' ? data.configured : false;
      const defaultModel =
        typeof data.defaultModel === 'string' && data.defaultModel.trim().length > 0
          ? data.defaultModel.trim()
          : DEFAULT_AI_CONFIG.model;
      const serverLmUrl =
        typeof data.lmStudioUrl === 'string' && data.lmStudioUrl.trim().length > 0
          ? data.lmStudioUrl.trim()
          : this.config.lmStudioUrl;
      const serverLmModel =
        typeof data.lmStudioModel === 'string' && data.lmStudioModel.trim().length > 0
          ? data.lmStudioModel.trim()
          : this.config.lmStudioModel;

      this.serverConfigured = configured;
      this.serverDefaultModel = defaultModel;
      this.config = {
        ...this.config,
        model: this.modelExplicitlySet ? this.config.model : defaultModel,
        lmStudioUrl: serverLmUrl,
        lmStudioModel: this.lmStudioModelExplicitlySet ? this.config.lmStudioModel : serverLmModel,
      };
      this.emitSnapshot(true);
    } catch {
      if (!this.disposed) {
        this.serverConfigured = false;
        this.emitSnapshot(true);
      }
    }
  }

  async refreshLmStudioModels(baseUrlOverride?: string): Promise<void> {
    if (this.disposed) {
      return;
    }
    const targetUrl = (baseUrlOverride ?? this.config.lmStudioUrl).trim();
    const query = targetUrl.length > 0 ? `?baseUrl=${encodeURIComponent(targetUrl)}` : '';
    try {
      const response = await fetch(`/api/ai/lmstudio/models${query}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok || this.disposed) {
        this.lmStudioOnline = false;
        this.lmStudioModels = [];
        this.lmStudioModelDetails = [];
        this.emitSnapshot(true);
        return;
      }
      const data: unknown = await response.json();
      if (!isRecord(data) || this.disposed) {
        return;
      }
      const online = data.online === true;
      const models: string[] = [];
      if (Array.isArray(data.models)) {
        for (const item of data.models) {
          if (typeof item === 'string' && item.trim().length > 0) {
            models.push(item.trim());
          }
        }
      }
      const details: LmStudioModelInfo[] = [];
      if (Array.isArray(data.modelDetails)) {
        for (const item of data.modelDetails) {
          if (isRecord(item) && typeof item.id === 'string' && item.id.trim().length > 0) {
            details.push({
              id: item.id.trim(),
              type: typeof item.type === 'string' ? item.type.trim() : 'unknown',
              state: typeof item.state === 'string' ? item.state.trim() : 'unknown',
            });
          }
        }
      }
      this.lmStudioOnline = online;
      this.lmStudioModels = models;
      this.lmStudioModelDetails = details;

      const preferred =
        typeof data.preferredModel === 'string' && data.preferredModel.trim().length > 0
          ? data.preferredModel.trim()
          : null;
      if (
        online &&
        preferred !== null &&
        (!this.lmStudioModelExplicitlySet || this.config.lmStudioModel.trim().length === 0)
      ) {
        this.config = {
          ...this.config,
          lmStudioModel: preferred,
        };
      }
      this.emitSnapshot(true);
    } catch {
      if (!this.disposed) {
        this.lmStudioOnline = false;
        this.lmStudioModels = [];
        this.lmStudioModelDetails = [];
        this.emitSnapshot(true);
      }
    }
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

    this.syncAutoStepPause();

    if (this.pendingStreamEmit && performance.now() - this.lastEmitAt >= STREAM_EMIT_INTERVAL_MS) {
      this.emitSnapshot(true);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribeEngine();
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

  private syncAutoStepPause(): void {
    const frame = this.engine.getRenderFrame();
    const isThinking = this.activeTurn !== null && this.activeTurn.appliedRoute === null;
    const shouldPause =
      frame.phase === 'playing' &&
      isThinking &&
      (!this.config.realTimeGravity || this.singleRouteMode);
    this.engine.setAutoStepPaused(shouldPause);
  }

  private startRouteTurn(frame: SnakeRenderFrame): void {
    const provider = this.config.provider;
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
    const startedAt = performance.now();
    const modelLabel =
      provider === 'decisions'
        ? DECISIONS_MODEL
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
      foodKey: getFoodKey(frame),
      routes,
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
      description: `seq=${route.sequenceCompact} end=(${route.targetCell.x},${route.targetCell.y})`,
      dangerHint: route.isSafe ? (route.postCanReachTail ? 0.1 : 0.65) : 0.98,
    }));

    const payload: GenericAiDecideRequest = {
      gameId: 'snake',
      model:
        provider === 'decisions'
          ? DECISIONS_MODEL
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
      void this.runDecisionsRequest(turn, payload);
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

    const anchored = reanchorSnakeRoute(liveFrame, chosen, {
      allowReplan: this.isAssisted(),
    });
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
  ): Promise<void> {
    try {
      const response = await fetch('/api/ai/decisions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: turn.abortController.signal,
      });

      if (this.disposed || turn.abortController.signal.aborted || turn.settled) {
        return;
      }

      if (!response.ok) {
        let message = `Erro HTTP ${response.status} ao consultar OpenAI Decisions`;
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
          message = `Erro HTTP ${response.status} ao consultar OpenAI Decisions`;
        }
        this.handleTurnError(turn, message);
        return;
      }

      const rawData: unknown = await response.json();
      if (this.disposed || turn.abortController.signal.aborted || turn.settled) {
        return;
      }
      if (!isRecord(rawData)) {
        this.handleTurnError(turn, 'Resposta inválida da OpenAI Decisions API');
        return;
      }

      const parsedDecision = parseRouteDecision(rawData.decision, turn.routes);
      if (parsedDecision === null) {
        this.handleTurnError(turn, 'OpenAI Decisions retornou rota fora da lista');
        return;
      }

      const chosen = turn.routes.find((route) => route.id === parsedDecision.moveId);
      if (chosen === undefined) {
        this.handleTurnError(turn, 'Rota selecionada não encontrada');
        return;
      }

      const metrics = parseDecisionMetrics(rawData.metrics);
      const usage = parseTokenUsage(rawData.usage);
      const modelUsed =
        typeof rawData.model === 'string' && rawData.model.trim().length > 0
          ? rawData.model.trim()
          : DECISIONS_MODEL;

      const latencyMs = Math.max(1, Math.round(performance.now() - turn.startedAt));
      if (usage !== null) {
        this.totalTokens = {
          input: this.totalTokens.input + usage.input,
          output: this.totalTokens.output + usage.output,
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
        model: modelUsed,
        status: 'done',
        latencyMs,
        tokens: usage,
        decision: parsedDecision,
        metrics,
        streamText: parsedDecision.reason,
      }));

      this.syncAutoStepPause();
      this.emitSnapshot(true);
    } catch (error: unknown) {
      if (this.disposed || turn.abortController.signal.aborted || isAbortError(error)) {
        return;
      }
      const message =
        error instanceof Error && error.message.length > 0
          ? error.message
          : 'Erro de rede ao consultar OpenAI Decisions API';
      this.handleTurnError(turn, message);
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
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(payload),
        signal: turn.abortController.signal,
      });

      if (this.disposed || turn.abortController.signal.aborted || turn.settled) {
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
        this.handleTurnError(turn, message);
        return;
      }

      if (response.body === null) {
        this.handleTurnError(turn, 'Stream SSE indisponível na resposta do servidor');
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done || this.disposed || turn.abortController.signal.aborted) {
            break;
          }
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let separatorIndex = buffer.indexOf('\n\n');
          while (separatorIndex !== -1) {
            const rawFrame = buffer.slice(0, separatorIndex);
            buffer = buffer.slice(separatorIndex + 2);
            if (rawFrame.trim().length > 0) {
              this.processSseFrame(turn, rawFrame);
            }
            separatorIndex = buffer.indexOf('\n\n');
          }
        }

        if (!this.disposed && !turn.abortController.signal.aborted) {
          buffer += decoder.decode().replace(/\r\n/g, '\n');
          if (buffer.trim().length > 0) {
            this.processSseFrame(turn, buffer);
          }
          if (!turn.streamCompleted && !turn.settled) {
            if (turn.outputJsonText.length > 0) {
              this.handleStreamDone(turn, turn.outputJsonText, turn.usage);
            } else {
              this.handleTurnError(turn, 'Conexão SSE encerrada sem rota');
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
    } catch (error: unknown) {
      if (this.disposed || turn.abortController.signal.aborted || isAbortError(error)) {
        return;
      }
      const message =
        error instanceof Error && error.message.length > 0
          ? error.message
          : 'Erro de rede ao conectar com o servidor da IA';
      this.handleTurnError(turn, message);
    } finally {
      this.finishingControllers.delete(turn.abortController);
    }
  }

  private processSseFrame(turn: ActiveSnakeRouteTurn, rawFrame: string): void {
    if (this.disposed || turn.abortController.signal.aborted || turn.settled) {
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
      if (typeof parsed.delta === 'string' && parsed.delta.length > 0) {
        turn.outputJsonText += parsed.delta;
        this.updateLogEntry(turn.logId, (entry) => ({
          ...entry,
          streamText: turn.outputJsonText,
        }));
        if (turn.appliedRoute === null && this.activeTurn === turn) {
          const earlyId = extractEarlyRouteId(turn.outputJsonText, turn.routes);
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
      }
      return;
    }

    if (eventName === 'reasoning') {
      if (typeof parsed.delta === 'string' && parsed.delta.length > 0) {
        turn.reasoningText += parsed.delta;
        if (turn.outputJsonText.length === 0) {
          this.updateLogEntry(turn.logId, (entry) => ({
            ...entry,
            streamText: turn.reasoningText,
          }));
          this.scheduleStreamNotify();
        }
      }
      return;
    }

    if (eventName === 'usage') {
      const usage = parseTokenUsage(parsed);
      if (usage !== null) {
        turn.usage = usage;
      }
      return;
    }

    if (eventName === 'done') {
      const text =
        typeof parsed.text === 'string' && parsed.text.length > 0
          ? parsed.text
          : turn.outputJsonText;
      const usage = parseTokenUsage(parsed.usage) ?? turn.usage;
      const modelOverride =
        typeof parsed.model === 'string' && parsed.model.trim().length > 0
          ? parsed.model.trim()
          : undefined;
      const metricsOverride = parseDecisionMetrics(parsed.metrics) ?? undefined;
      this.handleStreamDone(turn, text, usage, modelOverride, metricsOverride);
      return;
    }

    if (eventName === 'error') {
      const message =
        typeof parsed.message === 'string' && parsed.message.trim().length > 0
          ? parsed.message.trim()
          : 'Erro retornado pela IA';
      this.handleTurnError(turn, message);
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

    const parsedDecision = parseRouteDecision(finalText, turn.routes);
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
