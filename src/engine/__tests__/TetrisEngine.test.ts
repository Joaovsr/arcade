import { describe, expect, it } from 'vitest';
import { SevenBag } from '../bag';
import { calculateLineClearScore, getDropIntervalMs } from '../scoring';
import { TetrisEngine } from '../TetrisEngine';
import {
  BOARD_COLS,
  BOARD_VISIBLE_ROWS,
  PIECE_KINDS,
  type EngineEvent,
  type PieceKind,
  type Rotation,
} from '../types';

const IDENTITY_RNG = () => 0.999999;

function createOrderedRng(): () => number {
  const bagSamples = [4 / 7 + 0.001, 3 / 6 + 0.001, 2 / 5 + 0.001, 0.001, 1 / 3 + 0.001, 0.001];
  let index = 0;
  return () => {
    const value = bagSamples[index % bagSamples.length] ?? 0;
    index += 1;
    return value;
  };
}

function createStartedEngine(options?: { initialBestScore?: number; rng?: () => number }) {
  const engine = new TetrisEngine({
    initialBestScore: options?.initialBestScore,
    rng: options?.rng ?? IDENTITY_RNG,
  });
  const events: EngineEvent[] = [];
  engine.subscribe((event) => {
    events.push(event);
  });
  engine.start();
  return { engine, events };
}

function positionAndDrop(engine: TetrisEngine, rotation: Rotation, targetX: number): number {
  const initial = engine.getRenderFrame().active;
  expect(initial).not.toBeNull();
  if (initial === null) {
    return 0;
  }

  let rot = initial.rotation;
  while (rot !== rotation) {
    engine.dispatch('rotateCW');
    const nextActive = engine.getRenderFrame().active;
    if (nextActive === null || nextActive.rotation === rot) {
      break;
    }
    rot = nextActive.rotation;
  }

  for (let step = 0; step < 12; step += 1) {
    const active = engine.getRenderFrame().active;
    if (active === null || active.x === targetX) {
      break;
    }
    engine.dispatch(active.x < targetX ? 'moveRight' : 'moveLeft');
  }

  const beforeDrop = engine.getRenderFrame();
  const distance = (beforeDrop.ghostY ?? 0) - (beforeDrop.active?.y ?? 0);
  engine.dispatch('hardDrop');
  return distance;
}

describe('SevenBag', () => {
  it('deals all 7 unique pieces in every bag without duplicates', () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const bag = new SevenBag(rng);

    for (let bagIndex = 0; bagIndex < 5; bagIndex += 1) {
      const drawn: PieceKind[] = [];
      for (let i = 0; i < PIECE_KINDS.length; i += 1) {
        drawn.push(bag.next());
      }
      expect(new Set(drawn).size).toBe(PIECE_KINDS.length);
      for (const kind of PIECE_KINDS) {
        expect(drawn).toContain(kind);
      }
    }
  });

  it('peeks upcoming pieces without consuming them and resets cleanly', () => {
    const bag = new SevenBag(IDENTITY_RNG);
    expect(bag.peek(3)).toEqual(['I', 'O', 'T']);
    expect(bag.next()).toBe('I');
    expect(bag.peek(2)).toEqual(['O', 'T']);

    bag.reset();
    expect(bag.next()).toBe('I');
  });
});

