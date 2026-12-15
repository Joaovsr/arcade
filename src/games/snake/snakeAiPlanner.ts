import type { AiDecisionMetrics, AiGoal, AiMoveProbability } from '../../ai/types';
import type { GridPoint } from '../../engine/types';
import {
  SNAKE_COLS,
  SNAKE_ROWS,
  type SnakeAiOption,
  type SnakeDirection,
  type SnakeRenderFrame,
  type SnakeRoutePlan,
  type SnakeRouteStrategy,
} from './types';

const GRID_SIZE = SNAKE_COLS * SNAKE_ROWS;
const UNREACHABLE_FOOD_DIST = 99;
const MAX_PREVIEW_PATH_LEN = 6;
const SOFTMAX_TEMPERATURE = 22;

const DIRECTIONS: readonly SnakeDirection[] = ['up', 'down', 'left', 'right'];

const DIRECTION_DELTAS: Readonly<Record<SnakeDirection, GridPoint>> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const OPPOSITE_DIRECTION: Readonly<Record<SnakeDirection, SnakeDirection>> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

const DIRECTION_LABELS: Readonly<Record<SnakeDirection, string>> = {
  up: 'Cima ↑',
  down: 'Baixo ↓',
  left: 'Esquerda ←',
  right: 'Direita →',
};

interface EvaluatedDraft {
  readonly direction: SnakeDirection;
  readonly nextHead: GridPoint;
  readonly eatsFood: boolean;
  readonly foodDist: number;
  readonly reachableCells: number;
  readonly canReachTail: boolean;
  readonly isSafe: boolean;
  readonly heuristicScore: number;
  readonly label: string;
  readonly description: string;
}

function isInBounds(x: number, y: number): boolean {
  return x >= 0 && x < SNAKE_COLS && y >= 0 && y < SNAKE_ROWS;
}

function toIndex(x: number, y: number): number {
  return y * SNAKE_COLS + x;
}

function buildBlockedGrid(segments: readonly GridPoint[], ignoreLastCount: number): Uint8Array {
  const blocked = new Uint8Array(GRID_SIZE);
  const limit = Math.max(0, segments.length - ignoreLastCount);
  for (let i = 0; i < limit; i += 1) {
    const seg = segments[i];
    if (seg !== undefined && isInBounds(seg.x, seg.y)) {
      blocked[toIndex(seg.x, seg.y)] = 1;
    }
  }
  return blocked;
}

function formatOptionDescription(
  isSafe: boolean,
  eatsFood: boolean,
  foodDist: number,
  reachableCells: number,
  canReachTail: boolean,
): string {
  if (!isSafe) {
    return 'Colisão imediata';
  }
  const tailText = canReachTail ? 'sim' : 'não';
  if (eatsFood) {
    return `Come maçã! espaço=${reachableCells} cauda=${tailText}`;
  }
  if (foodDist < UNREACHABLE_FOOD_DIST) {
    return `dist=${foodDist} espaço=${reachableCells} cauda=${tailText}`;
  }
  return `sem rota espaço=${reachableCells} cauda=${tailText}`;
}

