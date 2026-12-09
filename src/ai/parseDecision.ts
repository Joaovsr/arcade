import type { AiDecision, AiGoal, CandidateMove } from './types';

const EARLY_MOVE_ID_PATTERN = /"moveId"\s*:\s*(\d+)(?=[,}\s])/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function parseJsonString(input: string): unknown {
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

function hasCandidateId(candidates: readonly CandidateMove[], moveId: number): boolean {
  return candidates.some((candidate) => candidate.id === moveId);
}

export function parseDecision(
  raw: unknown,
  candidates: readonly CandidateMove[],
): AiDecision | null {
  const parsed: unknown = typeof raw === 'string' ? parseJsonString(raw) : raw;
  if (!isRecord(parsed)) {
    return null;
  }

  const moveId = parsed['moveId'];
  if (typeof moveId !== 'number' || !Number.isInteger(moveId)) {
    return null;
  }

  if (!hasCandidateId(candidates, moveId)) {
    return null;
  }

  const goal = normalizeGoal(parsed['goal']);
  const rawReason = parsed['reason'];
  const trimmedReason = typeof rawReason === 'string' ? rawReason.trim() : '';
  const reason = trimmedReason.length > 0 ? trimmedReason : 'Jogada selecionada.';

  return {
    moveId,
    goal,
    reason,
  };
}

export function extractEarlyMoveId(
  partialJson: string,
  candidates: readonly CandidateMove[],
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

  return hasCandidateId(candidates, moveId) ? moveId : null;
}
