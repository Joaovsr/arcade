import { describe, expect, it } from 'vitest';
import { formatBoardAscii } from '../../src/ai/moveGenerator';
import { extractEarlyMoveId, parseDecision } from '../../src/ai/parseDecision';
import type { AiDecideRequest } from '../../src/ai/types';
import type { BoardGrid } from '../../src/engine/types';
import {
  buildLmStudioTetrisPrompt,
  formatCompactInput,
  formatPlacementCells,
  formatTetrisBoardOverview,
  formatTetrisCandidateLine,
  normalizeLmStudioCatalog,
  pickPreferredLmStudioModel,
} from '../openaiProxy';

function createEmptyGrid(): BoardGrid {
  return Array.from({ length: 20 }, () => Array.from({ length: 10 }, () => null));
}

describe('LLM prompt sanitization and neutral spatial preview', () => {
  const sampleRequest: AiDecideRequest = {
    model: 'gpt-6.1-terra',
    reasoningEffort: 'low',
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
        linesCleared: 0,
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

  it('strips heuristicScore and pre-computed heuristic metrics while providing rulers, contour, and placement preview', () => {
    const compactPrompt = formatCompactInput(sampleRequest);
    const lmPrompt = buildLmStudioTetrisPrompt(sampleRequest);
    const leakPattern = /hScore|holesΔ|holesDelta|maxH|bump|\bh=|prefira maior h/;

    expect(compactPrompt).not.toMatch(leakPattern);
    expect(lmPrompt).not.toMatch(leakPattern);
    expect(compactPrompt).toContain('0 1 2 3 4 5 6 7 8 9');
    expect(compactPrompt).toContain('Contorno (alturas c0..c9):');
    expect(compactPrompt).toContain('encaixe=rente');
    expect(compactPrompt).toContain('perfil=');
    expect(compactPrompt).toContain('cells=r');
    expect(lmPrompt).toContain('cells=r');
    expect(lmPrompt).toContain('HOLD→I');
    expect(formatPlacementCells(sampleRequest.candidates[0]!)).toBe('r18c4 r19c3 r19c4 r19c5');
    expect(formatTetrisCandidateLine(sampleRequest.candidates[1]!)).toContain('cells=r');
  });

  it('reports neutral flush vs overhang contact, completed rows, and local contour accurately', () => {
    const grid = createEmptyGrid();
    // Fill row 19 except col 9 (sets up 1-line clear in c9) and put a single block at r18c0
    const row19 = grid[19]!;
    for (let col = 0; col < 9; col += 1) {
      row19[col] = 'L';
    }
    grid[18]![0] = 'J';

    const request: AiDecideRequest = {
      ...sampleRequest,
      boardAscii: formatBoardAscii(grid),
      candidates: [
        {
          // Vertical I at col 9 (targetX=7 because rot=1 has x=2 -> col 9), clears row 19 cleanly
          id: 11,
          useHold: true,
          piece: 'I',
          rotation: 1,
          targetX: 7,
          landingY: 16,
          linesCleared: 1,
          holesDelta: 0,
          totalHoles: 0,
          maxHeight: 3,
          aggregateHeight: 4,
          bumpiness: 4,
          heuristicScore: 10,
        },
        {
          // O piece bridging c8-c9 at landingY=17 (rows 17..18, leaving r19c9 empty underneath!)
          id: 12,
          useHold: false,
          piece: 'O',
          rotation: 0,
          targetX: 7,
          landingY: 17,
          linesCleared: 0,
          holesDelta: 1,
          totalHoles: 1,
          maxHeight: 3,
          aggregateHeight: 6,
          bumpiness: 3,
          heuristicScore: -5,
        },
      ],
    };

    const overview = formatTetrisBoardOverview(request);
    expect(overview).toContain('Linhas quase cheias: r19(9/10 falta c9)');
    expect(overview).toContain('c0=2 c1=1');
    expect(overview).toContain('c9=0');

    const prompt = formatCompactInput(request);
    expect(prompt).toContain('11: HOLD→I rot=1 cols=c9 topo=r16 | encaixe=rente | completa=1L(r19) | perfil=c8=0 [c9=3]');
    expect(prompt).toContain('12: O rot=0 cols=c8-c9 topo=r17 | sob_vazio=1(r19c9) | perfil=c7=1 [c8=3 c9=3]');
  });

  it('parses reasoning-first JSON schema cleanly and extracts early moveId after analysis', () => {
    const partial =
      '{"analysis":"11 fecha r19 com encaixe rente; 12 deixa r19c9 vazio.","goal":"clear","moveId":2,';
    expect(extractEarlyMoveId(partial, sampleRequest.candidates)).toBe(2);

    const full = `${partial}"reason":"Fecha 4 linhas no poço lateral com I."}`;
    const decision = parseDecision(full, sampleRequest.candidates);
    expect(decision).toEqual({
      moveId: 2,
      goal: 'clear',
      reason: 'Fecha 4 linhas no poço lateral com I.',
    });
  });

  it('normalizes LM Studio catalog with loaded models first and does not hardcode jebadiah', () => {
    const catalog = normalizeLmStudioCatalog({
      data: [
        { id: 'jebadiah-4b-v2', type: 'llm', state: 'not-loaded' },
        { id: 'text-embedding-nomic', type: 'embeddings', state: 'loaded' },
        { id: 'laya', type: 'decision', state: 'loaded' },
        { id: 'qwen-7b', type: 'llm', state: 'loaded' },
      ],
    });

    expect(catalog.map((m) => m.id)).toEqual([
      'text-embedding-nomic',
      'laya',
      'qwen-7b',
      'jebadiah-4b-v2',
    ]);
    expect(pickPreferredLmStudioModel(catalog, 'jebadiah-4b-v2')).toBe('laya');
  });
});