export function evaluateSnakeOptions(frame: SnakeRenderFrame): SnakeAiOption[] {
  const head = frame.segments[0];
  if (head === undefined) {
    return [];
  }

  const opposite = OPPOSITE_DIRECTION[frame.direction];
  const candidateDirections = DIRECTIONS.filter((dir) => dir !== opposite);
  const drafts: EvaluatedDraft[] = [];

  for (const direction of candidateDirections) {
    const delta = DIRECTION_DELTAS[direction];
    const nextHead: GridPoint = { x: head.x + delta.x, y: head.y + delta.y };
    const inBounds = isInBounds(nextHead.x, nextHead.y);
    const eatsFood =
      inBounds && nextHead.x === frame.food.x && nextHead.y === frame.food.y;

    let collides = false;
    if (inBounds) {
      const checkLimit = eatsFood
        ? frame.segments.length
        : Math.max(0, frame.segments.length - 1);
      for (let i = 0; i < checkLimit; i += 1) {
        const seg = frame.segments[i];
        if (seg !== undefined && seg.x === nextHead.x && seg.y === nextHead.y) {
          collides = true;
          break;
        }
      }
    }

    const isSafe = inBounds && !collides;
    const label = DIRECTION_LABELS[direction];

    if (!isSafe) {
      drafts.push({
        direction,
        nextHead,
        eatsFood: false,
        foodDist: UNREACHABLE_FOOD_DIST,
        reachableCells: 0,
        canReachTail: false,
        isSafe: false,
        heuristicScore: -1000,
        label,
        description: formatOptionDescription(false, false, UNREACHABLE_FOOD_DIST, 0, false),
      });
      continue;
    }

    const nextSegments: GridPoint[] = eatsFood
      ? [nextHead, ...frame.segments]
      : [nextHead, ...frame.segments.slice(0, frame.segments.length - 1)];

    const snakeLen = nextSegments.length;
    const totalFreeCells = Math.max(0, GRID_SIZE - snakeLen);
    const blocked = buildBlockedGrid(nextSegments, 0);
    const visited = new Uint8Array(GRID_SIZE);
    const dist = new Int16Array(GRID_SIZE);
    dist.fill(-1);

    const headIdx = toIndex(nextHead.x, nextHead.y);
    const tail = nextSegments[snakeLen - 1];
    const tailIdx = tail !== undefined && isInBounds(tail.x, tail.y) ? toIndex(tail.x, tail.y) : -1;
    const foodIdx = isInBounds(frame.food.x, frame.food.y)
      ? toIndex(frame.food.x, frame.food.y)
      : -1;

    const queue = new Int16Array(GRID_SIZE);
    let qHead = 0;
    let qTail = 0;
    visited[headIdx] = 1;
    dist[headIdx] = 0;
    queue[qTail] = headIdx;
    qTail += 1;

    let reachableCells = 0;
    let canReachTail = snakeLen <= 1;
    let foodDist = eatsFood ? 0 : UNREACHABLE_FOOD_DIST;
    let freeNeighbors = 0;

    while (qHead < qTail) {
      const currIdx = queue[qHead] ?? 0;
      qHead += 1;
      const cx = currIdx % SNAKE_COLS;
      const cy = (currIdx - cx) / SNAKE_COLS;
      const currDist = dist[currIdx] ?? 0;

      for (const dir of DIRECTIONS) {
        const d = DIRECTION_DELTAS[dir];
        const nx = cx + d.x;
        const ny = cy + d.y;
        if (!isInBounds(nx, ny)) {
          continue;
        }
        const nIdx = toIndex(nx, ny);

        if (nIdx === tailIdx && (snakeLen >= 3 || currIdx !== headIdx)) {
          canReachTail = true;
        }

        if (currIdx === headIdx && (blocked[nIdx] === 0 || (nIdx === tailIdx && snakeLen >= 3))) {
          freeNeighbors += 1;
        }

        if (visited[nIdx] === 1 || blocked[nIdx] === 1) {
          continue;
        }

        visited[nIdx] = 1;
        const nextDist = currDist + 1;
        dist[nIdx] = nextDist;
        reachableCells += 1;

        if (!eatsFood && nIdx === foodIdx) {
          foodDist = nextDist;
        }

        queue[qTail] = nIdx;
        qTail += 1;
      }
    }

    let heuristicScore = 0;

    if (eatsFood && totalFreeCells === 0) {
      heuristicScore = 1000;
    } else {
      if (reachableCells === 0 && !canReachTail) {
        heuristicScore -= 500;
      } else if (reachableCells < snakeLen) {
        const deficit = snakeLen - reachableCells;
        if (!canReachTail) {
          heuristicScore -= 180 + deficit * 8;
        } else {
          heuristicScore -= 24 + deficit * 1.5;
        }
      }

      if (totalFreeCells > 0) {
        heuristicScore += (reachableCells / totalFreeCells) * 45;
      }

      heuristicScore += canReachTail ? 28 : -35;

      if (eatsFood) {
        if (canReachTail || reachableCells >= snakeLen) {
          heuristicScore += 120;
        } else {
          heuristicScore -= 25;
        }
      } else if (foodDist < UNREACHABLE_FOOD_DIST) {
        heuristicScore += Math.max(0, 42 - foodDist * 1.6);
      } else {
        heuristicScore -= 12;
      }

      if (!eatsFood && freeNeighbors <= 1 && reachableCells < snakeLen * 2) {
        heuristicScore -= 10;
      }

      if (direction === frame.direction) {
        heuristicScore += 0.3;
      }
    }

    drafts.push({
      direction,
      nextHead,
      eatsFood,
      foodDist,
      reachableCells,
      canReachTail,
      isSafe: true,
      heuristicScore: Math.round(heuristicScore * 100) / 100,
      label,
      description: formatOptionDescription(
        true,
        eatsFood,
        foodDist,
        reachableCells,
        canReachTail,
      ),
    });
  }

  const safeDrafts = drafts.filter((item) => item.isSafe);
  const pool = safeDrafts.length > 0 ? safeDrafts : drafts;

  pool.sort((a, b) => {
    if (b.heuristicScore !== a.heuristicScore) {
      return b.heuristicScore - a.heuristicScore;
    }
    if (a.eatsFood !== b.eatsFood) {
      return a.eatsFood ? -1 : 1;
    }
    if (b.reachableCells !== a.reachableCells) {
      return b.reachableCells - a.reachableCells;
    }
    return a.foodDist - b.foodDist;
  });

  return pool.map((draft, index) => ({
    id: index + 1,
    direction: draft.direction,
    nextHead: draft.nextHead,
    eatsFood: draft.eatsFood,
    foodDist: draft.foodDist,
    reachableCells: draft.reachableCells,
    canReachTail: draft.canReachTail,
    isSafe: draft.isSafe,
    heuristicScore: draft.heuristicScore,
    label: draft.label,
    description: draft.description,
  }));
}

