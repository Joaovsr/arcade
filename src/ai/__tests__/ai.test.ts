import { describe, expect, it } from 'vitest';
import { TetrisEngine } from '../../engine/TetrisEngine';
import {
  BOARD_COLS,
  BOARD_VISIBLE_ROWS,
  type ActivePiece,
  type Cell,
  type EngineEvent,
  type PieceKind,
} from '../../engine/types';
import { decideLocally } from '../localHeuristic';
import { buildActionPlan, formatBoardAscii, generateCandidateMoves } from '../moveGenerator';
import { extractEarlyMoveId, parseDecision } from '../parseDecision';
import type { AiBoardContext, CandidateMove } from '../types';

function createEmptyGrid(): Cell[][] {
  return Array.from({ length: BOARD_VISIBLE_ROWS }, () =>
    Array.from<Cell>({ length: BOARD_COLS }).fill(null),
  );
}

function fillRowExcept(grid: Cell[][], rowIndex: number, emptyCols: readonly number[], fill: PieceKind = 'J'): void {
  const row = grid[rowIndex];
  if (row === undefined) {
    return;
  }
  const emptySet = new Set(emptyCols);
  for (let col = 0; col < BOARD_COLS; col += 1) {
    row[col] = emptySet.has(col) ? null : fill;
  }
}

function makeContext(overrides?: Partial<AiBoardContext>): AiBoardContext {
  return {
    pieceId: 1,
    grid: createEmptyGrid(),
    active: { kind: 'I', rotation: 0, x: 3, y: -1 },
    hold: null,
    holdLocked: false,
    nextQueue: ['T', 'O', 'L'],
    level: 1,
    score: 0,
    lines: 0,
    ...overrides,
  };
}

function makeSampleCandidates(ids: readonly number[]): CandidateMove[] {
  return ids.map((id) => ({
    id,
    useHold: false,
    piece: 'T',
    rotation: 0,
    targetX: 3,
    landingY: 18,
    linesCleared: 0,
    holesDelta: 0,
    totalHoles: 0,
    maxHeight: 2,
    aggregateHeight: 4,
    bumpiness: 2,
    heuristicScore: -2,
  }));
}

describe('formatBoardAscii', () => {
  it('formats a 20x10 board with zero-padded row indices and cell symbols', () => {
    const grid = createEmptyGrid();
    const bottomRow = grid[19];
    if (bottomRow !== undefined) {
      bottomRow[0] = 'I';
      bottomRow[9] = 'T';
    }

    const ascii = formatBoardAscii(grid);
    const lines = ascii.split('\n');

    expect(lines).toHaveLength(BOARD_VISIBLE_ROWS);
    expect(lines[0]).toBe('00:..........');
    expect(lines[18]).toBe('18:..........');
    expect(lines[19]).toBe('19:#........#');
  });
});