describe('scoring', () => {
  it('computes smooth accelerating drop intervals with a 45ms floor', () => {
    expect(getDropIntervalMs(1)).toBe(1000);
    expect(getDropIntervalMs(2)).toBeLessThan(getDropIntervalMs(1));
    expect(getDropIntervalMs(5)).toBeLessThan(getDropIntervalMs(2));
    expect(getDropIntervalMs(10)).toBeLessThan(getDropIntervalMs(5));
    expect(getDropIntervalMs(20)).toBe(45);
    expect(getDropIntervalMs(50)).toBe(45);
  });

  it('scores single, double, triple, tetris, combo, and back-to-back tetris correctly', () => {
    expect(
      calculateLineClearScore({ linesCleared: 1, level: 1, combo: 0, backToBack: false }),
    ).toEqual({
      points: 100,
      clearKind: 'single',
      nextBackToBack: false,
      label: 'SINGLE',
    });

    expect(
      calculateLineClearScore({ linesCleared: 2, level: 2, combo: 0, backToBack: false }),
    ).toEqual({
      points: 600,
      clearKind: 'double',
      nextBackToBack: false,
      label: 'DOUBLE',
    });

    expect(
      calculateLineClearScore({ linesCleared: 3, level: 1, combo: 2, backToBack: true }),
    ).toEqual({
      points: 600,
      clearKind: 'triple',
      nextBackToBack: false,
      label: 'TRIPLE',
    });

    expect(
      calculateLineClearScore({ linesCleared: 4, level: 1, combo: 0, backToBack: false }),
    ).toEqual({
      points: 800,
      clearKind: 'tetris',
      nextBackToBack: true,
      label: 'TETRIS',
    });

    expect(
      calculateLineClearScore({ linesCleared: 4, level: 2, combo: 1, backToBack: true }),
    ).toEqual({
      points: 2500,
      clearKind: 'tetris',
      nextBackToBack: true,
      label: 'B2B TETRIS',
    });
  });
});