export function computePreviewPath(
  frame: SnakeRenderFrame,
  direction: SnakeDirection,
): GridPoint[] {
  const head = frame.segments[0];
  if (head === undefined) {
    return [];
  }

  const delta = DIRECTION_DELTAS[direction];
  const nextHead: GridPoint = { x: head.x + delta.x, y: head.y + delta.y };
  if (!isInBounds(nextHead.x, nextHead.y)) {
    return [];
  }

  const eatsFood = nextHead.x === frame.food.x && nextHead.y === frame.food.y;
  const collisionLimit = eatsFood
    ? frame.segments.length
    : Math.max(0, frame.segments.length - 1);
  for (let i = 0; i < collisionLimit; i += 1) {
    const seg = frame.segments[i];
    if (seg !== undefined && seg.x === nextHead.x && seg.y === nextHead.y) {
      return [];
    }
  }

  if (eatsFood) {
    return [nextHead];
  }

  const nextSegments: GridPoint[] = [
    nextHead,
    ...frame.segments.slice(0, frame.segments.length - 1),
  ];
  const blocked = buildBlockedGrid(nextSegments, 1);
  const startIdx = toIndex(nextHead.x, nextHead.y);
  const goalIdx = isInBounds(frame.food.x, frame.food.y)
    ? toIndex(frame.food.x, frame.food.y)
    : -1;

  if (goalIdx === -1) {
    return [nextHead];
  }

  const visited = new Uint8Array(GRID_SIZE);
  const parent = new Int16Array(GRID_SIZE);
  parent.fill(-1);
  const queue = new Int16Array(GRID_SIZE);

  let qHead = 0;
  let qTail = 0;
  visited[startIdx] = 1;
  queue[qTail] = startIdx;
  qTail += 1;

  let found = false;
  while (qHead < qTail) {
    const currIdx = queue[qHead] ?? 0;
    qHead += 1;
    if (currIdx === goalIdx) {
      found = true;
      break;
    }

    const cx = currIdx % SNAKE_COLS;
    const cy = (currIdx - cx) / SNAKE_COLS;
    for (const dir of DIRECTIONS) {
      const d = DIRECTION_DELTAS[dir];
      const nx = cx + d.x;
      const ny = cy + d.y;
      if (!isInBounds(nx, ny)) {
        continue;
      }
      const nIdx = toIndex(nx, ny);
      if (visited[nIdx] === 1 || (blocked[nIdx] === 1 && nIdx !== goalIdx)) {
        continue;
      }
      visited[nIdx] = 1;
      parent[nIdx] = currIdx;
      queue[qTail] = nIdx;
      qTail += 1;
    }
  }

  if (!found) {
    return [nextHead];
  }

  const reversed: GridPoint[] = [];
  let cursor = goalIdx;
  while (cursor !== -1) {
    const x = cursor % SNAKE_COLS;
    const y = (cursor - x) / SNAKE_COLS;
    reversed.push({ x, y });
    if (cursor === startIdx) {
      break;
    }
    cursor = parent[cursor] ?? -1;
  }

  reversed.reverse();
  return reversed.slice(0, MAX_PREVIEW_PATH_LEN);
}

export function formatSnakeBoardAscii(frame: SnakeRenderFrame): string {
  const rows: string[][] = Array.from({ length: SNAKE_ROWS }, () =>
    Array.from<string>({ length: SNAKE_COLS }).fill('.'),
  );

  if (isInBounds(frame.food.x, frame.food.y)) {
    const foodRow = rows[frame.food.y];
    if (foodRow !== undefined) {
      foodRow[frame.food.x] = '*';
    }
  }

  const len = frame.segments.length;
  for (let i = 1; i < len; i += 1) {
    const seg = frame.segments[i];
    if (seg === undefined || !isInBounds(seg.x, seg.y)) {
      continue;
    }
    const row = rows[seg.y];
    if (row !== undefined) {
      row[seg.x] = i === len - 1 ? 'T' : 'o';
    }
  }

  const head = frame.segments[0];
  if (head !== undefined && isInBounds(head.x, head.y)) {
    const headRow = rows[head.y];
    if (headRow !== undefined) {
      headRow[head.x] = 'H';
    }
  }

  const headCoords = head !== undefined ? `(${head.x},${head.y})` : '(?,?)';
  const summary = `Head:${headCoords} Dir:${frame.direction} Food:(${frame.food.x},${frame.food.y}) Len:${len}`;
  const gridLines = rows.map((row) => row.join(''));
  return [summary, ...gridLines].join('\n');
}

export function decideSnakeLocally(options: readonly SnakeAiOption[]): {
  moveId: number;
  goal: AiGoal;
  reason: string;
  metrics: AiDecisionMetrics;
} {
  const first = options[0];
  if (first === undefined) {
    return {
      moveId: 1,
      goal: 'survive',
      reason: 'Nenhuma direção disponível.',
      metrics: {
        confidence: 0,
        dangerProbability: 1,
        cachedTokens: 0,
        topProbabilities: [],
      },
    };
  }

  let chosen = first;
  for (const option of options) {
    if (option.heuristicScore > chosen.heuristicScore) {
      chosen = option;
    }
  }

  const maxScore = chosen.heuristicScore;
  const weights = options.map((option) =>
    Math.exp(Math.max(-30, (option.heuristicScore - maxScore) / SOFTMAX_TEMPERATURE)),
  );
  const weightSum = weights.reduce((acc, weight) => acc + weight, 0) || 1;

  const rankedProbabilities: AiMoveProbability[] = options
    .map((option, index) => ({
      moveId: option.id,
      label: option.label,
      probability: (weights[index] ?? 0) / weightSum,
    }))
    .sort((a, b) => b.probability - a.probability);

  const chosenProbability =
    rankedProbabilities.find((item) => item.moveId === chosen.id)?.probability ?? 1;
  const safeCount = options.filter((option) => option.isSafe).length;

  let dangerProbability: number;
  if (!chosen.isSafe || safeCount === 0) {
    dangerProbability = 0.98;
  } else {
    const spacePressure = Math.max(
      0,
      Math.min(1, 1 - chosen.reachableCells / Math.max(1, GRID_SIZE * 0.45)),
    );
    const exitPressure = safeCount === 1 ? 0.35 : safeCount === 2 ? 0.1 : 0;
    const tailPressure = chosen.canReachTail ? 0 : 0.35;
    dangerProbability = Math.max(
      0.02,
      Math.min(0.98, spacePressure * 0.45 + exitPressure + tailPressure),
    );
  }

  let goal: AiGoal;
  if (chosen.eatsFood && chosen.isSafe) {
    goal = 'clear';
  } else if (!chosen.isSafe || !chosen.canReachTail || safeCount <= 1 || dangerProbability >= 0.6) {
    goal = 'survive';
  } else if (chosen.foodDist < UNREACHABLE_FOOD_DIST) {
    goal = 'setup_tetris';
  } else {
    goal = 'stack';
  }

  let reason: string;
  if (!chosen.isSafe) {
    reason = 'Sem saída segura disponível; último recurso.';
  } else if (chosen.eatsFood) {
    reason = `Come a maçã (${chosen.label}) mantendo ${chosen.reachableCells} células livres.`;
  } else if (goal === 'survive') {
    reason = `Escapa para ${chosen.label} preservando ${chosen.reachableCells} células livres.`;
  } else if (chosen.foodDist < UNREACHABLE_FOOD_DIST) {
    reason = `Segue ${chosen.label} rumo à maçã (dist ${chosen.foodDist}, espaço ${chosen.reachableCells}).`;
  } else {
    reason = `Mantém espaço aberto em ${chosen.label} (${chosen.reachableCells} células livres).`;
  }

  return {
    moveId: chosen.id,
    goal,
    reason,
    metrics: {
      confidence: Math.max(0, Math.min(1, chosenProbability)),
      dangerProbability,
      cachedTokens: 0,
      topProbabilities: rankedProbabilities.slice(0, 3),
    },
  };
}

