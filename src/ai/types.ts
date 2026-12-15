import type { ActivePiece, BoardGrid, GameAction, PieceKind, Rotation } from '../engine/types';

export type AiProvider = 'decisions' | 'gemini' | 'responses' | 'lmstudio' | 'local';
export type AiGoal = 'clear' | 'stack' | 'setup_tetris' | 'survive';
export type AiReasoningEffort = 'minimal' | 'low' | 'medium';

export const DECISIONS_MODEL = 'gpt-6-luna';
export const GEMINI_DECISIONS_MODEL = 'gemini-decision-1';
export const DEFAULT_LM_STUDIO_URL = 'http://127.0.0.1:1234';
export const DEFAULT_LM_STUDIO_MODEL = 'jebadiah-4b-v2';

export const OPENAI_MODEL_PRESETS = [
  'gpt-6.1-terra',
  'gpt-6.2-sol',
  'gpt-5-mini',
  'gpt-4.1-mini',
] as const;

export interface CandidateMove {
  readonly id: number;
  readonly useHold: boolean;
  readonly piece: PieceKind;
  readonly rotation: Rotation;
  readonly targetX: number;
  readonly landingY: number;
  readonly linesCleared: number;
  readonly holesDelta: number;
  readonly totalHoles: number;
  readonly maxHeight: number;
  readonly aggregateHeight: number;
  readonly bumpiness: number;
  readonly heuristicScore: number;
}

export interface AiDecision {
  readonly moveId: number;
  readonly goal: AiGoal;
  readonly reason: string;
}

export interface AiMoveProbability {
  readonly moveId: number;
  readonly label: string;
  readonly probability: number;
}

export interface AiDecisionMetrics {
  readonly confidence: number;
  readonly dangerProbability: number | null;
  readonly cachedTokens: number;
  readonly topProbabilities: readonly AiMoveProbability[];
}

export type AiLogStatus = 'thinking' | 'executing' | 'done' | 'stale' | 'error';

export interface AiTokenUsage {
  readonly input: number;
  readonly output: number;
}

export interface AiLogEntry {
  readonly id: number;
  readonly turn: number;
  readonly pieceId: number;
  readonly piece: PieceKind;
  readonly badgeLabel?: string;
  readonly badgeColor?: string;
  readonly metaChips?: readonly string[];
  readonly actionLabels?: readonly string[];
  readonly provider: AiProvider;
  readonly model: string;
  readonly status: AiLogStatus;
  readonly startedAt: number;
  readonly latencyMs: number | null;
  readonly tokens: AiTokenUsage | null;
  readonly decision: AiDecision | null;
  readonly metrics: AiDecisionMetrics | null;
  readonly chosenMove: CandidateMove | null;
  readonly actions: readonly GameAction[];
  readonly streamText: string;
  readonly errorMessage: string | null;
}

export type AiRuntimeStatus = 'idle' | 'thinking' | 'executing' | 'error';

export interface AiConfig {
  readonly enabled: boolean;
  readonly provider: AiProvider;
  readonly model: string;
  readonly lmStudioUrl: string;
  readonly lmStudioModel: string;
  readonly reasoningEffort: AiReasoningEffort;
  readonly realTimeGravity: boolean;
  readonly stepIntervalMs: number;
}

export interface LmStudioModelInfo {
  readonly id: string;
  readonly type: string;
  readonly state: string;
}

export interface AiSnapshot {
  readonly config: AiConfig;
  readonly status: AiRuntimeStatus;
  readonly serverConfigured: boolean;
  readonly serverDefaultModel: string;
  readonly geminiConfigured?: boolean;
  readonly geminiDecisionsModel?: string;
  readonly lmStudioOnline: boolean;
  readonly lmStudioModels: readonly string[];
  readonly lmStudioModelDetails?: readonly LmStudioModelInfo[];
  readonly activeTarget: ActivePiece | null;
  readonly logs: readonly AiLogEntry[];
  readonly totalTokens: AiTokenUsage;
  readonly avgLatencyMs: number | null;
  readonly completedMoves: number;
  readonly staleTurns: number;
}

export interface AiDecideRequest {
  readonly model: string;
  readonly baseUrl?: string;
  readonly reasoningEffort: AiReasoningEffort;
  readonly turn: number;
  readonly piece: PieceKind;
  readonly hold: PieceKind | null;
  readonly holdLocked: boolean;
  readonly nextQueue: readonly [PieceKind, PieceKind, PieceKind];
  readonly level: number;
  readonly score: number;
  readonly lines: number;
  readonly boardAscii: string;
  readonly candidates: readonly CandidateMove[];
}

export interface AiBoardContext {
  readonly pieceId: number;
  readonly grid: BoardGrid;
  readonly active: ActivePiece;
  readonly hold: PieceKind | null;
  readonly holdLocked: boolean;
  readonly nextQueue: readonly [PieceKind, PieceKind, PieceKind];
  readonly level: number;
  readonly score: number;
  readonly lines: number;
}

export const DEFAULT_AI_CONFIG: AiConfig = {
  enabled: false,
  provider: 'decisions',
  model: 'gpt-6.1-terra',
  lmStudioUrl: DEFAULT_LM_STUDIO_URL,
  lmStudioModel: DEFAULT_LM_STUDIO_MODEL,
  reasoningEffort: 'low',
  realTimeGravity: false,
  stepIntervalMs: 55,
};