describe('generateCandidateMoves', () => {
  it('produces valid deduplicated placements with sequential ids sorted by heuristicScore', () => {
    const context = makeContext({
      active: { kind: 'O', rotation: 0, x: 3, y: 0 },
      hold: null,
      holdLocked: true,
    });

    const candidates = generateCandidateMoves(context);

    expect(candidates).toHaveLength(9);
    expect(candidates.map((c) => c.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (let index = 1; index < candidates.length; index += 1) {
      const prev = candidates[index - 1];
      const curr = candidates[index];
      if (prev !== undefined && curr !== undefined) {
        expect(prev.heuristicScore).toBeGreaterThanOrEqual(curr.heuristicScore);
      }
    }
    for (const candidate of candidates) {
      expect(candidate.piece).toBe('O');
      expect(candidate.rotation).toBe(0);
      expect(candidate.landingY).toBe(18);
      expect(candidate.useHold).toBe(false);
    }
  });

  it('detects a single line clear accurately', () => {
    const grid = createEmptyGrid();
    fillRowExcept(grid, 19, [8, 9]);

    const context = makeContext({
      grid,
      active: { kind: 'O', rotation: 0, x: 3, y: 0 },
      holdLocked: true,
    });

    const candidates = generateCandidateMoves(context);
    const clearMove = candidates.find((c) => c.linesCleared === 1);

    expect(clearMove).toBeDefined();
    expect(clearMove?.targetX).toBe(7);
    expect(clearMove?.landingY).toBe(18);
    expect(clearMove?.holesDelta).toBe(0);
    expect(clearMove?.maxHeight).toBe(1);
    expect(candidates[0]?.linesCleared).toBe(1);
  });

  it('detects a 4-line Tetris clear and ranks it highest', () => {
    const grid = createEmptyGrid();
    for (let row = 16; row <= 19; row += 1) {
      fillRowExcept(grid, row, [9]);
    }

    const context = makeContext({
      grid,
      active: { kind: 'I', rotation: 0, x: 3, y: -1 },
      holdLocked: true,
    });

    const candidates = generateCandidateMoves(context);
    const best = candidates[0];

    expect(best).toBeDefined();
    expect(best?.linesCleared).toBe(4);
    expect(best?.totalHoles).toBe(0);
    expect(best?.maxHeight).toBe(0);
    expect(best?.aggregateHeight).toBe(0);
  });

  it('computes positive and negative holesDelta accurately', () => {
    const grid = createEmptyGrid();
    const row19 = grid[19];
    if (row19 !== undefined) {
      row19[0] = 'L';
      row19[2] = 'L';
    }

    const context = makeContext({
      grid,
      active: { kind: 'I', rotation: 0, x: 3, y: -1 },
      holdLocked: true,
    });

    const candidates = generateCandidateMoves(context);
    const coveringHole = candidates.find(
      (c) => c.rotation === 0 && c.targetX === 0 && c.landingY === 17,
    );
    expect(coveringHole).toBeDefined();
    expect(coveringHole?.holesDelta).toBe(2);
    expect(coveringHole?.totalHoles).toBe(2);

    const cleanFlat = candidates.find((c) => c.rotation === 0 && c.targetX === 3);
    expect(cleanFlat).toBeDefined();
    expect(cleanFlat?.holesDelta).toBe(0);
    expect(cleanFlat?.totalHoles).toBe(0);

    const gridWithHole = createEmptyGrid();
    fillRowExcept(gridWithHole, 18, [9]);
    const bottom = gridWithHole[19];
    if (bottom !== undefined) {
      for (let col = 0; col < 8; col += 1) {
        bottom[col] = 'S';
      }
    }

    const clearHoleContext = makeContext({
      grid: gridWithHole,
      active: { kind: 'I', rotation: 0, x: 3, y: -1 },
      holdLocked: true,
    });

    const clearHoleCandidates = generateCandidateMoves(clearHoleContext);
    const col9Vertical = clearHoleCandidates.find((c) => c.linesCleared === 1);
    expect(col9Vertical).toBeDefined();
    expect(col9Vertical?.holesDelta).toBe(-1);
    expect(col9Vertical?.totalHoles).toBe(0);
  });

  it('includes hold candidates when unlocked and excludes them when locked or identical piece', () => {
    const withHoldSlot = generateCandidateMoves(
      makeContext({
        active: { kind: 'T', rotation: 0, x: 3, y: 0 },
        hold: 'I',
        holdLocked: false,
      }),
    );
    expect(withHoldSlot.some((c) => c.useHold && c.piece === 'I')).toBe(true);
    expect(withHoldSlot.some((c) => !c.useHold && c.piece === 'T')).toBe(true);
    expect(withHoldSlot.length).toBeLessThanOrEqual(24);

    const withEmptyHoldUsesNext = generateCandidateMoves(
      makeContext({
        active: { kind: 'T', rotation: 0, x: 3, y: 0 },
        hold: null,
        holdLocked: false,
        nextQueue: ['O', 'J', 'L'],
      }),
    );
    expect(withEmptyHoldUsesNext.some((c) => c.useHold && c.piece === 'O')).toBe(true);

    const lockedHold = generateCandidateMoves(
      makeContext({
        active: { kind: 'T', rotation: 0, x: 3, y: 0 },
        hold: 'I',
        holdLocked: true,
      }),
    );
    expect(lockedHold.every((c) => !c.useHold)).toBe(true);

    const sameHoldPiece = generateCandidateMoves(
      makeContext({
        active: { kind: 'T', rotation: 0, x: 3, y: 0 },
        hold: 'T',
        holdLocked: false,
      }),
    );
    expect(sameHoldPiece.every((c) => !c.useHold)).toBe(true);

    const sameNextPiece = generateCandidateMoves(
      makeContext({
        active: { kind: 'T', rotation: 0, x: 3, y: 0 },
        hold: null,
        holdLocked: false,
        nextQueue: ['T', 'O', 'L'],
      }),
    );
    expect(sameNextPiece.every((c) => !c.useHold)).toBe(true);
  });

  it('executes generated action plans cleanly against TetrisEngine', () => {
    const engine = new TetrisEngine({ rng: () => 0.999999 });
    const events: EngineEvent[] = [];
    engine.subscribe((event) => {
      events.push(event);
    });
    engine.start();

    const frame = engine.getRenderFrame();
    const hud = engine.getHudSnapshot();
    expect(frame.active).not.toBeNull();
    if (frame.active === null) {
      return;
    }

    const context: AiBoardContext = {
      pieceId: frame.pieceId,
      grid: frame.grid,
      active: frame.active,
      hold: hud.hold,
      holdLocked: hud.holdLocked,
      nextQueue: hud.nextQueue,
      level: hud.stats.level,
      score: hud.stats.score,
      lines: hud.stats.lines,
    };

    const candidates = generateCandidateMoves(context);
    const holdMove = candidates.find((c) => c.useHold);
    expect(holdMove).toBeDefined();
    if (holdMove === undefined) {
      return;
    }

    const actions = buildActionPlan(frame.active, holdMove, holdMove.useHold);
    for (const action of actions) {
      engine.dispatch(action);
    }

    const lockEvent = events.find((e) => e.kind === 'lock');
    expect(lockEvent).toBeDefined();
    if (lockEvent !== undefined && lockEvent.kind === 'lock') {
      expect(lockEvent.piece).toBe(holdMove.piece);
    }
  });

  it('returns all unranked shuffled candidates with sequential ids in blind mode', () => {
    let state = 42;
    const lcgRng = (): number => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };

    const context = makeContext({
      active: { kind: 'T', rotation: 0, x: 3, y: 0 },
      hold: null,
      holdLocked: false,
      nextQueue: ['I', 'O', 'L'],
    });

    const heuristicCandidates = generateCandidateMoves(context);
    const blindCandidates = generateCandidateMoves(context, { mode: 'blind', rng: lcgRng });

    expect(blindCandidates.length).toBeGreaterThan(24);
    expect(blindCandidates.length).toBeGreaterThanOrEqual(heuristicCandidates.length);
    expect(blindCandidates.map((c) => c.id)).toEqual(
      Array.from({ length: blindCandidates.length }, (_, idx) => idx + 1),
    );

    const keyOf = (c: CandidateMove): string =>
      `${c.useHold ? '1' : '0'}|${c.piece}|${c.rotation}|${c.targetX}`;
    const blindKeys = new Set(blindCandidates.map(keyOf));
    for (const candidate of heuristicCandidates) {
      expect(blindKeys.has(keyOf(candidate))).toBe(true);
    }

    let hasAscendingScorePair = false;
    for (let index = 1; index < blindCandidates.length; index += 1) {
      const prev = blindCandidates[index - 1];
      const curr = blindCandidates[index];
      if (prev !== undefined && curr !== undefined && curr.heuristicScore > prev.heuristicScore) {
        hasAscendingScorePair = true;
        break;
      }
    }
    expect(hasAscendingScorePair).toBe(true);
  });
});

describe('buildActionPlan', () => {
  it('uses minimal rotation (rotateCCW for 0 -> 3) and horizontal moves from live active.x', () => {
    const current: ActivePiece = { kind: 'T', rotation: 0, x: 5, y: 2 };
    const target: CandidateMove = {
      id: 1,
      useHold: false,
      piece: 'T',
      rotation: 3,
      targetX: 2,
      landingY: 17,
      linesCleared: 0,
      holesDelta: 0,
      totalHoles: 0,
      maxHeight: 3,
      aggregateHeight: 4,
      bumpiness: 2,
      heuristicScore: -1,
    };

    const actions = buildActionPlan(current, target, false);

    expect(actions).toEqual([
      'rotateCCW',
      'moveLeft',
      'moveLeft',
      'moveLeft',
      'hardDrop',
    ]);
  });

  it('prepends hold and computes rotations from 0 and horizontal moves from spawn X when needsHold is true', () => {
    const current: ActivePiece = { kind: 'T', rotation: 2, x: 7, y: 8 };
    const target: CandidateMove = {
      id: 2,
      useHold: true,
      piece: 'L',
      rotation: 1,
      targetX: 6,
      landingY: 17,
      linesCleared: 0,
      holesDelta: 0,
      totalHoles: 0,
      maxHeight: 3,
      aggregateHeight: 4,
      bumpiness: 2,
      heuristicScore: -1,
    };

    const actions = buildActionPlan(current, target, true);

    expect(actions).toEqual([
      'hold',
      'rotateCW',
      'moveRight',
      'moveRight',
      'moveRight',
      'hardDrop',
    ]);
  });

  it('uses two rotateCW steps for 180-degree rotation and skips moves when already aligned', () => {
    const current: ActivePiece = { kind: 'J', rotation: 0, x: 3, y: 0 };
    const target: CandidateMove = {
      id: 3,
      useHold: false,
      piece: 'J',
      rotation: 2,
      targetX: 3,
      landingY: 17,
      linesCleared: 0,
      holesDelta: 0,
      totalHoles: 0,
      maxHeight: 2,
      aggregateHeight: 4,
      bumpiness: 1,
      heuristicScore: -1,
    };

    expect(buildActionPlan(current, target, false)).toEqual([
      'rotateCW',
      'rotateCW',
      'hardDrop',
    ]);
  });
});

describe('extractEarlyMoveId', () => {
  const candidates = makeSampleCandidates([1, 4, 12]);

  it('ignores incomplete digits before a delimiter arrives', () => {
    expect(extractEarlyMoveId('{"moveId": 1', candidates)).toBeNull();
    expect(extractEarlyMoveId('{"moveId":12', candidates)).toBeNull();
    expect(extractEarlyMoveId('{"moveId": 1.5,', candidates)).toBeNull();
  });

  it('extracts moveId once comma, closing brace, or whitespace follows the digits', () => {
    expect(extractEarlyMoveId('{"moveId": 12,"goa', candidates)).toBe(12);
    expect(extractEarlyMoveId('{"moveId":4}', candidates)).toBe(4);
    expect(extractEarlyMoveId('{"moveId": 1 \n', candidates)).toBe(1);
  });

  it('returns null when extracted id is not present in candidates', () => {
    expect(extractEarlyMoveId('{"moveId": 99,', candidates)).toBeNull();
    expect(extractEarlyMoveId('{"moveId": 0}', candidates)).toBeNull();
  });
});

describe('parseDecision', () => {
  const candidates = makeSampleCandidates([1, 2, 7]);

  it('parses valid JSON strings and plain objects', () => {
    const fromString = parseDecision(
      '{"moveId": 7, "goal": "clear", "reason": "  Limpa 2 linhas na coluna 4.  "}',
      candidates,
    );
    expect(fromString).toEqual({
      moveId: 7,
      goal: 'clear',
      reason: 'Limpa 2 linhas na coluna 4.',
    });

    const fromObject = parseDecision(
      { moveId: 2, goal: 'setup_tetris', reason: 'Mantém poço na coluna 10.' },
      candidates,
    );
    expect(fromObject).toEqual({
      moveId: 2,
      goal: 'setup_tetris',
      reason: 'Mantém poço na coluna 10.',
    });
  });

  it('normalizes unknown goal to stack and fills empty reason when moveId is valid', () => {
    const parsed = parseDecision({ moveId: 1, goal: 'attack', reason: '   ' }, candidates);
    expect(parsed).toEqual({
      moveId: 1,
      goal: 'stack',
      reason: 'Jogada selecionada.',
    });
  });

  it('strips think blocks and markdown fences from local 4B model outputs', () => {
    const raw =
      '<think>Evaluating {fake: 1} options...</think>\n```json\n{"moveId": 2, "goal": "clear", "reason": "Limpa linha mantendo base plana."}\n```';
    expect(parseDecision(raw, candidates)).toEqual({
      moveId: 2,
      goal: 'clear',
      reason: 'Limpa linha mantendo base plana.',
    });
  });

  it('rejects unknown moveId and malformed inputs', () => {
    expect(parseDecision({ moveId: 99, goal: 'clear', reason: 'nope' }, candidates)).toBeNull();
    expect(parseDecision({ moveId: 1.5, goal: 'clear', reason: 'float' }, candidates)).toBeNull();
    expect(parseDecision({ moveId: '1', goal: 'clear', reason: 'string id' }, candidates)).toBeNull();
    expect(parseDecision('not json at all', candidates)).toBeNull();
    expect(parseDecision(null, candidates)).toBeNull();
    expect(parseDecision([], candidates)).toBeNull();
  });
});

describe('decideLocally', () => {
  it('prefers clearing a completed row over leaving holes and reports clear goal in Portuguese', () => {
    const grid = createEmptyGrid();
    fillRowExcept(grid, 19, [8, 9]);

    const context = makeContext({
      grid,
      active: { kind: 'O', rotation: 0, x: 3, y: 0 },
      holdLocked: true,
    });

    const candidates = generateCandidateMoves(context);
    const decision = decideLocally(candidates, context);
    const chosen = candidates.find((c) => c.id === decision.moveId);

    expect(chosen).toBeDefined();
    expect(chosen?.linesCleared).toBe(1);
    expect(chosen?.totalHoles).toBe(0);
    expect(decision.goal).toBe('clear');
    expect(decision.reason).toContain('1 linha');
  });

  it('selects survive goal when the best move leaves maxHeight >= 13 without clearing', () => {
    const grid = createEmptyGrid();
    for (let row = 7; row <= 19; row += 1) {
      const currentRow = grid[row];
      if (currentRow !== undefined) {
        currentRow[0] = 'L';
      }
    }

    const context = makeContext({
      grid,
      active: { kind: 'O', rotation: 0, x: 3, y: 0 },
      holdLocked: true,
    });

    const candidates = generateCandidateMoves(context);
    const decision = decideLocally(candidates, context);

    expect(decision.goal).toBe('survive');
    expect(decision.reason).toContain('altura máx.');
  });

  it('selects setup_tetris when no lines are cleared, height is safe, and there are zero holes', () => {
    const context = makeContext({
      active: { kind: 'O', rotation: 0, x: 3, y: 0 },
      holdLocked: true,
      nextQueue: ['I', 'T', 'L'],
    });

    const candidates = generateCandidateMoves(context);
    const decision = decideLocally(candidates, context);

    expect(decision.goal).toBe('setup_tetris');
    expect(decision.reason.length).toBeGreaterThan(10);
  });
});