const DIRECTION_ARROWS: Readonly<Record<SnakeDirection, string>> = {
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
};

const DIRECTION_SHORT_NAME: Readonly<Record<SnakeDirection, string>> = {
  up: 'Cima',
  down: 'Baixo',
  left: 'Esq',
  right: 'Dir',
};

function deltaToDirection(dx: number, dy: number): SnakeDirection | null {
  if (dx === 1 && dy === 0) return 'right';
  if (dx === -1 && dy === 0) return 'left';
  if (dx === 0 && dy === -1) return 'up';
  if (dx === 0 && dy === 1) return 'down';
  return null;
}

export function formatDirectionSequenceCompact(directions: readonly SnakeDirection[]): string {
  if (directions.length === 0) {
    return '';
  }
  const runs: string[] = [];
  let current = directions[0]!;
  let count = 1;
  for (let i = 1; i < directions.length; i += 1) {
    const dir = directions[i]!;
    if (dir === current) {
      count += 1;
    } else {
      runs.push(`${count}${DIRECTION_ARROWS[current]}`);
      current = dir;
      count = 1;
    }
  }
  runs.push(`${count}${DIRECTION_ARROWS[current]}`);
  return runs.join(' ');
}

export function isImmediateMoveSafe(frame: SnakeRenderFrame, direction: SnakeDirection): boolean {
  const head = frame.segments[0];
  if (head === undefined) {
    return false;
  }
  if (direction === OPPOSITE_DIRECTION[frame.direction]) {
    return false;
  }
  const delta = DIRECTION_DELTAS[direction];
  const nx = head.x + delta.x;
  const ny = head.y + delta.y;
  if (!isInBounds(nx, ny)) {
    return false;
  }
  const eatsFood = nx === frame.food.x && ny === frame.food.y;
  const limit = eatsFood ? frame.segments.length : Math.max(0, frame.segments.length - 1);
  for (let i = 0; i < limit; i += 1) {
    const seg = frame.segments[i];
    if (seg !== undefined && seg.x === nx && seg.y === ny) {
      return false;
    }
  }
  return true;
}

export function pickEmergencySafeDirection(frame: SnakeRenderFrame): SnakeDirection | null {
  const options = evaluateSnakeOptions(frame);
  const safe = options.find((opt) => opt.isSafe);
  return safe !== undefined ? safe.direction : null;
}

function findBfsDirections(
  start: GridPoint,
  goal: GridPoint,
  blocked: Uint8Array,
  forbiddenFirstDir: SnakeDirection | null,
): SnakeDirection[] | null {
  if (!isInBounds(start.x, start.y) || !isInBounds(goal.x, goal.y)) {
    return null;
  }
  const startIdx = toIndex(start.x, start.y);
  const goalIdx = toIndex(goal.x, goal.y);
  if (startIdx === goalIdx) {
    return [];
  }

  const visited = new Uint8Array(GRID_SIZE);
  const parent = new Int16Array(GRID_SIZE);
  parent.fill(-1);
  const queue = new Int16Array(GRID_SIZE);
  let qHead = 0;
  let qTail = 0;
  visited[startIdx] = 1;
  queue[qTail] = startIdx;
  qTail += 1;

  let found = false;
  while (qHead < qTail) {
    const currIdx = queue[qHead] ?? 0;
    qHead += 1;
    if (currIdx === goalIdx) {
      found = true;
      break;
    }
    const cx = currIdx % SNAKE_COLS;
    const cy = (currIdx - cx) / SNAKE_COLS;
    for (const dir of DIRECTIONS) {
      if (currIdx === startIdx && dir === forbiddenFirstDir) {
        continue;
      }
      const d = DIRECTION_DELTAS[dir];
      const nx = cx + d.x;
      const ny = cy + d.y;
      if (!isInBounds(nx, ny)) {
        continue;
      }
      const nIdx = toIndex(nx, ny);
      if (visited[nIdx] === 1 || (blocked[nIdx] === 1 && nIdx !== goalIdx)) {
        continue;
      }
      visited[nIdx] = 1;
      parent[nIdx] = currIdx;
      queue[qTail] = nIdx;
      qTail += 1;
    }
  }

  if (!found) {
    return null;
  }

  const dirs: SnakeDirection[] = [];
  let cursor = goalIdx;
  while (cursor !== startIdx && cursor !== -1) {
    const prev = parent[cursor] ?? -1;
    if (prev === -1) {
      return null;
    }
    const cx = cursor % SNAKE_COLS;
    const cy = (cursor - cx) / SNAKE_COLS;
    const px = prev % SNAKE_COLS;
    const py = (prev - px) / SNAKE_COLS;
    const dir = deltaToDirection(cx - px, cy - py);
    if (dir === null) {
      return null;
    }
    dirs.push(dir);
    cursor = prev;
  }
  dirs.reverse();
  return dirs;
}

