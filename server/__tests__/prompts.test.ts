import { describe, expect, it } from 'vitest';
import { formatBoardAscii } from '../../src/ai/moveGenerator';
import type { AiDecideRequest } from '../../src/ai/types';
import type { BoardGrid } from '../../src/engine/types';
import {
  buildLmStudioTetrisPrompt,
  formatCompactInput,
  formatPlacementCells,
  formatTetrisCandidateLine,
} from '../openaiProxy';

function createEmptyGrid(): BoardGrid {
  return Array.from({ length: 20 }, () => Array.from({ length: 10 }, () => null));
}

describe('LLM prompt sanitization', () => {
  const sampleRequest: AiDecideRequest = {
    model: 'gpt-6.1-terra',
    reasoningEffort: 'minimal',
    turn: 7,
    piece: 'T',
    hold: 'I',
    holdLocked: false,
    nextQueue: ['O', 'L', 'S'],
    level: 2,
    score: 400,
    lines: 4,
    boardAscii: formatBoardAscii(createEmptyGrid()),
    candidates: [
      {
        id: 1,
        useHold: false,
        piece: 'T',
        rotation: 0,
        targetX: 3,
        landingY: 18,
        linesCleared: 1,
        holesDelta: 0,
        totalHoles: 0,
        maxHeight: 2,
        aggregateHeight: 12,
        bumpiness: 3,
        heuristicScore: 9.5,
      },
      {
        id: 2,
        useHold: true,
        piece: 'I',
        rotation: 1,
        targetX: 7,
        landingY: 16,
        linesCleared: 4,
        holesDelta: -1,
        totalHoles: 0,
        maxHeight: 1,
        aggregateHeight: 6,
        bumpiness: 1,
        heuristicScore: 21.4,
      },
    ],
  };

  it('strips heuristicScore and pre-computed board metrics from Responses and LM Studio prompts', () => {
    const compactPrompt = formatCompactInput(sampleRequest);
    const lmPrompt = buildLmStudioTetrisPrompt(sampleRequest);
    const leakPattern = /hScore|holesΔ|holesDelta|maxH|bump|\bh=|prefira maior h/;

    expect(compactPrompt).not.toMatch(leakPattern);
    expect(lmPrompt).not.toMatch(leakPattern);
    expect(compactPrompt).toContain('cells=r');
    expect(lmPrompt).toContain('cells=r');
    expect(lmPrompt).toContain('HOLD→I');
    expect(formatPlacementCells(sampleRequest.candidates[0]!)).toBe('r18c4 r19c3 r19c4 r19c5');
    expect(formatTetrisCandidateLine(sampleRequest.candidates[1]!)).toContain('cells=r');
  });
});