describe('TetrisEngine', () => {
  it('exposes visible board coordinates in render frames and lock/hardDrop events', () => {
    const { engine, events } = createStartedEngine();
    const frame = engine.getRenderFrame();

    expect(frame.grid).toHaveLength(BOARD_VISIBLE_ROWS);
    expect(frame.grid[0]).toHaveLength(BOARD_COLS);
    expect(frame.active).toEqual({ kind: 'I', rotation: 0, x: 3, y: -1 });
    expect(frame.ghostY).toBe(18);
    expect(frame.lockProgress).toBe(0);

    engine.dispatch('hardDrop');

    const hardDropEvent = events.find((e) => e.kind === 'hardDrop');
    expect(hardDropEvent).toBeDefined();
    if (hardDropEvent?.kind === 'hardDrop') {
      expect(hardDropEvent.distance).toBe(19);
      expect(hardDropEvent.cells).toEqual([
        { x: 3, y: 19 },
        { x: 4, y: 19 },
        { x: 5, y: 19 },
        { x: 6, y: 19 },
      ]);
    }

    const lockEvent = events.find((e) => e.kind === 'lock');
    expect(lockEvent).toBeDefined();
    if (lockEvent?.kind === 'lock') {
      expect(lockEvent.cells).toEqual([
        { x: 3, y: 19 },
        { x: 4, y: 19 },
        { x: 5, y: 19 },
        { x: 6, y: 19 },
      ]);
    }

    const afterFrame = engine.getRenderFrame();
    expect(afterFrame.grid[19]?.slice(3, 7)).toEqual(['I', 'I', 'I', 'I']);
  });

  it('applies SRS wall kicks to shift pieces away from left and right walls', () => {
    const { engine } = createStartedEngine();

    engine.dispatch('rotateCW');
    for (let i = 0; i < 6; i += 1) {
      engine.dispatch('moveLeft');
    }
    expect(engine.getRenderFrame().active?.x).toBe(-2);

    engine.dispatch('rotateCCW');
    const kickedFromLeft = engine.getRenderFrame().active;
    expect(kickedFromLeft?.rotation).toBe(0);
    expect(kickedFromLeft?.x).toBe(0);

    engine.dispatch('rotateCW');
    for (let i = 0; i < 10; i += 1) {
      engine.dispatch('moveRight');
    }
    expect(engine.getRenderFrame().active?.x).toBe(7);

    engine.dispatch('rotateCW');
    const kickedFromRight = engine.getRenderFrame().active;
    expect(kickedFromRight?.rotation).toBe(2);
    expect(kickedFromRight?.x).toBe(6);
  });

  it('awards +1 per soft drop row and +2 per hard drop row', () => {
    const { engine } = createStartedEngine();

    engine.dispatch('softDrop');
    engine.dispatch('softDrop');
    expect(engine.getHudSnapshot().stats.score).toBe(2);

    const beforeHardDrop = engine.getRenderFrame();
    expect(beforeHardDrop.active?.y).toBe(1);
    expect(beforeHardDrop.ghostY).toBe(18);

    engine.dispatch('hardDrop');
    expect(engine.getHudSnapshot().stats.score).toBe(2 + 17 * 2);
  });

  it('locks hold until the next piece locks, then allows swapping again', () => {
    const { engine, events } = createStartedEngine();
    expect(engine.getRenderFrame().active?.kind).toBe('I');
    expect(engine.getHudSnapshot().hold).toBeNull();
    expect(engine.getHudSnapshot().holdLocked).toBe(false);

    engine.dispatch('hold');
    expect(engine.getHudSnapshot().hold).toBe('I');
    expect(engine.getHudSnapshot().holdLocked).toBe(true);
    expect(engine.getRenderFrame().active?.kind).toBe('O');
    expect(events.some((e) => e.kind === 'hold' && e.piece === 'I')).toBe(true);

    engine.dispatch('hold');
    expect(engine.getHudSnapshot().hold).toBe('I');
    expect(engine.getRenderFrame().active?.kind).toBe('O');

    engine.dispatch('hardDrop');
    expect(engine.getHudSnapshot().holdLocked).toBe(false);
    expect(engine.getRenderFrame().active?.kind).toBe('T');

    engine.dispatch('hold');
    expect(engine.getHudSnapshot().hold).toBe('T');
    expect(engine.getHudSnapshot().holdLocked).toBe(true);
    expect(engine.getRenderFrame().active?.kind).toBe('I');
  });

  it('locks a grounded piece after 500ms and resets lock delay on move up to 15 times', () => {
    const { engine } = createStartedEngine();

    while (engine.getRenderFrame().active?.y !== engine.getRenderFrame().ghostY) {
      engine.dispatch('softDrop');
    }
    expect(engine.getRenderFrame().lockProgress).toBe(0);

    engine.tick(250);
    expect(engine.getHudSnapshot().stats.piecesPlaced).toBe(0);
    expect(engine.getRenderFrame().lockProgress).toBeCloseTo(0.5);

    engine.dispatch('moveLeft');
    expect(engine.getRenderFrame().lockProgress).toBe(0);

    for (let i = 0; i < 14; i += 1) {
      engine.tick(200);
      engine.dispatch(i % 2 === 0 ? 'moveRight' : 'moveLeft');
      expect(engine.getRenderFrame().lockProgress).toBe(0);
    }

    engine.tick(200);
    engine.dispatch('moveRight');
    expect(engine.getRenderFrame().lockProgress).toBeCloseTo(0.4);

    engine.tick(300);
    expect(engine.getHudSnapshot().stats.piecesPlaced).toBe(1);
    expect(engine.getRenderFrame().active?.kind).toBe('O');
  });

  it('clears lines with visible row indices and awards combo bonus on consecutive clears', () => {
    const { engine, events } = createStartedEngine({ rng: createOrderedRng() });

    positionAndDrop(engine, 1, 3);
    positionAndDrop(engine, 3, 6);
    positionAndDrop(engine, 0, 4);
    engine.dispatch('hold');
    positionAndDrop(engine, 0, 4);
    positionAndDrop(engine, 0, 4);
    positionAndDrop(engine, 0, 4);

    positionAndDrop(engine, 0, 4);
    positionAndDrop(engine, 0, 4);
    positionAndDrop(engine, 0, 7);

    expect(engine.getRenderFrame().active?.kind).toBe('I');
    const scoreBeforeFirst = engine.getHudSnapshot().stats.score;
    const distanceFirst = positionAndDrop(engine, 0, 0);

    expect(engine.getHudSnapshot().stats.lines).toBe(1);
    expect(engine.getHudSnapshot().stats.combo).toBe(0);
    expect(engine.getHudSnapshot().stats.score).toBe(scoreBeforeFirst + distanceFirst * 2 + 100);
    expect(engine.getHudSnapshot().callout?.label).toBe('SINGLE');

    engine.dispatch('hold');
    expect(engine.getRenderFrame().active?.kind).toBe('I');
    const scoreBeforeSecond = engine.getHudSnapshot().stats.score;
    const distanceSecond = positionAndDrop(engine, 0, 0);

    expect(engine.getHudSnapshot().stats.lines).toBe(2);
    expect(engine.getHudSnapshot().stats.combo).toBe(1);
    expect(engine.getHudSnapshot().stats.maxCombo).toBe(1);
    expect(engine.getHudSnapshot().stats.score).toBe(scoreBeforeSecond + distanceSecond * 2 + 150);

    const lineClears = events.filter((item) => item.kind === 'lineClear');
    expect(lineClears).toHaveLength(2);
    if (lineClears[0]?.kind === 'lineClear' && lineClears[1]?.kind === 'lineClear') {
      expect(lineClears[0].rows).toEqual([19]);
      expect(lineClears[0].clearKind).toBe('single');
      expect(lineClears[0].combo).toBe(0);
      expect(lineClears[1].rows).toEqual([19]);
      expect(lineClears[1].clearKind).toBe('single');
      expect(lineClears[1].combo).toBe(1);
    }
  });

  it('clears a tetris and a back-to-back tetris with 1.5x bonus and visible row indices', () => {
    const { engine, events } = createStartedEngine({ rng: createOrderedRng() });

    const build4x4 = (leftCol: number) => {
      positionAndDrop(engine, 1, leftCol - 1);
      positionAndDrop(engine, 3, leftCol + 2);
      positionAndDrop(engine, 0, leftCol);
      positionAndDrop(engine, 0, leftCol);
    };

    build4x4(0);
    positionAndDrop(engine, 0, 4);
    positionAndDrop(engine, 1, 5);
    engine.dispatch('hold');

    build4x4(0);
    positionAndDrop(engine, 1, 3);
    positionAndDrop(engine, 1, -1);
    positionAndDrop(engine, 1, 1);

    positionAndDrop(engine, 1, -1);
    positionAndDrop(engine, 2, 5);
    positionAndDrop(engine, 0, 1);
    positionAndDrop(engine, 3, 7);
    positionAndDrop(engine, 0, 4);
    positionAndDrop(engine, 1, 5);
    positionAndDrop(engine, 0, 0);

    positionAndDrop(engine, 1, -1);
    positionAndDrop(engine, 3, 2);
    positionAndDrop(engine, 0, 1);

    expect(engine.getRenderFrame().active?.kind).toBe('I');
    const scoreBeforeTetris1 = engine.getHudSnapshot().stats.score;
    const distance1 = positionAndDrop(engine, 3, 8);

    expect(engine.getHudSnapshot().stats.lines).toBe(4);
    expect(engine.getHudSnapshot().stats.backToBack).toBe(true);
    expect(engine.getHudSnapshot().callout?.label).toBe('TETRIS');
    expect(engine.getHudSnapshot().stats.score).toBe(scoreBeforeTetris1 + distance1 * 2 + 800);

    positionAndDrop(engine, 1, 3);
    positionAndDrop(engine, 1, -1);
    positionAndDrop(engine, 1, 1);

    positionAndDrop(engine, 0, 0);
    positionAndDrop(engine, 2, 5);
    positionAndDrop(engine, 0, 5);
    positionAndDrop(engine, 3, 7);
    positionAndDrop(engine, 0, 4);
    positionAndDrop(engine, 0, 5);
    positionAndDrop(engine, 0, 4);

    positionAndDrop(engine, 0, 6);
    positionAndDrop(engine, 0, 6);
    positionAndDrop(engine, 0, 6);

    expect(engine.getRenderFrame().active?.kind).toBe('I');
    const scoreBeforeTetris2 = engine.getHudSnapshot().stats.score;
    const distance2 = positionAndDrop(engine, 3, 8);

    expect(engine.getHudSnapshot().stats.lines).toBe(8);
    expect(engine.getHudSnapshot().stats.backToBack).toBe(true);
    expect(engine.getHudSnapshot().callout?.label).toBe('B2B TETRIS');
    expect(engine.getHudSnapshot().stats.score).toBe(scoreBeforeTetris2 + distance2 * 2 + 1200);

    const lineClears = events.filter((e) => e.kind === 'lineClear');
    expect(lineClears).toHaveLength(2);
    if (lineClears[0]?.kind === 'lineClear' && lineClears[1]?.kind === 'lineClear') {
      expect(lineClears[0].clearKind).toBe('tetris');
      expect(lineClears[0].backToBack).toBe(false);
      expect(lineClears[0].rows).toEqual([16, 17, 18, 19]);
      expect(lineClears[1].clearKind).toBe('tetris');
      expect(lineClears[1].backToBack).toBe(true);
      expect(lineClears[1].rows).toEqual([16, 17, 18, 19]);
    }
  });

  it('handles pause, resume, requestRestart, cancelRestart, and confirmRestart transitions', () => {
    const { engine } = createStartedEngine();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });

    engine.pause();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'paused' });

    const activeWhilePaused = engine.getRenderFrame().active;
    engine.dispatch('moveLeft');
    engine.tick(2000);
    expect(engine.getRenderFrame().active).toEqual(activeWhilePaused);

    engine.requestRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'confirm_restart', returnTo: 'paused' });

    engine.cancelRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'paused' });

    engine.resume();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });

    engine.dispatch('softDrop');
    expect(engine.getHudSnapshot().stats.score).toBe(1);

    engine.requestRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'confirm_restart', returnTo: 'playing' });

    engine.cancelRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });

    engine.requestRestart();
    engine.confirmRestart();
    expect(engine.getHudSnapshot().phase).toEqual({ kind: 'playing' });
    expect(engine.getHudSnapshot().stats.score).toBe(0);
    expect(engine.getHudSnapshot().stats.piecesPlaced).toBe(0);
  });

  it('triggers gameOver with accurate isNewRecord flag', () => {
    const { engine: recordEngine, events: recordEvents } = createStartedEngine({
      initialBestScore: 10,
    });

    while (recordEngine.getHudSnapshot().phase.kind === 'playing') {
      recordEngine.dispatch('hardDrop');
    }

    const recordSnapshot = recordEngine.getHudSnapshot();
    expect(recordSnapshot.phase).toEqual({ kind: 'gameover', isNewRecord: true });
    expect(recordSnapshot.stats.score).toBeGreaterThan(10);
    expect(recordSnapshot.stats.bestScore).toBe(recordSnapshot.stats.score);
    expect(
      recordEvents.some(
        (e) =>
          e.kind === 'gameOver' &&
          e.isNewRecord === true &&
          e.score === recordSnapshot.stats.score,
      ),
    ).toBe(true);

    const { engine: noRecordEngine } = createStartedEngine({
      initialBestScore: 100000,
    });
    while (noRecordEngine.getHudSnapshot().phase.kind === 'playing') {
      noRecordEngine.dispatch('hardDrop');
    }
    expect(noRecordEngine.getHudSnapshot().phase).toEqual({ kind: 'gameover', isNewRecord: false });
    expect(noRecordEngine.getHudSnapshot().stats.bestScore).toBe(100000);
  });

  it('only emits hud events when HUD-visible fields or elapsed whole seconds change', () => {
    const { engine, events } = createStartedEngine();
    events.length = 0;

    for (let i = 0; i < 30; i += 1) {
      engine.tick(16);
    }
    expect(events.filter((e) => e.kind === 'hud')).toHaveLength(0);

    engine.tick(600);
    expect(events.filter((e) => e.kind === 'hud')).toHaveLength(1);
  });
});