function findSafeWeightedDirections(
  start: GridPoint,
  goal: GridPoint,
  blocked: Uint8Array,
  forbiddenFirstDir: SnakeDirection | null,
): SnakeDirection[] | null {
  if (!isInBounds(start.x, start.y) || !isInBounds(goal.x, goal.y)) {
    return null;
  }
  const startIdx = toIndex(start.x, start.y);
  const goalIdx = toIndex(goal.x, goal.y);
  if (startIdx === goalIdx) {
    return [];
  }

  const dist = new Float64Array(GRID_SIZE);
  dist.fill(Infinity);
  const frontier = new Set([startIdx]);
  const parent = new Int16Array(GRID_SIZE);
  parent.fill(-1);
  dist[startIdx] = 0;

  // Each step costs at least one, so Manhattan distance never overestimates.
  while (frontier.size > 0) {
    let bestIdx = -1;
    let bestEstimate = Infinity;
    for (const i of frontier) {
      const remaining =
        Math.abs(i % SNAKE_COLS - goal.x) + Math.abs(Math.floor(i / SNAKE_COLS) - goal.y);
      const estimate = dist[i]! + remaining;
      if (estimate < bestEstimate) {
        bestEstimate = estimate;
        bestIdx = i;
      }
    }
    if (bestIdx === goalIdx) {
      break;
    }
    frontier.delete(bestIdx);
    const bestDist = dist[bestIdx]!;

    const cx = bestIdx % SNAKE_COLS;
    const cy = (bestIdx - cx) / SNAKE_COLS;
    for (const dir of DIRECTIONS) {
      if (bestIdx === startIdx && dir === forbiddenFirstDir) {
        continue;
      }
      const d = DIRECTION_DELTAS[dir];
      const nx = cx + d.x;
      const ny = cy + d.y;
      if (!isInBounds(nx, ny)) {
        continue;
      }
      const nIdx = toIndex(nx, ny);
      if (blocked[nIdx] === 1 && nIdx !== goalIdx) {
        continue;
      }
      let stepCost = 1;
      if (nx === 0 || nx === SNAKE_COLS - 1 || ny === 0 || ny === SNAKE_ROWS - 1) {
        stepCost += 0.45;
      }
      let adjacentBlocked = 0;
      for (const adjDir of DIRECTIONS) {
        const ad = DIRECTION_DELTAS[adjDir];
        const ax = nx + ad.x;
        const ay = ny + ad.y;
        if (!isInBounds(ax, ay) || blocked[toIndex(ax, ay)] === 1) {
          adjacentBlocked += 1;
        }
      }
      stepCost += adjacentBlocked * 0.35;

      const candidateDist = bestDist + stepCost;
      if (candidateDist < (dist[nIdx] ?? Infinity)) {
        dist[nIdx] = candidateDist;
        parent[nIdx] = bestIdx;
        frontier.add(nIdx);
      }
    }
  }

  if (!Number.isFinite(dist[goalIdx])) {
    return null;
  }

  const dirs: SnakeDirection[] = [];
  let cursor = goalIdx;
  while (cursor !== startIdx && cursor !== -1) {
    const prev = parent[cursor] ?? -1;
    if (prev === -1) {
      return null;
    }
    const cx = cursor % SNAKE_COLS;
    const cy = (cursor - cx) / SNAKE_COLS;
    const px = prev % SNAKE_COLS;
    const py = (prev - px) / SNAKE_COLS;
    const dir = deltaToDirection(cx - px, cy - py);
    if (dir === null) {
      return null;
    }
    dirs.push(dir);
    cursor = prev;
  }
  dirs.reverse();
  return dirs;
}

function measurePostState(segments: readonly GridPoint[]): {
  readonly reachableCells: number;
  readonly canReachTail: boolean;
} {
  const head = segments[0];
  if (head === undefined || !isInBounds(head.x, head.y)) {
    return { reachableCells: 0, canReachTail: false };
  }
  const len = segments.length;
  const blocked = buildBlockedGrid(segments, 0);
  const visited = new Uint8Array(GRID_SIZE);
  const queue = new Int16Array(GRID_SIZE);
  const headIdx = toIndex(head.x, head.y);
  const tail = segments[len - 1];
  const tailIdx = tail !== undefined && isInBounds(tail.x, tail.y) ? toIndex(tail.x, tail.y) : -1;

  let qHead = 0;
  let qTail = 0;
  visited[headIdx] = 1;
  queue[qTail] = headIdx;
  qTail += 1;

  let reachableCells = 0;
  let canReachTail = len <= 1;

  while (qHead < qTail) {
    const currIdx = queue[qHead] ?? 0;
    qHead += 1;
    const cx = currIdx % SNAKE_COLS;
    const cy = (currIdx - cx) / SNAKE_COLS;

    for (const dir of DIRECTIONS) {
      const d = DIRECTION_DELTAS[dir];
      const nx = cx + d.x;
      const ny = cy + d.y;
      if (!isInBounds(nx, ny)) {
        continue;
      }
      const nIdx = toIndex(nx, ny);
      if (nIdx === tailIdx && (len >= 3 || currIdx !== headIdx)) {
        canReachTail = true;
      }
      if (visited[nIdx] === 1 || blocked[nIdx] === 1) {
        continue;
      }
      visited[nIdx] = 1;
      reachableCells += 1;
      queue[qTail] = nIdx;
      qTail += 1;
    }
  }

  return { reachableCells, canReachTail };
}

interface RouteDraft {
  readonly strategy: SnakeRouteStrategy;
  readonly directions: readonly SnakeDirection[];
  readonly path: readonly GridPoint[];
  readonly targetCell: GridPoint;
  readonly eatsFood: boolean;
  readonly steps: number;
  readonly postReachableCells: number;
  readonly postCanReachTail: boolean;
  readonly isSafe: boolean;
  readonly heuristicScore: number;
  readonly label: string;
  readonly description: string;
  readonly sequenceCompact: string;
}

function simulateRoute(
  frame: SnakeRenderFrame,
  directions: readonly SnakeDirection[],
  strategy: SnakeRouteStrategy,
  baseLabel: string,
): RouteDraft | null {
  if (directions.length === 0) {
    return null;
  }
  let segments: GridPoint[] = frame.segments.map((seg) => ({ x: seg.x, y: seg.y }));
  let currentDir = frame.direction;
  const path: GridPoint[] = [];
  const appliedDirs: SnakeDirection[] = [];
  let eatsFood = false;

  for (const dir of directions) {
    const head = segments[0];
    if (head === undefined) {
      return null;
    }
    if (dir === OPPOSITE_DIRECTION[currentDir]) {
      return null;
    }
    const delta = DIRECTION_DELTAS[dir];
    const nextHead: GridPoint = { x: head.x + delta.x, y: head.y + delta.y };
    if (!isInBounds(nextHead.x, nextHead.y)) {
      return null;
    }
    const stepEats = !eatsFood && nextHead.x === frame.food.x && nextHead.y === frame.food.y;
    const collisionLimit = stepEats ? segments.length : Math.max(0, segments.length - 1);
    for (let i = 0; i < collisionLimit; i += 1) {
      const seg = segments[i];
      if (seg !== undefined && seg.x === nextHead.x && seg.y === nextHead.y) {
        return null;
      }
    }

    segments = stepEats
      ? [nextHead, ...segments]
      : [nextHead, ...segments.slice(0, segments.length - 1)];
    currentDir = dir;
    path.push(nextHead);
    appliedDirs.push(dir);

    if (stepEats) {
      eatsFood = true;
      break;
    }
  }

  const targetCell = path[path.length - 1];
  if (targetCell === undefined) {
    return null;
  }

  const finalLen = segments.length;
  const totalFree = Math.max(0, GRID_SIZE - finalLen);
  const { reachableCells, canReachTail } = measurePostState(segments);
  const steps = appliedDirs.length;
  const sequenceCompact = formatDirectionSequenceCompact(appliedDirs);

  let score = 0;
  if (eatsFood && totalFree === 0) {
    score = 1000;
  } else {
    if (reachableCells === 0 && !canReachTail) {
      score -= 500;
    } else if (reachableCells < finalLen) {
      const deficit = finalLen - reachableCells;
      score -= canReachTail ? 30 + deficit * 1.5 : 220 + deficit * 10;
    }
    if (totalFree > 0) {
      score += (reachableCells / totalFree) * 48;
    }
    score += canReachTail ? 42 : -48;

    if (eatsFood) {
      if (canReachTail || reachableCells >= finalLen) {
        score += 155 - steps * 1.35;
      } else {
        score -= 70;
      }
    } else {
      const distToFood =
        Math.abs(targetCell.x - frame.food.x) + Math.abs(targetCell.y - frame.food.y);
      score += Math.max(0, 22 - distToFood * 0.8);
      if (strategy === 'chase_tail') {
        score += 18;
      }
      if (strategy === 'open_space') {
        score += 10;
      }
    }
  }

  const tailText = canReachTail ? 'sim' : 'não';
  const label = `${baseLabel} (${steps}p)`;
  const eatText = eatsFood ? 'Come maçã! ' : '';
  const description = `${eatText}seq=${sequenceCompact} espaço=${reachableCells} cauda=${tailText}`;

  return {
    strategy,
    directions: appliedDirs,
    path,
    targetCell,
    eatsFood,
    steps,
    postReachableCells: reachableCells,
    postCanReachTail: canReachTail,
    isSafe: true,
    heuristicScore: Math.round(score * 100) / 100,
    label,
    description,
    sequenceCompact,
  };
}

function buildOpenSpaceRoute(frame: SnakeRenderFrame, maxSteps: number): SnakeDirection[] | null {
  let simFrame: SnakeRenderFrame = {
    ...frame,
    segments: frame.segments.map((seg) => ({ x: seg.x, y: seg.y })),
  };
  const dirs: SnakeDirection[] = [];

  for (let step = 0; step < maxSteps; step += 1) {
    const options = evaluateSnakeOptions(simFrame).filter((opt) => opt.isSafe);
    if (options.length === 0) {
      break;
    }
    let best = options[0]!;
    for (const opt of options) {
      const optScore =
        opt.reachableCells + (opt.canReachTail ? 40 : -30) - (opt.eatsFood ? 15 : 0);
      const bestScore =
        best.reachableCells + (best.canReachTail ? 40 : -30) - (best.eatsFood ? 15 : 0);
      if (optScore > bestScore) {
        best = opt;
      }
    }
    dirs.push(best.direction);
    const nextSegments = best.eatsFood
      ? [best.nextHead, ...simFrame.segments]
      : [best.nextHead, ...simFrame.segments.slice(0, simFrame.segments.length - 1)];
    simFrame = {
      ...simFrame,
      segments: nextSegments,
      direction: best.direction,
    };
    if (best.eatsFood) {
      break;
    }
  }

  return dirs.length > 0 ? dirs : null;
}

export interface SnakeRoutePlanOptions {
  readonly mode?: 'heuristic' | 'blind';
  readonly rng?: () => number;
}

export interface ReanchorSnakeRouteOptions {
  readonly allowReplan?: boolean;
}

function shuffleRoutesInPlace<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
    const j = Math.floor(clamped * (i + 1));
    const left = items[i];
    const right = items[j];
    if (left !== undefined && right !== undefined) {
      items[i] = right;
      items[j] = left;
    }
  }
  return items;
}

export function planSnakeRoutes(
  frame: SnakeRenderFrame,
  options: SnakeRoutePlanOptions = {},
): SnakeRoutePlan[] {
  const head = frame.segments[0];
  if (head === undefined) {
    return [];
  }

  const forbiddenFirstDir = OPPOSITE_DIRECTION[frame.direction];
  const blocked = buildBlockedGrid(frame.segments, 1);
  const drafts: RouteDraft[] = [];
  const seenKeys = new Set<string>();

  const tryAdd = (
    directions: readonly SnakeDirection[] | null,
    strategy: SnakeRouteStrategy,
    label: string,
  ): void => {
    if (directions === null || directions.length === 0) {
      return;
    }
    if (seenKeys.has(directions.join(','))) {
      return;
    }
    const simulated = simulateRoute(frame, directions, strategy, label);
    if (simulated === null) {
      return;
    }
    const key = simulated.directions.join(',');
    if (seenKeys.has(key)) {
      return;
    }
    seenKeys.add(key);
    drafts.push(simulated);
  };

  const directDirs = findBfsDirections(head, frame.food, blocked, forbiddenFirstDir);
  tryAdd(directDirs, 'direct_food', 'Rota direta');

  const safeDirs = findSafeWeightedDirections(head, frame.food, blocked, forbiddenFirstDir);
  tryAdd(safeDirs, 'safe_food', 'Rota segura');

  for (const dir of DIRECTIONS) {
    if (dir === forbiddenFirstDir || !isImmediateMoveSafe(frame, dir)) {
      continue;
    }
    const delta = DIRECTION_DELTAS[dir];
    const nextHead: GridPoint = { x: head.x + delta.x, y: head.y + delta.y };
    if (nextHead.x === frame.food.x && nextHead.y === frame.food.y) {
      tryAdd([dir], 'direct_food', `Comer ${DIRECTION_SHORT_NAME[dir]}`);
      continue;
    }
    const nextSegments: GridPoint[] = [
      nextHead,
      ...frame.segments.slice(0, frame.segments.length - 1),
    ];
    const nextBlocked = buildBlockedGrid(nextSegments, 1);
    const tailPath = findBfsDirections(nextHead, frame.food, nextBlocked, OPPOSITE_DIRECTION[dir]);
    if (tailPath !== null) {
      tryAdd([dir, ...tailPath], 'alt_food', `Via ${DIRECTION_SHORT_NAME[dir]}`);
    }
  }

  const tail = frame.segments[frame.segments.length - 1];
  if (tail !== undefined && frame.segments.length >= 3) {
    const tailDirs = findBfsDirections(head, tail, blocked, forbiddenFirstDir);
    if (tailDirs !== null && tailDirs.length > 0) {
      tryAdd(tailDirs.slice(0, 7), 'chase_tail', 'Seguir cauda');
    }
  }

  const openDirs = buildOpenSpaceRoute(frame, 6);
  tryAdd(openDirs, 'open_space', 'Abrir espaço');

  if (drafts.length === 0) {
    const singleOptions = evaluateSnakeOptions(frame);
    for (const opt of singleOptions) {
      if (opt.isSafe) {
        tryAdd([opt.direction], 'fallback', DIRECTION_LABELS[opt.direction]);
      }
    }
  }

  drafts.sort((a, b) => {
    if (b.heuristicScore !== a.heuristicScore) {
      return b.heuristicScore - a.heuristicScore;
    }
    if (a.eatsFood !== b.eatsFood) {
      return a.eatsFood ? -1 : 1;
    }
    return a.steps - b.steps;
  });

  const selected =
    options.mode === 'blind'
      ? shuffleRoutesInPlace([...drafts], options.rng ?? Math.random)
      : drafts.slice(0, 6);
  if (selected.length === 0) {
    const fallbackOpt = evaluateSnakeOptions(frame)[0];
    if (fallbackOpt === undefined) {
      return [];
    }
    return [
      {
        id: 1,
        strategy: 'fallback',
        directions: [fallbackOpt.direction],
        path: [fallbackOpt.nextHead],
        targetCell: fallbackOpt.nextHead,
        eatsFood: false,
        steps: 1,
        postReachableCells: 0,
        postCanReachTail: false,
        isSafe: false,
        heuristicScore: -1000,
        label: `${DIRECTION_LABELS[fallbackOpt.direction]} (1p)`,
        description: 'Sem rota segura disponível',
        sequenceCompact: `1${DIRECTION_ARROWS[fallbackOpt.direction]}`,
      },
    ];
  }

  return selected.map((draft, index) => ({
    id: index + 1,
    strategy: draft.strategy,
    directions: draft.directions,
    path: draft.path,
    targetCell: draft.targetCell,
    eatsFood: draft.eatsFood,
    steps: draft.steps,
    postReachableCells: draft.postReachableCells,
    postCanReachTail: draft.postCanReachTail,
    isSafe: draft.isSafe,
    heuristicScore: draft.heuristicScore,
    label: draft.label,
    description: draft.description,
    sequenceCompact: draft.sequenceCompact,
  }));
}

export function reanchorSnakeRoute(
  liveFrame: SnakeRenderFrame,
  chosen: SnakeRoutePlan,
  options: ReanchorSnakeRouteOptions = {},
): { readonly directions: readonly SnakeDirection[]; readonly path: readonly GridPoint[] } | null {
  const liveHead = liveFrame.segments[0];
  if (liveHead === undefined) {
    return null;
  }

  for (let i = 0; i < chosen.path.length; i += 1) {
    const pt = chosen.path[i];
    if (pt !== undefined && pt.x === liveHead.x && pt.y === liveHead.y) {
      const remainingDirs = chosen.directions.slice(i + 1);
      if (remainingDirs.length === 0) {
        return null;
      }
      const sim = simulateRoute(liveFrame, remainingDirs, chosen.strategy, chosen.label);
      if (sim !== null) {
        return { directions: sim.directions, path: sim.path };
      }
    }
  }

  const fullDirect = simulateRoute(liveFrame, chosen.directions, chosen.strategy, chosen.label);
  if (fullDirect !== null) {
    return { directions: fullDirect.directions, path: fullDirect.path };
  }

  if (options.allowReplan === false) {
    return null;
  }

  const freshRoutes = planSnakeRoutes(liveFrame);
  const sameStrategy = freshRoutes.find(
    (route) => route.strategy === chosen.strategy && route.isSafe,
  );
  if (sameStrategy !== undefined) {
    return { directions: sameStrategy.directions, path: sameStrategy.path };
  }

  const sameGoalType = freshRoutes.find(
    (route) => route.eatsFood === chosen.eatsFood && route.isSafe,
  );
  if (sameGoalType !== undefined) {
    return { directions: sameGoalType.directions, path: sameGoalType.path };
  }

  const bestSafe = freshRoutes.find((route) => route.isSafe);
  if (bestSafe !== undefined) {
    return { directions: bestSafe.directions, path: bestSafe.path };
  }

  return null;
}

export function decideSnakeRouteLocally(routes: readonly SnakeRoutePlan[]): {
  moveId: number;
  goal: AiGoal;
  reason: string;
  metrics: AiDecisionMetrics;
} {
  const first = routes[0];
  if (first === undefined) {
    return {
      moveId: 1,
      goal: 'survive',
      reason: 'Nenhuma rota disponível.',
      metrics: {
        confidence: 0,
        dangerProbability: 1,
        cachedTokens: 0,
        topProbabilities: [],
      },
    };
  }

  let chosen = first;
  for (const route of routes) {
    if (route.heuristicScore > chosen.heuristicScore) {
      chosen = route;
    }
  }

  const maxScore = chosen.heuristicScore;
  const weights = routes.map((route) =>
    Math.exp(Math.max(-30, (route.heuristicScore - maxScore) / SOFTMAX_TEMPERATURE)),
  );
  const weightSum = weights.reduce((acc, weight) => acc + weight, 0) || 1;

  const rankedProbabilities: AiMoveProbability[] = routes
    .map((route, index) => ({
      moveId: route.id,
      label: route.label,
      probability: (weights[index] ?? 0) / weightSum,
    }))
    .sort((a, b) => b.probability - a.probability);

  const chosenProb =
    rankedProbabilities.find((item) => item.moveId === chosen.id)?.probability ?? 1;
  const safeCount = routes.filter((route) => route.isSafe).length;

  let dangerProbability: number;
  if (!chosen.isSafe || safeCount === 0) {
    dangerProbability = 0.98;
  } else {
    const spacePressure = Math.max(
      0,
      Math.min(1, 1 - chosen.postReachableCells / Math.max(1, GRID_SIZE * 0.45)),
    );
    const tailPressure = chosen.postCanReachTail ? 0 : 0.38;
    const exitPressure = safeCount === 1 ? 0.25 : 0;
    dangerProbability = Math.max(
      0.02,
      Math.min(0.98, spacePressure * 0.45 + tailPressure + exitPressure),
    );
  }

  let goal: AiGoal;
  if (!chosen.isSafe || chosen.strategy === 'chase_tail' || dangerProbability >= 0.6) {
    goal = 'survive';
  } else if (chosen.eatsFood && chosen.steps <= 2) {
    goal = 'clear';
  } else if (chosen.eatsFood) {
    goal = 'setup_tetris';
  } else {
    goal = 'stack';
  }

  let reason: string;
  if (!chosen.isSafe) {
    reason = 'Sem rota segura disponível.';
  } else if (chosen.eatsFood) {
    reason = `${chosen.label}: ${chosen.sequenceCompact} até a maçã (espaço ${chosen.postReachableCells}).`;
  } else if (chosen.strategy === 'chase_tail') {
    reason = `Segue a cauda (${chosen.sequenceCompact}) para ganhar espaço seguro.`;
  } else {
    reason = `Abre espaço (${chosen.sequenceCompact}) mantendo ${chosen.postReachableCells} células livres.`;
  }

  return {
    moveId: chosen.id,
    goal,
    reason,
    metrics: {
      confidence: Math.max(0, Math.min(1, chosenProb)),
      dangerProbability,
      cachedTokens: 0,
      topProbabilities: rankedProbabilities.slice(0, 3),
    },
  };
}
