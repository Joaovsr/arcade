import type { IncomingMessage, ServerResponse } from 'node:http';
import OpenAI from 'openai';
import type { DecisionCreateParams } from 'openai/resources/decisions';
import { loadEnv, type Connect, type Plugin } from 'vite';
import {
  DECISIONS_MODEL,
  DEFAULT_LM_STUDIO_MODEL,
  DEFAULT_LM_STUDIO_URL,
  GEMINI_DECISIONS_MODEL,
  type AiDecideRequest,
  type AiDecisionMetrics,
  type AiGoal,
  type AiMoveProbability,
  type AiReasoningEffort,
  type CandidateMove,
  type LmStudioModelInfo,
} from '../src/ai/types';
import {
  GAME_IDS,
  type GameId,
  type GenericAiDecideRequest,
  type GenericAiGoalOption,
  type GenericAiOption,
} from '../src/platform/types';
import { getPieceCells } from '../src/engine/tetrominoes';
import { PIECE_KINDS, type PieceKind, type Rotation } from '../src/engine/types';

const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const MAX_GEMINI_CHOICE_OPTIONS = 255;
const DEFAULT_OPENAI_MODEL = 'gpt-6.1-terra';
const DECISIONS_CACHE_KEY = 'tetris-decisions-v2';
const MAX_BODY_BYTES = 128 * 1024;
const BOARD_ROWS = 20;
const BOARD_COLS = 10;

const TETRIS_SYSTEM_CORE = [
  'Você é um jogador especialista de Tetris em tempo real.',
  'Os candidatos estão em ordem aleatória (sem ranking nem nota) e mostram a prévia geométrica de cada posição legal: peça/Hold, rotação, colunas (cols), linha mais alta ocupada (topo, quanto maior o número mais baixo no tabuleiro), contato inferior (encaixe=rente significa apoio total sem vazios sob a peça; sob_vazio=N(...) lista células vazias presas diretamente sob a peça), linhas completadas (completa=NL(...)) e contorno local resultante após a queda (perfil: vizinho_esq [colunas_tocadas] vizinho_dir).',
  'Antes de escolher moveId, escreva em analysis (1-2 frases curtas, máx. 35 palavras) uma comparação objetiva entre 2-3 candidatos fortes citando encaixe, completa, perfil e topo.',
  'Priorize fortemente encaixe=rente (evite sob_vazio), mantenha o perfil local baixo e plano, preserve um poço lateral (c0 ou c9) quando seguro, limpe linhas (especialmente 2-4L ou quando a pilha subir) e use Hold quando a peça trocada der encaixe visivelmente mais limpo.',
].join(' ');

const DECISIONS_DEVELOPER_GUIDE = [
  'You are an expert real-time Tetris decision engine evaluating shuffled legal placements.',
  'The user message shows the board (rows 00=top..19=bottom, cols 0..9 left-to-right), column heights (Contorno), nearly full rows, and existing covered empty cells.',
  'Each choice gives a neutral geometric placement preview (random order, no pre-ranking): piece/Hold, rotation, column span (cols), highest landed row (topo, higher number means lower on the board), underside contact (encaixe=rente means flush with zero empty cells trapped underneath; sob_vazio=N(...) lists empty cells trapped directly under the piece), completed rows if any (completa=NL(...)), and the resulting local column heights around the placement (perfil: left [touched cols] right).',
  'Strongly prefer encaixe=rente over sob_vazio, prefer placements that keep the local perfil flat and low, clear lines promptly when the stack rises or when 2-4 lines clear cleanly (especially 4L Tetris), keep a clean side well on c0 or c9 when safe, and use Hold when the swapped piece gives a visibly cleaner flush fit or line clear.',
].join(' ');

const SYSTEM_INSTRUCTIONS = `${TETRIS_SYSTEM_CORE} Escreva reason em português conciso com no máximo 14 palavras.`;

const DECISION_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    analysis: { type: 'string' },
    goal: {
      type: 'string',
      enum: ['clear', 'stack', 'setup_tetris', 'survive'],
    },
    moveId: { type: 'integer' },
    reason: { type: 'string' },
  },
  required: ['analysis', 'goal', 'moveId', 'reason'],
  additionalProperties: false,
} as const;

function getResponsesMaxOutputTokens(effort: AiReasoningEffort): number {
  if (effort === 'medium') {
    return 1800;
  }
  if (effort === 'low') {
    return 950;
  }
  return 360;
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload excede o limite de 128 KB');
  }
}

interface EnvConfig {
  readonly apiKey: string;
  readonly defaultModel: string;
  readonly geminiApiKey: string;
  readonly geminiDecisionsModel: string;
  readonly lmStudioUrl: string;
  readonly lmStudioModel: string;
}

interface ParsedUsage {
  readonly input: number;
  readonly output: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPieceKind(value: unknown): value is PieceKind {
  return typeof value === 'string' && PIECE_KINDS.some((kind) => kind === value);
}

function isRotation(value: unknown): value is Rotation {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function isReasoningEffort(value: unknown): value is AiReasoningEffort {
  return value === 'minimal' || value === 'low' || value === 'medium';
}

function parseCandidateMove(value: unknown): CandidateMove | null {
  if (!isRecord(value)) {
    return null;
  }
  const {
    id,
    useHold,
    piece,
    rotation,
    targetX,
    landingY,
    linesCleared,
    holesDelta,
    totalHoles,
    maxHeight,
    aggregateHeight,
    bumpiness,
    heuristicScore,
  } = value;

  if (
    !isFiniteNumber(id) ||
    !Number.isInteger(id) ||
    typeof useHold !== 'boolean' ||
    !isPieceKind(piece) ||
    !isRotation(rotation) ||
    !isFiniteNumber(targetX) ||
    !isFiniteNumber(landingY) ||
    !isFiniteNumber(linesCleared) ||
    !isFiniteNumber(holesDelta) ||
    !isFiniteNumber(totalHoles) ||
    !isFiniteNumber(maxHeight) ||
    !isFiniteNumber(aggregateHeight) ||
    !isFiniteNumber(bumpiness) ||
    !isFiniteNumber(heuristicScore)
  ) {
    return null;
  }

  return {
    id,
    useHold,
    piece,
    rotation,
    targetX,
    landingY,
    linesCleared,
    holesDelta,
    totalHoles,
    maxHeight,
    aggregateHeight,
    bumpiness,
    heuristicScore,
  };
}

function isGameId(value: unknown): value is GameId {
  return typeof value === 'string' && GAME_IDS.some((id) => id === value);
}

function parseGenericDecideRequest(
  raw: unknown,
  defaultModel: string,
): GenericAiDecideRequest | null {
  if (!isRecord(raw) || !Array.isArray(raw.options) || raw.options.length === 0) {
    return null;
  }
  if (
    !isGameId(raw.gameId) ||
    !isFiniteNumber(raw.turn) ||
    typeof raw.systemGuide !== 'string' ||
    raw.systemGuide.trim().length === 0 ||
    typeof raw.stateSummary !== 'string' ||
    typeof raw.dangerInstruction !== 'string' ||
    !Array.isArray(raw.goals) ||
    raw.goals.length < 2
  ) {
    return null;
  }

  const options: GenericAiOption[] = [];
  for (const item of raw.options) {
    if (
      !isRecord(item) ||
      !isFiniteNumber(item.id) ||
      !Number.isInteger(item.id) ||
      typeof item.label !== 'string' ||
      typeof item.description !== 'string'
    ) {
      return null;
    }
    options.push({
      id: item.id,
      label: item.label.trim(),
      description: item.description.trim(),
      dangerHint: isFiniteNumber(item.dangerHint) ? item.dangerHint : undefined,
    });
  }

  const goals: GenericAiGoalOption[] = [];
  for (const item of raw.goals) {
    if (
      !isRecord(item) ||
      (typeof item.value !== 'string' && typeof item.value !== 'boolean') ||
      !isAiGoal(item.value) ||
      typeof item.description !== 'string'
    ) {
      return null;
    }
    goals.push({
      value: item.value,
      description: item.description.trim(),
    });
  }

  const modelValue =
    typeof raw.model === 'string' && raw.model.trim().length > 0
      ? raw.model.trim()
      : defaultModel;
  const reasoningEffort: AiReasoningEffort = isReasoningEffort(raw.reasoningEffort)
    ? raw.reasoningEffort
    : 'minimal';

  return {
    gameId: raw.gameId,
    model: modelValue,
    baseUrl:
      typeof raw.baseUrl === 'string' && raw.baseUrl.trim().length > 0
        ? raw.baseUrl.trim()
        : undefined,
    reasoningEffort,
    turn: raw.turn,
    systemGuide: raw.systemGuide.trim(),
    stateSummary: raw.stateSummary,
    dangerInstruction: raw.dangerInstruction.trim(),
    goals,
    options,
  };
}

function formatGenericPromptInput(request: GenericAiDecideRequest): string {
  const optionLines = request.options.map(
    (option) => `${option.id}: ${option.label} | ${option.description}`,
  );
  return [request.stateSummary, '', 'Opções (escolha o melhor moveId):', ...optionLines].join('\n');
}

function parseDecideRequest(raw: unknown, defaultModel: string): AiDecideRequest | null {
  if (!isRecord(raw)) {
    return null;
  }

  const modelValue =
    typeof raw.model === 'string' && raw.model.trim().length > 0
      ? raw.model.trim()
      : defaultModel;
  const reasoningEffort: AiReasoningEffort = isReasoningEffort(raw.reasoningEffort)
    ? raw.reasoningEffort
    : 'minimal';

  if (
    !isFiniteNumber(raw.turn) ||
    !isPieceKind(raw.piece) ||
    (raw.hold !== null && !isPieceKind(raw.hold)) ||
    typeof raw.holdLocked !== 'boolean' ||
    !Array.isArray(raw.nextQueue) ||
    raw.nextQueue.length !== 3 ||
    !isPieceKind(raw.nextQueue[0]) ||
    !isPieceKind(raw.nextQueue[1]) ||
    !isPieceKind(raw.nextQueue[2]) ||
    !isFiniteNumber(raw.level) ||
    !isFiniteNumber(raw.score) ||
    !isFiniteNumber(raw.lines) ||
    typeof raw.boardAscii !== 'string' ||
    !Array.isArray(raw.candidates) ||
    raw.candidates.length === 0
  ) {
    return null;
  }

  const candidates: CandidateMove[] = [];
  for (const item of raw.candidates) {
    const parsed = parseCandidateMove(item);
    if (parsed === null) {
      return null;
    }
    candidates.push(parsed);
  }

  return {
    model: modelValue,
    baseUrl: typeof raw.baseUrl === 'string' && raw.baseUrl.trim().length > 0 ? raw.baseUrl.trim() : undefined,
    reasoningEffort,
    turn: raw.turn,
    piece: raw.piece,
    hold: raw.hold,
    holdLocked: raw.holdLocked,
    nextQueue: [raw.nextQueue[0], raw.nextQueue[1], raw.nextQueue[2]],
    level: raw.level,
    score: raw.score,
    lines: raw.lines,
    boardAscii: raw.boardAscii,
    candidates,
  };
}

function supportsReasoningEffort(model: string): boolean {
  return /^(?:gpt-[56]|o[134])(?:[-.]|$)/i.test(model.trim());
}

export function sanitizeErrorMessage(message: string): string {
  return message
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\bAIza[A-Za-z0-9_-]{16,}\b/g, '[redacted]');
}

function padRowIndex(row: number): string {
  return row >= 0 ? String(row).padStart(2, '0') : String(row);
}

function parseBoardAsciiGrid(boardAscii: string): boolean[][] {
  const grid: boolean[][] = Array.from({ length: BOARD_ROWS }, () =>
    Array.from<boolean>({ length: BOARD_COLS }).fill(false),
  );
  const lines = boardAscii.split('\n');
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    if (line === undefined) {
      continue;
    }
    const colonIdx = line.indexOf(':');
    let rowIdx = lineIdx;
    let cellsStr = line.trim();
    if (colonIdx !== -1) {
      const parsedRow = Number.parseInt(line.slice(0, colonIdx).trim(), 10);
      if (Number.isInteger(parsedRow)) {
        rowIdx = parsedRow;
      }
      cellsStr = line.slice(colonIdx + 1).replace(/\s+/g, '');
    }
    if (rowIdx < 0 || rowIdx >= BOARD_ROWS) {
      continue;
    }
    const row = grid[rowIdx];
    if (row === undefined) {
      continue;
    }
    for (let col = 0; col < BOARD_COLS && col < cellsStr.length; col += 1) {
      row[col] = cellsStr[col] === '#';
    }
  }
  return grid;
}

function computeBoardColumnHeights(grid: readonly (readonly boolean[])[]): number[] {
  const heights: number[] = Array.from<number>({ length: BOARD_COLS }).fill(0);
  for (let col = 0; col < BOARD_COLS; col += 1) {
    for (let row = 0; row < BOARD_ROWS; row += 1) {
      if (grid[row]?.[col] === true) {
        heights[col] = BOARD_ROWS - row;
        break;
      }
    }
  }
  return heights;
}

function findCoveredEmptyCells(grid: readonly (readonly boolean[])[]): string[] {
  const covered: { readonly row: number; readonly col: number }[] = [];
  for (let col = 0; col < BOARD_COLS; col += 1) {
    let seenBlock = false;
    for (let row = 0; row < BOARD_ROWS; row += 1) {
      if (grid[row]?.[col] === true) {
        seenBlock = true;
      } else if (seenBlock) {
        covered.push({ row, col });
      }
    }
  }
  covered.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col));
  return covered.map((pt) => `r${padRowIndex(pt.row)}c${pt.col}`);
}

export function formatPlacementCells(move: CandidateMove): string {
  return getPieceCells(move.piece, move.rotation)
    .map((cell) => ({
      row: move.landingY + cell.y,
      col: move.targetX + cell.x,
    }))
    .sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col))
    .map((pt) => `r${pt.row}c${pt.col}`)
    .join(' ');
}

function formatTetrisCandidateDetails(
  move: CandidateMove,
  grid: readonly (readonly boolean[])[],
): string {
  const actionLabel = move.useHold ? `HOLD→${move.piece}` : move.piece;
  const placedCells = getPieceCells(move.piece, move.rotation)
    .map((cell) => ({
      row: move.landingY + cell.y,
      col: move.targetX + cell.x,
    }))
    .sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col));

  let minCol = BOARD_COLS - 1;
  let maxCol = 0;
  let topRow = BOARD_ROWS - 1;
  for (const pt of placedCells) {
    if (pt.col < minCol) minCol = pt.col;
    if (pt.col > maxCol) maxCol = pt.col;
    if (pt.row < topRow) topRow = pt.row;
  }

  const overlaid: boolean[][] = grid.map((row) => [...row]);
  for (const pt of placedCells) {
    if (pt.row >= 0 && pt.row < BOARD_ROWS && pt.col >= 0 && pt.col < BOARD_COLS) {
      const targetRow = overlaid[pt.row];
      if (targetRow !== undefined) {
        targetRow[pt.col] = true;
      }
    }
  }

  const completedRows: number[] = [];
  for (let row = 0; row < BOARD_ROWS; row += 1) {
    const currentRow = overlaid[row];
    if (currentRow !== undefined && currentRow.every((cell) => cell)) {
      completedRows.push(row);
    }
  }
  const completedSet = new Set<number>(completedRows);

  const lowestSurvivingRowByCol = new Map<number, number>();
  for (const pt of placedCells) {
    if (completedSet.has(pt.row)) {
      continue;
    }
    const existing = lowestSurvivingRowByCol.get(pt.col);
    if (existing === undefined || pt.row > existing) {
      lowestSurvivingRowByCol.set(pt.col, pt.row);
    }
  }

  const emptyBelow: string[] = [];
  for (let col = minCol; col <= maxCol; col += 1) {
    const bottomRow = lowestSurvivingRowByCol.get(col);
    if (bottomRow === undefined) {
      continue;
    }
    for (let row = Math.max(0, bottomRow + 1); row < BOARD_ROWS; row += 1) {
      if (completedSet.has(row)) {
        continue;
      }
      if (grid[row]?.[col] === true) {
        break;
      }
      emptyBelow.push(`r${padRowIndex(row)}c${col}`);
    }
  }

  const remainingRows = overlaid.filter((_, rowIdx) => !completedSet.has(rowIdx));
  const emptyPrefix: boolean[][] = Array.from({ length: completedRows.length }, () =>
    Array.from<boolean>({ length: BOARD_COLS }).fill(false),
  );
  const postGrid = [...emptyPrefix, ...remainingRows];
  const postHeights = computeBoardColumnHeights(postGrid);

  const profileParts: string[] = [];
  if (minCol > 0) {
    profileParts.push(`c${minCol - 1}=${postHeights[minCol - 1] ?? 0}`);
  }
  const touchedParts: string[] = [];
  for (let col = minCol; col <= maxCol; col += 1) {
    touchedParts.push(`c${col}=${postHeights[col] ?? 0}`);
  }
  profileParts.push(`[${touchedParts.join(' ')}]`);
  if (maxCol < BOARD_COLS - 1) {
    profileParts.push(`c${maxCol + 1}=${postHeights[maxCol + 1] ?? 0}`);
  }

  const spanText = minCol === maxCol ? `c${minCol}` : `c${minCol}-c${maxCol}`;
  const contactText =
    emptyBelow.length === 0
      ? 'encaixe=rente'
      : `sob_vazio=${emptyBelow.length}(${emptyBelow.slice(0, 3).join(',')}${emptyBelow.length > 3 ? ',…' : ''})`;
  const clearText =
    completedRows.length > 0
      ? ` | completa=${completedRows.length}L(${completedRows.map((r) => `r${padRowIndex(r)}`).join(',')})`
      : '';
  const cellsText = placedCells.map((pt) => `r${pt.row}c${pt.col}`).join(' ');

  return `${actionLabel} rot=${move.rotation} cols=${spanText} topo=r${padRowIndex(topRow)} | ${contactText}${clearText} | perfil=${profileParts.join(' ')} | cells=${cellsText}`;
}

export function formatTetrisCandidateLine(
  move: CandidateMove,
  grid?: readonly (readonly boolean[])[],
): string {
  if (grid !== undefined) {
    return `${move.id}: ${formatTetrisCandidateDetails(move, grid)}`;
  }
  const actionLabel = move.useHold ? `HOLD→${move.piece}` : move.piece;
  return `${move.id}: ${actionLabel} rot=${move.rotation} cells=${formatPlacementCells(move)}`;
}

export function formatTetrisBoardOverview(
  body: AiDecideRequest,
  grid?: readonly (readonly boolean[])[],
): string {
  const parsedGrid = grid ?? parseBoardAsciiGrid(body.boardAscii);
  const holdText =
    body.hold === null
      ? body.holdLocked
        ? 'none (locked)'
        : 'none (free)'
      : `${body.hold} (${body.holdLocked ? 'locked' : 'free'})`;
  const nextText = body.nextQueue.join(', ');

  const heights = computeBoardColumnHeights(parsedGrid);
  const contourText = heights.map((h, col) => `c${col}=${h}`).join(' ');

  let topOccupiedRow = -1;
  const nearFullRows: string[] = [];
  for (let row = 0; row < BOARD_ROWS; row += 1) {
    const currentRow = parsedGrid[row];
    if (currentRow === undefined) {
      continue;
    }
    let filled = 0;
    const missingCols: string[] = [];
    for (let col = 0; col < BOARD_COLS; col += 1) {
      if (currentRow[col] === true) {
        filled += 1;
      } else {
        missingCols.push(`c${col}`);
      }
    }
    if (filled > 0 && topOccupiedRow === -1) {
      topOccupiedRow = row;
    }
    if (filled >= 7 && filled < BOARD_COLS) {
      nearFullRows.push(`r${padRowIndex(row)}(${filled}/10 falta ${missingCols.join(',')})`);
    }
  }

  const coveredEmpty = findCoveredEmptyCells(parsedGrid);
  const coveredText =
    coveredEmpty.length === 0
      ? 'nenhum'
      : `${coveredEmpty.slice(0, 8).join(', ')}${coveredEmpty.length > 8 ? ` (+${coveredEmpty.length - 8})` : ''}`;

  const startRow = topOccupiedRow === -1 ? 16 : Math.max(0, topOccupiedRow - 3);
  const ruler = '    0 1 2 3 4 5 6 7 8 9';
  const boardLines: string[] = [ruler];
  for (let row = startRow; row < BOARD_ROWS; row += 1) {
    const currentRow = parsedGrid[row];
    const rowCells =
      currentRow !== undefined
        ? currentRow.map((occupied) => (occupied ? '#' : '.')).join(' ')
        : '. . . . . . . . . .';
    boardLines.push(`${padRowIndex(row)}: ${rowCells}`);
  }
  boardLines.push(ruler);

  const boardHeader =
    startRow > 0
      ? `Board (linhas 00..${padRowIndex(startRow - 1)} vazias; 00=topo..19=fundo, colunas 0-9, #=ocupado):`
      : 'Board (linhas 00=topo..19=fundo, colunas 0-9, #=ocupado):';

  const summaryLines = [
    `Turn: ${body.turn} | Piece: ${body.piece} | Hold: ${holdText} | Next: ${nextText}`,
    `Level: ${body.level} | Score: ${body.score} | Lines: ${body.lines}`,
    `Contorno (alturas c0..c9): ${contourText}`,
    `Vazios sob blocos atuais: ${coveredText}`,
  ];
  if (nearFullRows.length > 0) {
    summaryLines.push(`Linhas quase cheias: ${nearFullRows.join(' | ')}`);
  }

  return [...summaryLines, '', boardHeader, ...boardLines].join('\n');
}

export function formatCompactInput(body: AiDecideRequest): string {
  const grid = parseBoardAsciiGrid(body.boardAscii);
  const candidateRows = body.candidates.map((move) => formatTetrisCandidateLine(move, grid));

  return [
    formatTetrisBoardOverview(body, grid),
    '',
    'Candidatos (posições finais legais, ordem aleatória):',
    ...candidateRows,
  ].join('\n');
}

export function buildLmStudioTetrisPrompt(body: AiDecideRequest): string {
  const grid = parseBoardAsciiGrid(body.boardAscii);
  return [
    formatTetrisBoardOverview(body, grid),
    '',
    'Candidatos (posições finais legais, ordem aleatória):',
    ...body.candidates.map((move) => formatTetrisCandidateLine(move, grid)),
  ].join('\n');
}

function loadServerEnv(mode: string): EnvConfig {
  const env = loadEnv(mode, process.cwd(), '');
  const apiKey = (env.OPENAI_API_KEY ?? process.env.OPENAI_API_KEY ?? '').trim();
  const rawModel = (env.OPENAI_MODEL ?? process.env.OPENAI_MODEL ?? '').trim();
  const geminiApiKey = (
    env.GEMINI_API_KEY ??
    process.env.GEMINI_API_KEY ??
    env.GOOGLE_API_KEY ??
    process.env.GOOGLE_API_KEY ??
    ''
  ).trim();
  const rawGeminiModel = (
    env.GEMINI_DECISIONS_MODEL ??
    process.env.GEMINI_DECISIONS_MODEL ??
    ''
  ).trim();
  const rawLmUrl = (env.LM_STUDIO_URL ?? process.env.LM_STUDIO_URL ?? '').trim();
  const rawLmModel = (env.LM_STUDIO_MODEL ?? process.env.LM_STUDIO_MODEL ?? '').trim();
  return {
    apiKey,
    defaultModel: rawModel.length > 0 ? rawModel : DEFAULT_OPENAI_MODEL,
    geminiApiKey,
    geminiDecisionsModel: rawGeminiModel.length > 0 ? rawGeminiModel : GEMINI_DECISIONS_MODEL,
    lmStudioUrl: rawLmUrl.length > 0 ? rawLmUrl : DEFAULT_LM_STUDIO_URL,
    lmStudioModel: rawLmModel.length > 0 ? rawLmModel : DEFAULT_LM_STUDIO_MODEL,
  };
}

function isAllowedLocalHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '[::1]'
  ) {
    return true;
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized)) {
    return true;
  }
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(normalized)) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(normalized)) {
    return true;
  }
  return false;
}

function normalizeLmStudioBaseUrl(rawUrl: string | undefined, fallback: string): string | null {
  const candidate = (rawUrl ?? fallback).trim();
  if (candidate.length === 0) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (!isAllowedLocalHost(parsed.hostname)) {
    return null;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/v1$/i, '');
  return `${parsed.origin}${cleanPath}`;
}

export function pickPreferredLmStudioModel(
  models: readonly LmStudioModelInfo[],
  fallback: string,
): string {
  const loadedPlayable = models.find(
    (item) => item.state === 'loaded' && item.type !== 'embeddings',
  );
  if (loadedPlayable !== undefined) {
    return loadedPlayable.id;
  }
  const firstPlayable = models.find((item) => item.type !== 'embeddings');
  if (firstPlayable !== undefined) {
    return firstPlayable.id;
  }
  return fallback;
}

export function normalizeLmStudioCatalog(raw: unknown): LmStudioModelInfo[] {
  if (!isRecord(raw) || !Array.isArray(raw.data)) {
    return [];
  }
  const seen = new Set<string>();
  const items: LmStudioModelInfo[] = [];
  for (const item of raw.data) {
    if (!isRecord(item) || typeof item.id !== 'string') {
      continue;
    }
    const id = item.id.trim();
    if (id.length === 0 || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const type =
      typeof item.type === 'string' && item.type.trim().length > 0
        ? item.type.trim().toLowerCase()
        : 'unknown';
    const state =
      typeof item.state === 'string' && item.state.trim().length > 0
        ? item.state.trim().toLowerCase()
        : 'unknown';
    items.push({ id, type, state });
  }
  items.sort((a, b) => {
    const aLoaded = a.state === 'loaded' ? 0 : 1;
    const bLoaded = b.state === 'loaded' ? 0 : 1;
    return aLoaded - bLoaded;
  });
  return items;
}

async function fetchLmStudioModelCatalog(
  baseUrl: string,
  signal: AbortSignal,
): Promise<{ readonly online: boolean; readonly models: readonly LmStudioModelInfo[] }> {
  try {
    const v0Res = await fetch(`${baseUrl}/api/v0/models`, {
      method: 'GET',
      signal,
    });
    if (v0Res.ok) {
      const raw: unknown = await v0Res.json();
      return { online: true, models: normalizeLmStudioCatalog(raw) };
    }
  } catch {
    if (signal.aborted) {
      return { online: false, models: [] };
    }
  }

  try {
    const v1Res = await fetch(`${baseUrl}/v1/models`, {
      method: 'GET',
      signal,
    });
    if (!v1Res.ok) {
      return { online: false, models: [] };
    }
    const raw: unknown = await v1Res.json();
    return { online: true, models: normalizeLmStudioCatalog(raw) };
  } catch {
    return { online: false, models: [] };
  }
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  if (res.writableEnded) {
    return;
  }
  const serialized = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(serialized);
}

function writeSseEvent(res: ServerResponse, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (error: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
    };

    req.on('data', (chunk: unknown) => {
      if (settled) {
        return;
      }
      const bytes =
        chunk instanceof Uint8Array
          ? chunk
          : typeof chunk === 'string'
            ? new TextEncoder().encode(chunk)
            : null;
      if (bytes === null) {
        fail(new Error('Chunk de requisição inválido'));
        return;
      }
      totalBytes += bytes.byteLength;
      if (totalBytes > maxBytes) {
        fail(new PayloadTooLargeError());
        req.resume();
        return;
      }
      chunks.push(bytes);
    });

    req.on('end', () => {
      if (settled) {
        return;
      }
      settled = true;
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      resolve(new TextDecoder('utf-8').decode(merged));
    });

    req.on('error', (error: Error) => {
      fail(error);
    });

    req.on('aborted', () => {
      fail(new Error('Requisição cancelada pelo cliente'));
    });
  });
}

function extractUsage(responseObj: Record<string, unknown>): ParsedUsage | null {
  const usage = responseObj.usage;
  if (!isRecord(usage)) {
    return null;
  }
  const input = usage.input_tokens;
  const output = usage.output_tokens;
  if (!isFiniteNumber(input) || !isFiniteNumber(output)) {
    return null;
  }
  return {
    input: Math.max(0, Math.round(input)),
    output: Math.max(0, Math.round(output)),
  };
}

function extractCompletedText(responseObj: Record<string, unknown>, fallback: string): string {
  if (typeof responseObj.output_text === 'string' && responseObj.output_text.length > 0) {
    return responseObj.output_text;
  }
  const output = responseObj.output;
  if (Array.isArray(output)) {
    const parts: string[] = [];
    for (const item of output) {
      if (!isRecord(item) || !Array.isArray(item.content)) {
        continue;
      }
      for (const contentItem of item.content) {
        if (isRecord(contentItem) && typeof contentItem.text === 'string') {
          parts.push(contentItem.text);
        }
      }
    }
    if (parts.length > 0) {
      return parts.join('');
    }
  }
  return fallback;
}

function extractUpstreamErrorMessage(
  payload: unknown,
  fallbackStatus: number,
  providerLabel = 'OpenAI',
): string {
  if (isRecord(payload)) {
    if (isRecord(payload.error) && typeof payload.error.message === 'string') {
      return sanitizeErrorMessage(payload.error.message);
    }
    if (isRecord(payload.response) && isRecord(payload.response.error) && typeof payload.response.error.message === 'string') {
      return sanitizeErrorMessage(payload.response.error.message);
    }
    if (typeof payload.message === 'string') {
      return sanitizeErrorMessage(payload.message);
    }
  }
  return `Erro da API ${providerLabel} (HTTP ${fallbackStatus})`;
}

async function handleDecideRequest(
  req: IncomingMessage,
  res: ServerResponse,
  mode: string,
): Promise<void> {
  const envConfig = loadServerEnv(mode);

  let rawText: string;
  try {
    rawText = await readRequestBody(req, MAX_BODY_BYTES);
  } catch (error: unknown) {
    if (error instanceof PayloadTooLargeError) {
      sendJson(res, 413, { error: error.message });
      return;
    }
    sendJson(res, 400, { error: 'Falha ao ler corpo da requisição' });
    return;
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    sendJson(res, 400, { error: 'JSON inválido na requisição' });
    return;
  }

  const genericRequest = parseGenericDecideRequest(parsedBody, envConfig.defaultModel);
  const decideRequest =
    genericRequest === null ? parseDecideRequest(parsedBody, envConfig.defaultModel) : null;
  if (genericRequest === null && decideRequest === null) {
    sendJson(res, 400, { error: 'Campos obrigatórios inválidos em /api/ai/decide' });
    return;
  }
  const activeModel = genericRequest !== null ? genericRequest.model : decideRequest!.model;
  const activeEffort =
    genericRequest !== null ? genericRequest.reasoningEffort : decideRequest!.reasoningEffort;
  const activeInstructions =
    genericRequest !== null
      ? `${genericRequest.systemGuide} Antes de escolher moveId, escreva em analysis (1-2 frases curtas, máx. 35 palavras) uma comparação objetiva entre as melhores opções. Escreva reason em português conciso com no máximo 14 palavras.`
      : SYSTEM_INSTRUCTIONS;
  const activeInput =
    genericRequest !== null
      ? formatGenericPromptInput(genericRequest)
      : formatCompactInput(decideRequest!);

  if (envConfig.apiKey.length === 0) {
    sendJson(res, 503, { error: 'OPENAI_API_KEY não configurada em .env.local' });
    return;
  }

  const upstreamController = new AbortController();
  const abortUpstream = (): void => {
    if (!upstreamController.signal.aborted) {
      upstreamController.abort();
    }
  };

  req.on('close', () => {
    if (!req.complete || req.aborted) {
      abortUpstream();
    }
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      abortUpstream();
    }
  });

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const payload: Record<string, unknown> = {
    model: activeModel,
    instructions: activeInstructions,
    input: activeInput,
    text: {
      format: {
        type: 'json_schema',
        name: 'arcade_decision',
        strict: true,
        schema: DECISION_RESPONSE_SCHEMA,
      },
    },
    max_output_tokens: getResponsesMaxOutputTokens(activeEffort),
    stream: true,
  };

  if (supportsReasoningEffort(activeModel)) {
    payload.reasoning = { effort: activeEffort };
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(OPENAI_RESPONSES_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${envConfig.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal: upstreamController.signal,
    });
  } catch (error: unknown) {
    if (upstreamController.signal.aborted) {
      res.end();
      return;
    }
    const message =
      error instanceof Error
        ? sanitizeErrorMessage(error.message)
        : 'Falha de rede ao conectar à OpenAI';
    writeSseEvent(res, 'error', { message });
    res.end();
    return;
  }

  if (!upstreamRes.ok) {
    let errorMessage = `Erro da API OpenAI (HTTP ${upstreamRes.status})`;
    try {
      const errorText = await upstreamRes.text();
      if (errorText.trim().length > 0) {
        try {
          const parsedError: unknown = JSON.parse(errorText);
          errorMessage = extractUpstreamErrorMessage(parsedError, upstreamRes.status);
        } catch {
          errorMessage = sanitizeErrorMessage(errorText.slice(0, 300));
        }
      }
    } catch {
      errorMessage = `Erro da API OpenAI (HTTP ${upstreamRes.status})`;
    }
    writeSseEvent(res, 'error', { message: errorMessage, status: upstreamRes.status });
    res.end();
    return;
  }

  if (upstreamRes.body === null) {
    writeSseEvent(res, 'error', { message: 'Stream da OpenAI indisponível' });
    res.end();
    return;
  }

  const reader = upstreamRes.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let accumulatedText = '';
  let emittedTerminal = false;

  const processSseFrame = (rawFrame: string): void => {
    const lines = rawFrame.split('\n');
    let eventName = '';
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

    const dataStr = dataLines.join('\n').trim();
    if (dataStr === '[DONE]') {
      if (!emittedTerminal) {
        emittedTerminal = true;
        writeSseEvent(res, 'done', { text: accumulatedText });
      }
      return;
    }

    let parsedEvent: unknown;
    try {
      parsedEvent = JSON.parse(dataStr);
    } catch {
      return;
    }

    if (!isRecord(parsedEvent)) {
      return;
    }

    const type =
      typeof parsedEvent.type === 'string' && parsedEvent.type.length > 0
        ? parsedEvent.type
        : eventName;

    if (type === 'response.output_text.delta') {
      if (typeof parsedEvent.delta === 'string' && parsedEvent.delta.length > 0) {
        accumulatedText += parsedEvent.delta;
        writeSseEvent(res, 'delta', { delta: parsedEvent.delta });
      }
      return;
    }

    if (type === 'response.reasoning_summary_text.delta') {
      if (typeof parsedEvent.delta === 'string' && parsedEvent.delta.length > 0) {
        writeSseEvent(res, 'reasoning', { delta: parsedEvent.delta });
      }
      return;
    }

    if (type === 'response.completed') {
      const responseObj = isRecord(parsedEvent.response) ? parsedEvent.response : {};
      const finalText = extractCompletedText(responseObj, accumulatedText);
      const usage = extractUsage(responseObj);
      if (usage !== null) {
        writeSseEvent(res, 'usage', usage);
      }
      emittedTerminal = true;
      writeSseEvent(res, 'done', { text: finalText, usage });
      return;
    }

    if (type === 'response.failed' || type === 'error') {
      emittedTerminal = true;
      const message = extractUpstreamErrorMessage(parsedEvent, 502);
      writeSseEvent(res, 'error', { message });
      return;
    }

    if (type === 'response.incomplete') {
      const responseObj = isRecord(parsedEvent.response) ? parsedEvent.response : {};
      const finalText = extractCompletedText(responseObj, accumulatedText);
      const usage = extractUsage(responseObj);
      if (usage !== null) {
        writeSseEvent(res, 'usage', usage);
      }
      emittedTerminal = true;
      if (finalText.length > 0) {
        writeSseEvent(res, 'done', { text: finalText, usage });
      } else {
        writeSseEvent(res, 'error', { message: 'Resposta incompleta da OpenAI' });
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let separatorIndex = buffer.indexOf('\n\n');
      while (separatorIndex !== -1) {
        const frame = buffer.slice(0, separatorIndex);
        buffer = buffer.slice(separatorIndex + 2);
        if (frame.trim().length > 0) {
          processSseFrame(frame);
        }
        separatorIndex = buffer.indexOf('\n\n');
      }
    }

    buffer += decoder.decode().replace(/\r\n/g, '\n');
    if (buffer.trim().length > 0) {
      processSseFrame(buffer);
    }

    if (!emittedTerminal && !upstreamController.signal.aborted) {
      if (accumulatedText.length > 0) {
        writeSseEvent(res, 'done', { text: accumulatedText });
      } else {
        writeSseEvent(res, 'error', { message: 'Stream encerrado sem resposta da OpenAI' });
      }
    }
  } catch (error: unknown) {
    if (!upstreamController.signal.aborted && !emittedTerminal) {
      const message =
        error instanceof Error
          ? sanitizeErrorMessage(error.message)
          : 'Erro durante leitura do stream da OpenAI';
      writeSseEvent(res, 'error', { message });
    }
  } finally {
    reader.releaseLock();
    if (!res.writableEnded) {
      res.end();
    }
  }
}

function getDisplayCol(move: CandidateMove): number {
  const cells = getPieceCells(move.piece, move.rotation);
  let minX = cells[0]?.x ?? 0;
  for (const cell of cells) {
    if (cell.x < minX) {
      minX = cell.x;
    }
  }
  return move.targetX + minX + 1;
}

function formatMoveShortLabel(move: CandidateMove): string {
  const holdPrefix = move.useHold ? 'Hold ' : '';
  const clearSuffix = move.linesCleared > 0 ? ` +${move.linesCleared}L` : '';
  return `${holdPrefix}${move.piece} C${getDisplayCol(move)} R${move.rotation}${clearSuffix}`;
}

function parseMoveChoiceValue(value: string | boolean): number | null {
  if (typeof value !== 'string' || !value.startsWith('move_')) {
    return null;
  }
  const parsed = Number.parseInt(value.slice(5), 10);
  return Number.isInteger(parsed) ? parsed : null;
}

function isAiGoal(value: string | boolean): value is AiGoal {
  return value === 'clear' || value === 'stack' || value === 'setup_tetris' || value === 'survive';
}

function buildDecisionsSummaryReason(
  move: CandidateMove,
  confidence: number,
  dangerProbability: number | null,
): string {
  const col = getDisplayCol(move);
  const confPct = Math.round(confidence * 100);
  const holdText = move.useHold ? `Usa Hold para ${move.piece}` : `Posiciona ${move.piece}`;
  const clearText =
    move.linesCleared > 0
      ? `limpando ${move.linesCleared} ${move.linesCleared === 1 ? 'linha' : 'linhas'}`
      : move.holesDelta <= 0
        ? 'sem novos buracos'
        : `com ${move.holesDelta > 0 ? '+' : ''}${move.holesDelta} buraco`;
  const dangerText =
    dangerProbability !== null ? ` · risco ${Math.round(dangerProbability * 100)}%` : '';
  return `${holdText} na col ${col} (${clearText}) · confiança ${confPct}%${dangerText}.`;
}

async function handleGenericDecisionsApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  apiKey: string,
  generic: GenericAiDecideRequest,
): Promise<void> {
  const firstOption = generic.options[0];
  if (firstOption === undefined) {
    sendJson(res, 400, { error: 'Nenhuma opção informada' });
    return;
  }

  if (generic.options.length === 1) {
    const dangerProbability =
      firstOption.dangerHint !== undefined
        ? Math.max(0, Math.min(1, firstOption.dangerHint))
        : 0.1;
    const metrics: AiDecisionMetrics = {
      confidence: 1,
      dangerProbability,
      cachedTokens: 0,
      topProbabilities: [
        {
          moveId: firstOption.id,
          label: firstOption.label,
          probability: 1,
        },
      ],
    };
    sendJson(res, 200, {
      model: DECISIONS_MODEL,
      decision: {
        moveId: firstOption.id,
        goal: generic.goals[0]?.value ?? 'stack',
        reason: `${firstOption.label} (única jogada segura) · confiança 100%.`,
      },
      metrics,
      usage: { input: 0, output: 0 },
    });
    return;
  }

  const upstreamController = new AbortController();
  const abortUpstream = (): void => {
    if (!upstreamController.signal.aborted) {
      upstreamController.abort();
    }
  };
  req.on('close', () => {
    if (!req.complete) {
      abortUpstream();
    }
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      abortUpstream();
    }
  });

  const questions: DecisionCreateParams['questions'] = [
    {
      type: 'choice',
      name: 'best_move',
      instructions: `Select the strongest legal move for ${generic.gameId} from the candidate options.`,
      choices: generic.options.map((option) => ({
        value: `move_${option.id}`,
        description: `${option.label}: ${option.description}`,
      })),
    },
    {
      type: 'choice',
      name: 'strategy_goal',
      instructions: 'Select the primary tactical goal for this turn.',
      choices: generic.goals.map((g) => ({
        value: g.value,
        description: g.description,
      })),
    },
    {
      type: 'predicate',
      name: 'board_danger',
      instructions: generic.dangerInstruction,
    },
  ];

  const client = new OpenAI({ apiKey });

  try {
    const response = await client.decisions.create(
      {
        model: DECISIONS_MODEL,
        prompt_cache_key: `arcade-decisions-${generic.gameId}-v1`,
        input: [
          {
            role: 'developer',
            content: [
              {
                type: 'input_text',
                text: generic.systemGuide,
                prompt_cache_breakpoint: { mode: 'explicit' },
              },
            ],
          },
          {
            role: 'user',
            content: generic.stateSummary,
          },
        ],
        questions,
      },
      { signal: upstreamController.signal },
    );

    if (upstreamController.signal.aborted || res.writableEnded) {
      return;
    }

    const optionById = new Map<number, GenericAiOption>();
    for (const opt of generic.options) {
      optionById.set(opt.id, opt);
    }

    let chosenOption: GenericAiOption | null = null;
    let confidence = 0;
    let topProbabilities: AiMoveProbability[] = [];
    let goal: AiGoal = generic.goals[0]?.value ?? 'stack';
    let dangerProbability: number | null = null;

    for (const answer of response.answers) {
      if (answer.type === 'choice' && answer.name === 'best_move') {
        const parsedId = parseMoveChoiceValue(answer.choice);
        if (parsedId !== null) {
          const matched = optionById.get(parsedId);
          if (matched !== undefined) {
            chosenOption = matched;
          }
        }
        confidence = Math.max(0, Math.min(1, answer.confidence));
        const ranked: AiMoveProbability[] = [];
        for (const item of answer.probabilities) {
          const id = parseMoveChoiceValue(item.value);
          if (id === null) {
            continue;
          }
          const matched = optionById.get(id);
          if (matched === undefined) {
            continue;
          }
          ranked.push({
            moveId: id,
            label: matched.label,
            probability: Math.max(0, Math.min(1, item.probability)),
          });
        }
        ranked.sort((a, b) => b.probability - a.probability);
        topProbabilities = ranked.slice(0, 3);
      } else if (answer.type === 'choice' && answer.name === 'strategy_goal') {
        if (isAiGoal(answer.choice)) {
          goal = answer.choice;
        }
      } else if (answer.type === 'predicate' && answer.name === 'board_danger') {
        dangerProbability = Math.max(0, Math.min(1, answer.probability));
      }
    }

    if (chosenOption === null) {
      sendJson(res, 502, {
        error: 'OpenAI Decisions não retornou uma jogada válida da lista de candidatos',
      });
      return;
    }

    const metrics: AiDecisionMetrics = {
      confidence,
      dangerProbability,
      cachedTokens: response.usage.input_tokens_details.cached_tokens,
      topProbabilities,
    };

    const dangerText =
      dangerProbability !== null ? ` · risco ${Math.round(dangerProbability * 100)}%` : '';
    const reason = `${chosenOption.label} (${chosenOption.description}) · confiança ${Math.round(confidence * 100)}%${dangerText}.`;

    sendJson(res, 200, {
      model: response.model,
      decision: {
        moveId: chosenOption.id,
        goal,
        reason,
      },
      metrics,
      usage: {
        input: response.usage.input_tokens,
        output: response.usage.output_tokens,
      },
    });
  } catch (error: unknown) {
    if (upstreamController.signal.aborted || res.writableEnded) {
      return;
    }
    const status =
      isRecord(error) && isFiniteNumber(error.status) && error.status >= 400 && error.status < 600
        ? Math.round(error.status)
        : 502;
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? sanitizeErrorMessage(error.message.trim())
        : 'Falha ao consultar OpenAI Decisions API';
    sendJson(res, status, { error: message });
  }
}

async function handleDecisionsApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  mode: string,
): Promise<void> {
  const envConfig = loadServerEnv(mode);
  if (envConfig.apiKey.length === 0) {
    sendJson(res, 503, { error: 'OPENAI_API_KEY não configurada em .env.local' });
    return;
  }

  let rawBody: string;
  try {
    rawBody = await readRequestBody(req, MAX_BODY_BYTES);
  } catch (error: unknown) {
    if (error instanceof PayloadTooLargeError) {
      sendJson(res, 413, { error: error.message });
      return;
    }
    sendJson(res, 400, { error: 'Falha ao ler corpo da requisição' });
    return;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    sendJson(res, 400, { error: 'JSON inválido na requisição' });
    return;
  }

  const generic = parseGenericDecideRequest(parsedJson, DECISIONS_MODEL);
  if (generic !== null) {
    await handleGenericDecisionsApiRequest(req, res, envConfig.apiKey, generic);
    return;
  }

  const body = parseDecideRequest(parsedJson, DECISIONS_MODEL);
  if (body === null) {
    sendJson(res, 400, { error: 'Parâmetros inválidos para /api/ai/decisions' });
    return;
  }

  const firstCandidate = body.candidates[0];
  if (firstCandidate === undefined) {
    sendJson(res, 400, { error: 'Nenhuma jogada candidata informada' });
    return;
  }

  if (body.candidates.length === 1) {
    const metrics: AiDecisionMetrics = {
      confidence: 1,
      dangerProbability: firstCandidate.maxHeight >= 15 ? 0.9 : 0.1,
      cachedTokens: 0,
      topProbabilities: [
        {
          moveId: firstCandidate.id,
          label: formatMoveShortLabel(firstCandidate),
          probability: 1,
        },
      ],
    };
    sendJson(res, 200, {
      model: DECISIONS_MODEL,
      decision: {
        moveId: firstCandidate.id,
        goal: firstCandidate.linesCleared > 0 ? 'clear' : 'survive',
        reason: buildDecisionsSummaryReason(firstCandidate, 1, metrics.dangerProbability),
      },
      metrics,
      usage: { input: 0, output: 0 },
    });
    return;
  }

  const upstreamController = new AbortController();
  const abortUpstream = (): void => {
    if (!upstreamController.signal.aborted) {
      upstreamController.abort();
    }
  };
  req.on('close', () => {
    if (!req.complete) {
      abortUpstream();
    }
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      abortUpstream();
    }
  });

  const parsedGrid = parseBoardAsciiGrid(body.boardAscii);
  const questions: DecisionCreateParams['questions'] = [
    {
      type: 'choice',
      name: 'best_move',
      instructions:
        'Pick the strongest legal Tetris placement from the shuffled choices using the board overview and each geometric placement preview (prefer encaixe=rente, flat/low perfil, clean line clears, and safe side wells).',
      choices: body.candidates.map((move) => ({
        value: `move_${move.id}`,
        description: formatTetrisCandidateDetails(move, parsedGrid),
      })),
    },
    {
      type: 'choice',
      name: 'strategy_goal',
      instructions: 'Select the primary tactical goal for this Tetris turn.',
      choices: [
        { value: 'clear', description: 'Clear lines immediately to reduce height or score.' },
        { value: 'setup_tetris', description: 'Keep the board clean and preserve a Tetris well.' },
        { value: 'stack', description: 'Stack pieces flat without creating holes.' },
        { value: 'survive', description: 'Defend against a high stack or emergency danger.' },
      ],
    },
    {
      type: 'predicate',
      name: 'board_danger',
      instructions:
        'Is the Tetris stack dangerously high or severely fragmented with holes requiring defensive play?',
    },
  ];

  const client = new OpenAI({ apiKey: envConfig.apiKey });

  try {
    const response = await client.decisions.create(
      {
        model: DECISIONS_MODEL,
        prompt_cache_key: DECISIONS_CACHE_KEY,
        input: [
          {
            role: 'developer',
            content: [
              {
                type: 'input_text',
                text: DECISIONS_DEVELOPER_GUIDE,
                prompt_cache_breakpoint: { mode: 'explicit' },
              },
            ],
          },
          {
            role: 'user',
            content: formatTetrisBoardOverview(body, parsedGrid),
          },
        ],
        questions,
      },
      { signal: upstreamController.signal },
    );

    if (upstreamController.signal.aborted || res.writableEnded) {
      return;
    }

    const candidateById = new Map<number, CandidateMove>();
    for (const candidate of body.candidates) {
      candidateById.set(candidate.id, candidate);
    }

    let chosenMove: CandidateMove | null = null;
    let confidence = 0;
    let topProbabilities: AiMoveProbability[] = [];
    let goal: AiGoal | null = null;
    let dangerProbability: number | null = null;

    for (const answer of response.answers) {
      if (answer.type === 'choice' && answer.name === 'best_move') {
        const parsedId = parseMoveChoiceValue(answer.choice);
        if (parsedId !== null) {
          const matched = candidateById.get(parsedId);
          if (matched !== undefined) {
            chosenMove = matched;
          }
        }
        confidence = Math.max(0, Math.min(1, answer.confidence));
        const ranked: AiMoveProbability[] = [];
        for (const item of answer.probabilities) {
          const id = parseMoveChoiceValue(item.value);
          if (id === null) {
            continue;
          }
          const candidate = candidateById.get(id);
          if (candidate === undefined) {
            continue;
          }
          ranked.push({
            moveId: id,
            label: formatMoveShortLabel(candidate),
            probability: Math.max(0, Math.min(1, item.probability)),
          });
        }
        ranked.sort((a, b) => b.probability - a.probability);
        topProbabilities = ranked.slice(0, 3);
      } else if (answer.type === 'choice' && answer.name === 'strategy_goal') {
        if (isAiGoal(answer.choice)) {
          goal = answer.choice;
        }
      } else if (answer.type === 'predicate' && answer.name === 'board_danger') {
        dangerProbability = Math.max(0, Math.min(1, answer.probability));
      }
    }

    if (chosenMove === null) {
      sendJson(res, 502, {
        error: 'OpenAI Decisions não retornou uma jogada válida da lista de candidatos',
      });
      return;
    }

    const finalGoal: AiGoal = goal ?? (chosenMove.linesCleared > 0 ? 'clear' : 'stack');

    const metrics: AiDecisionMetrics = {
      confidence,
      dangerProbability,
      cachedTokens: response.usage.input_tokens_details.cached_tokens,
      topProbabilities,
    };

    sendJson(res, 200, {
      model: response.model,
      decision: {
        moveId: chosenMove.id,
        goal: finalGoal,
        reason: buildDecisionsSummaryReason(chosenMove, confidence, dangerProbability),
      },
      metrics,
      usage: {
        input: response.usage.input_tokens,
        output: response.usage.output_tokens,
      },
    });
  } catch (error: unknown) {
    if (upstreamController.signal.aborted || res.writableEnded) {
      return;
    }
    const status =
      isRecord(error) && isFiniteNumber(error.status) && error.status >= 400 && error.status < 600
        ? Math.round(error.status)
        : 502;
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? sanitizeErrorMessage(error.message.trim())
        : 'Falha ao consultar OpenAI Decisions API';
    sendJson(res, status, { error: message });
  }
}

export interface GeminiDecisionsPayload {
  readonly model: string;
  readonly input: string;
  readonly questions: {
    readonly best_move: {
      readonly type: 'choice';
      readonly instructions: string;
      readonly criteria: Readonly<Record<string, string>>;
    };
    readonly strategy_goal: {
      readonly type: 'choice';
      readonly instructions: string;
      readonly criteria: Readonly<Record<string, string>>;
    };
    readonly board_danger: {
      readonly type: 'noul';
      readonly instructions: string;
    };
  };
}

export interface ParsedGeminiDecisionsResult {
  readonly ok: true;
  readonly model: string;
  readonly chosenId: number;
  readonly confidence: number;
  readonly topProbabilities: readonly AiMoveProbability[];
  readonly goal: AiGoal | null;
  readonly dangerProbability: number | null;
  readonly usage: ParsedUsage;
  readonly cachedTokens: number;
}

export type GeminiDecisionsParseOutcome =
  | ParsedGeminiDecisionsResult
  | { readonly ok: false; readonly error: string };

export function buildGeminiTetrisDecisionsPayload(
  body: AiDecideRequest,
  model = GEMINI_DECISIONS_MODEL,
): GeminiDecisionsPayload {
  const parsedGrid = parseBoardAsciiGrid(body.boardAscii);
  const moveCriteria: Record<string, string> = {};
  for (const move of body.candidates.slice(0, MAX_GEMINI_CHOICE_OPTIONS)) {
    moveCriteria[`move_${move.id}`] = formatTetrisCandidateDetails(move, parsedGrid);
  }

  return {
    model,
    input: `${DECISIONS_DEVELOPER_GUIDE}\n\n${formatTetrisBoardOverview(body, parsedGrid)}`,
    questions: {
      best_move: {
        type: 'choice',
        instructions:
          'Pick the strongest legal Tetris placement from the shuffled choices using the board overview and each geometric placement preview (prefer encaixe=rente, flat/low perfil, clean line clears, and safe side wells).',
        criteria: moveCriteria,
      },
      strategy_goal: {
        type: 'choice',
        instructions: 'Select the primary tactical goal for this Tetris turn.',
        criteria: {
          clear: 'Clear lines immediately to reduce height or score.',
          setup_tetris: 'Keep the board clean and preserve a Tetris well.',
          stack: 'Stack pieces flat without creating holes.',
          survive: 'Defend against a high stack or emergency danger.',
        },
      },
      board_danger: {
        type: 'noul',
        instructions:
          'Is the Tetris stack dangerously high or severely fragmented with holes requiring defensive play?',
      },
    },
  };
}

export function buildGeminiGenericDecisionsPayload(
  generic: GenericAiDecideRequest,
  model = GEMINI_DECISIONS_MODEL,
): GeminiDecisionsPayload {
  const moveCriteria: Record<string, string> = {};
  for (const option of generic.options.slice(0, MAX_GEMINI_CHOICE_OPTIONS)) {
    moveCriteria[`move_${option.id}`] = `${option.label}: ${option.description}`;
  }

  const goalCriteria: Record<string, string> = {};
  for (const goalOption of generic.goals) {
    goalCriteria[goalOption.value] = goalOption.description;
  }

  return {
    model,
    input: `${generic.systemGuide}\n\n${formatGenericPromptInput(generic)}`,
    questions: {
      best_move: {
        type: 'choice',
        instructions: `Select the strongest legal move for ${generic.gameId} from the candidate options.`,
        criteria: moveCriteria,
      },
      strategy_goal: {
        type: 'choice',
        instructions: 'Select the primary tactical goal for this turn.',
        criteria: goalCriteria,
      },
      board_danger: {
        type: 'noul',
        instructions: generic.dangerInstruction,
      },
    },
  };
}

function extractGeminiChoiceKey(answer: Record<string, unknown>): string | null {
  if (typeof answer.choice === 'string' && answer.choice.trim().length > 0) {
    return answer.choice.trim();
  }
  if (typeof answer.selected_option === 'string' && answer.selected_option.trim().length > 0) {
    return answer.selected_option.trim();
  }
  return null;
}

function extractGeminiUsage(raw: Record<string, unknown>): {
  readonly usage: ParsedUsage;
  readonly cachedTokens: number;
} {
  const usageObj = isRecord(raw.usage)
    ? raw.usage
    : isRecord(raw.usageMetadata)
      ? raw.usageMetadata
      : null;

  if (usageObj === null) {
    return { usage: { input: 0, output: 0 }, cachedTokens: 0 };
  }

  const rawInput = isFiniteNumber(usageObj.total_input_tokens)
    ? usageObj.total_input_tokens
    : isFiniteNumber(usageObj.input_tokens)
      ? usageObj.input_tokens
      : isFiniteNumber(usageObj.inputTokenCount)
        ? usageObj.inputTokenCount
        : isFiniteNumber(usageObj.promptTokenCount)
          ? usageObj.promptTokenCount
          : 0;

  const rawOutput = isFiniteNumber(usageObj.total_output_tokens)
    ? usageObj.total_output_tokens
    : isFiniteNumber(usageObj.output_tokens)
      ? usageObj.output_tokens
      : isFiniteNumber(usageObj.outputTokenCount)
        ? usageObj.outputTokenCount
        : 0;

  const rawCached = isFiniteNumber(usageObj.total_cached_tokens)
    ? usageObj.total_cached_tokens
    : isFiniteNumber(usageObj.cached_tokens)
      ? usageObj.cached_tokens
      : isFiniteNumber(usageObj.cachedContentTokenCount)
        ? usageObj.cachedContentTokenCount
        : isRecord(usageObj.input_tokens_details) &&
            isFiniteNumber(usageObj.input_tokens_details.cached_tokens)
          ? usageObj.input_tokens_details.cached_tokens
          : 0;

  return {
    usage: {
      input: Math.max(0, Math.round(rawInput)),
      output: Math.max(0, Math.round(rawOutput)),
    },
    cachedTokens: Math.max(0, Math.round(rawCached)),
  };
}

export function parseGeminiDecisionsResponse(
  raw: unknown,
  labelById: ReadonlyMap<number, string>,
  defaultModel = GEMINI_DECISIONS_MODEL,
): GeminiDecisionsParseOutcome {
  if (!isRecord(raw) || !isRecord(raw.answers)) {
    return {
      ok: false,
      error: 'Formato inesperado retornado pela Gemini Decisions API',
    };
  }

  const answers = raw.answers;
  const bestMoveAnswer = isRecord(answers.best_move) ? answers.best_move : null;
  if (bestMoveAnswer === null) {
    return {
      ok: false,
      error: 'Gemini Decisions não retornou resposta para best_move',
    };
  }

  let chosenId: number | null = null;
  const choiceKey = extractGeminiChoiceKey(bestMoveAnswer);
  if (choiceKey !== null) {
    const parsedId = parseMoveChoiceValue(choiceKey);
    if (parsedId !== null && labelById.has(parsedId)) {
      chosenId = parsedId;
    }
  }

  const ranked: AiMoveProbability[] = [];
  if (isRecord(bestMoveAnswer.probabilities)) {
    for (const [key, probValue] of Object.entries(bestMoveAnswer.probabilities)) {
      if (!isFiniteNumber(probValue)) {
        continue;
      }
      const id = parseMoveChoiceValue(key);
      if (id === null) {
        continue;
      }
      const label = labelById.get(id);
      if (label === undefined) {
        continue;
      }
      ranked.push({
        moveId: id,
        label,
        probability: Math.max(0, Math.min(1, probValue)),
      });
    }
  } else if (Array.isArray(bestMoveAnswer.probabilities)) {
    for (const item of bestMoveAnswer.probabilities) {
      if (!isRecord(item) || !isFiniteNumber(item.probability)) {
        continue;
      }
      const val = item.value;
      if (typeof val !== 'string' && typeof val !== 'boolean') {
        continue;
      }
      const id = parseMoveChoiceValue(val);
      if (id === null) {
        continue;
      }
      const label = labelById.get(id);
      if (label === undefined) {
        continue;
      }
      ranked.push({
        moveId: id,
        label,
        probability: Math.max(0, Math.min(1, item.probability)),
      });
    }
  }

  ranked.sort((a, b) => b.probability - a.probability);
  const topProbabilities = ranked.slice(0, 3);

  if (chosenId === null) {
    return {
      ok: false,
      error: 'Gemini Decisions não retornou uma jogada válida da lista de candidatos',
    };
  }

  const chosenProb = ranked.find((item) => item.moveId === chosenId)?.probability ?? 0;
  const confidence = isFiniteNumber(bestMoveAnswer.confidence)
    ? Math.max(0, Math.min(1, bestMoveAnswer.confidence))
    : chosenProb;

  let goal: AiGoal | null = null;
  const goalAnswer = isRecord(answers.strategy_goal) ? answers.strategy_goal : null;
  if (goalAnswer !== null) {
    const goalKey = extractGeminiChoiceKey(goalAnswer);
    if (goalKey !== null && isAiGoal(goalKey)) {
      goal = goalKey;
    }
  }

  let dangerProbability: number | null = null;
  const dangerAnswer = isRecord(answers.board_danger) ? answers.board_danger : null;
  if (dangerAnswer !== null) {
    if (isFiniteNumber(dangerAnswer.noul)) {
      dangerProbability = Math.max(0, Math.min(1, dangerAnswer.noul));
    } else if (isFiniteNumber(dangerAnswer.probability)) {
      dangerProbability = Math.max(0, Math.min(1, dangerAnswer.probability));
    }
  }

  const { usage, cachedTokens } = extractGeminiUsage(raw);
  const model =
    typeof raw.model === 'string' && raw.model.trim().length > 0
      ? raw.model.trim()
      : defaultModel;

  return {
    ok: true,
    model,
    chosenId,
    confidence,
    topProbabilities,
    goal,
    dangerProbability,
    usage,
    cachedTokens,
  };
}

async function handleGeminiDecisionsApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  mode: string,
): Promise<void> {
  const envConfig = loadServerEnv(mode);
  if (envConfig.geminiApiKey.length === 0) {
    sendJson(res, 503, { error: 'GEMINI_API_KEY não configurada em .env.local' });
    return;
  }

  let rawBody: string;
  try {
    rawBody = await readRequestBody(req, MAX_BODY_BYTES);
  } catch (error: unknown) {
    if (error instanceof PayloadTooLargeError) {
      sendJson(res, 413, { error: error.message });
      return;
    }
    sendJson(res, 400, { error: 'Falha ao ler corpo da requisição' });
    return;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    sendJson(res, 400, { error: 'JSON inválido na requisição' });
    return;
  }

  const targetModel = envConfig.geminiDecisionsModel;
  const generic = parseGenericDecideRequest(parsedJson, targetModel);
  const tetris = generic === null ? parseDecideRequest(parsedJson, targetModel) : null;
  if (generic === null && tetris === null) {
    sendJson(res, 400, { error: 'Parâmetros inválidos para /api/ai/gemini/decisions' });
    return;
  }

  if (generic !== null) {
    const firstOption = generic.options[0];
    if (firstOption === undefined) {
      sendJson(res, 400, { error: 'Nenhuma opção informada' });
      return;
    }
    if (generic.options.length === 1) {
      const dangerProbability =
        firstOption.dangerHint !== undefined
          ? Math.max(0, Math.min(1, firstOption.dangerHint))
          : 0.1;
      const metrics: AiDecisionMetrics = {
        confidence: 1,
        dangerProbability,
        cachedTokens: 0,
        topProbabilities: [
          {
            moveId: firstOption.id,
            label: firstOption.label,
            probability: 1,
          },
        ],
      };
      sendJson(res, 200, {
        model: targetModel,
        decision: {
          moveId: firstOption.id,
          goal: generic.goals[0]?.value ?? 'stack',
          reason: `${firstOption.label} (única jogada segura) · confiança 100%.`,
        },
        metrics,
        usage: { input: 0, output: 0 },
      });
      return;
    }
  } else {
    const firstCandidate = tetris!.candidates[0];
    if (firstCandidate === undefined) {
      sendJson(res, 400, { error: 'Nenhuma jogada candidata informada' });
      return;
    }
    if (tetris!.candidates.length === 1) {
      const metrics: AiDecisionMetrics = {
        confidence: 1,
        dangerProbability: firstCandidate.maxHeight >= 15 ? 0.9 : 0.1,
        cachedTokens: 0,
        topProbabilities: [
          {
            moveId: firstCandidate.id,
            label: formatMoveShortLabel(firstCandidate),
            probability: 1,
          },
        ],
      };
      sendJson(res, 200, {
        model: targetModel,
        decision: {
          moveId: firstCandidate.id,
          goal: firstCandidate.linesCleared > 0 ? 'clear' : 'survive',
          reason: buildDecisionsSummaryReason(firstCandidate, 1, metrics.dangerProbability),
        },
        metrics,
        usage: { input: 0, output: 0 },
      });
      return;
    }
  }

  const upstreamController = new AbortController();
  const abortUpstream = (): void => {
    if (!upstreamController.signal.aborted) {
      upstreamController.abort();
    }
  };
  req.on('close', () => {
    if (!req.complete) {
      abortUpstream();
    }
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      abortUpstream();
    }
  });

  const payload =
    generic !== null
      ? buildGeminiGenericDecisionsPayload(generic, targetModel)
      : buildGeminiTetrisDecisionsPayload(tetris!, targetModel);

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(GEMINI_DECISIONS_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': envConfig.geminiApiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: upstreamController.signal,
    });
  } catch (error: unknown) {
    if (upstreamController.signal.aborted || res.writableEnded) {
      return;
    }
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? sanitizeErrorMessage(error.message.trim())
        : 'Falha de rede ao consultar Gemini Decisions API';
    sendJson(res, 502, { error: message });
    return;
  }

  if (upstreamController.signal.aborted || res.writableEnded) {
    return;
  }

  if (!upstreamRes.ok) {
    let errorMessage = `Erro da API Gemini Decisions (HTTP ${upstreamRes.status})`;
    try {
      const errorText = await upstreamRes.text();
      if (errorText.trim().length > 0) {
        try {
          const parsedError: unknown = JSON.parse(errorText);
          errorMessage = extractUpstreamErrorMessage(
            parsedError,
            upstreamRes.status,
            'Gemini Decisions',
          );
        } catch {
          errorMessage = sanitizeErrorMessage(errorText.trim().slice(0, 300));
        }
      }
    } catch {
      errorMessage = `Erro da API Gemini Decisions (HTTP ${upstreamRes.status})`;
    }
    sendJson(res, upstreamRes.status, { error: errorMessage });
    return;
  }

  let rawResponse: unknown;
  try {
    rawResponse = await upstreamRes.json();
  } catch {
    sendJson(res, 502, { error: 'Resposta JSON inválida da Gemini Decisions API' });
    return;
  }

  if (upstreamController.signal.aborted || res.writableEnded) {
    return;
  }

  const labelById = new Map<number, string>();
  if (generic !== null) {
    for (const opt of generic.options) {
      labelById.set(opt.id, opt.label);
    }
  } else {
    for (const cand of tetris!.candidates) {
      labelById.set(cand.id, formatMoveShortLabel(cand));
    }
  }

  const parsed = parseGeminiDecisionsResponse(rawResponse, labelById, targetModel);
  if (!parsed.ok) {
    sendJson(res, 502, { error: parsed.error });
    return;
  }

  const metrics: AiDecisionMetrics = {
    confidence: parsed.confidence,
    dangerProbability: parsed.dangerProbability,
    cachedTokens: parsed.cachedTokens,
    topProbabilities: parsed.topProbabilities,
  };

  if (generic !== null) {
    const chosenOption = generic.options.find((opt) => opt.id === parsed.chosenId);
    if (chosenOption === undefined) {
      sendJson(res, 502, {
        error: 'Gemini Decisions não retornou uma jogada válida da lista de candidatos',
      });
      return;
    }
    const finalGoal: AiGoal = parsed.goal ?? generic.goals[0]?.value ?? 'stack';
    const dangerText =
      parsed.dangerProbability !== null
        ? ` · risco ${Math.round(parsed.dangerProbability * 100)}%`
        : '';
    const reason = `${chosenOption.label} (${chosenOption.description}) · confiança ${Math.round(parsed.confidence * 100)}%${dangerText}.`;

    sendJson(res, 200, {
      model: parsed.model,
      decision: {
        moveId: chosenOption.id,
        goal: finalGoal,
        reason,
      },
      metrics,
      usage: parsed.usage,
    });
    return;
  }

  const chosenMove = tetris!.candidates.find((cand) => cand.id === parsed.chosenId);
  if (chosenMove === undefined) {
    sendJson(res, 502, {
      error: 'Gemini Decisions não retornou uma jogada válida da lista de candidatos',
    });
    return;
  }

  const finalGoal: AiGoal = parsed.goal ?? (chosenMove.linesCleared > 0 ? 'clear' : 'stack');
  sendJson(res, 200, {
    model: parsed.model,
    decision: {
      moveId: chosenMove.id,
      goal: finalGoal,
      reason: buildDecisionsSummaryReason(
        chosenMove,
        parsed.confidence,
        parsed.dangerProbability,
      ),
    },
    metrics,
    usage: parsed.usage,
  });
}

async function handleLmStudioModelsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  mode: string,
): Promise<void> {
  const envConfig = loadServerEnv(mode);
  const urlObj = new URL(req.url ?? '', 'http://localhost');
  const queryBaseUrl = urlObj.searchParams.get('baseUrl') ?? undefined;
  const baseUrl = normalizeLmStudioBaseUrl(queryBaseUrl, envConfig.lmStudioUrl);
  if (baseUrl === null) {
    sendJson(res, 400, {
      error: 'URL do LM Studio inválida. Use um endereço local (ex.: http://127.0.0.1:1234).',
    });
    return;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);
  try {
    const catalog = await fetchLmStudioModelCatalog(baseUrl, controller.signal);
    if (!catalog.online) {
      sendJson(res, 200, {
        online: false,
        baseUrl,
        models: [],
        modelDetails: [],
        preferredModel: envConfig.lmStudioModel,
      });
      return;
    }
    const playable = catalog.models.filter((item) => item.type !== 'embeddings');
    sendJson(res, 200, {
      online: true,
      baseUrl,
      models: playable.map((item) => item.id),
      modelDetails: playable,
      preferredModel: pickPreferredLmStudioModel(playable, envConfig.lmStudioModel),
    });
  } catch {
    sendJson(res, 200, {
      online: false,
      baseUrl,
      models: [],
      modelDetails: [],
      preferredModel: envConfig.lmStudioModel,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function handleLmStudioDecisionModelRequest(
  res: ServerResponse,
  baseUrl: string,
  requestedModel: string,
  genericBody: GenericAiDecideRequest | null,
  tetrisBody: AiDecideRequest | null,
  upstreamController: AbortController,
): Promise<void> {
  let inputText: string;
  let questions: DecisionCreateParams['questions'];

  if (genericBody !== null) {
    const firstOption = genericBody.options[0];
    if (firstOption === undefined) {
      sendJson(res, 400, { error: 'Nenhuma opção informada' });
      return;
    }
    if (genericBody.options.length === 1) {
      const dangerProbability =
        firstOption.dangerHint !== undefined
          ? Math.max(0, Math.min(1, firstOption.dangerHint))
          : 0.1;
      const metrics: AiDecisionMetrics = {
        confidence: 1,
        dangerProbability,
        cachedTokens: 0,
        topProbabilities: [{ moveId: firstOption.id, label: firstOption.label, probability: 1 }],
      };
      const decision = {
        moveId: firstOption.id,
        goal: genericBody.goals[0]?.value ?? 'stack',
        reason: `${firstOption.label} (única jogada segura) · confiança 100%.`,
      };
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      writeSseEvent(res, 'done', {
        text: JSON.stringify(decision),
        usage: { input: 0, output: 0 },
        model: requestedModel,
        metrics,
      });
      res.end();
      return;
    }

    inputText = `${genericBody.systemGuide}\n\n${genericBody.stateSummary}`;
    questions = [
      {
        type: 'choice',
        name: 'best_move',
        instructions: `Select the strongest legal move for ${genericBody.gameId} from the candidate options.`,
        choices: genericBody.options.map((option) => ({
          value: `move_${option.id}`,
          description: `${option.label}: ${option.description}`,
        })),
      },
      {
        type: 'choice',
        name: 'strategy_goal',
        instructions: 'Select the primary tactical goal for this turn.',
        choices: genericBody.goals.map((g) => ({
          value: g.value,
          description: g.description,
        })),
      },
      {
        type: 'predicate',
        name: 'board_danger',
        instructions: genericBody.dangerInstruction,
      },
    ];
  } else {
    const body = tetrisBody!;
    const firstCandidate = body.candidates[0];
    if (firstCandidate === undefined) {
      sendJson(res, 400, { error: 'Nenhuma jogada candidata informada' });
      return;
    }
    if (body.candidates.length === 1) {
      const dangerProbability = firstCandidate.maxHeight >= 15 ? 0.9 : 0.1;
      const metrics: AiDecisionMetrics = {
        confidence: 1,
        dangerProbability,
        cachedTokens: 0,
        topProbabilities: [
          {
            moveId: firstCandidate.id,
            label: formatMoveShortLabel(firstCandidate),
            probability: 1,
          },
        ],
      };
      const decision = {
        moveId: firstCandidate.id,
        goal: firstCandidate.linesCleared > 0 ? 'clear' : 'survive',
        reason: buildDecisionsSummaryReason(firstCandidate, 1, dangerProbability),
      };
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      writeSseEvent(res, 'done', {
        text: JSON.stringify(decision),
        usage: { input: 0, output: 0 },
        model: requestedModel,
        metrics,
      });
      res.end();
      return;
    }

    const parsedGrid = parseBoardAsciiGrid(body.boardAscii);
    inputText = `${DECISIONS_DEVELOPER_GUIDE}\n\n${formatTetrisBoardOverview(body, parsedGrid)}`;
    questions = [
      {
        type: 'choice',
        name: 'best_move',
        instructions:
          'Pick the strongest legal Tetris placement from the shuffled choices using the board overview and each geometric placement preview (prefer encaixe=rente, flat/low perfil, clean line clears, and safe side wells).',
        choices: body.candidates.map((move) => ({
          value: `move_${move.id}`,
          description: formatTetrisCandidateDetails(move, parsedGrid),
        })),
      },
      {
        type: 'choice',
        name: 'strategy_goal',
        instructions: 'Select the primary tactical goal for this Tetris turn.',
        choices: [
          { value: 'clear', description: 'Clear lines immediately to reduce height or score.' },
          { value: 'setup_tetris', description: 'Keep the board clean and preserve a Tetris well.' },
          { value: 'stack', description: 'Stack pieces flat without creating holes.' },
          { value: 'survive', description: 'Defend against a high stack or emergency danger.' },
        ],
      },
      {
        type: 'predicate',
        name: 'board_danger',
        instructions:
          'Is the Tetris stack dangerously high or severely fragmented with holes requiring defensive play?',
      },
    ];
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${baseUrl}/v1/decisions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: requestedModel,
        input: inputText,
        questions,
      }),
      signal: upstreamController.signal,
    });
  } catch (error: unknown) {
    if (upstreamController.signal.aborted) {
      return;
    }
    const detail = error instanceof Error ? sanitizeErrorMessage(error.message) : '';
    sendJson(res, 503, {
      error: `LM Studio indisponível em ${baseUrl} (/v1/decisions).${detail.length > 0 ? ` (${detail})` : ''}`,
    });
    return;
  }

  if (!upstream.ok) {
    let errorMessage = `Erro HTTP ${upstream.status} no LM Studio (/v1/decisions)`;
    try {
      const errText = await upstream.text();
      const parsedErr: unknown = JSON.parse(errText);
      if (isRecord(parsedErr) && isRecord(parsedErr.error) && typeof parsedErr.error.message === 'string') {
        errorMessage = sanitizeErrorMessage(parsedErr.error.message);
      } else if (errText.trim().length > 0) {
        errorMessage = sanitizeErrorMessage(errText.trim().slice(0, 240));
      }
    } catch {
      errorMessage = `Erro HTTP ${upstream.status} no LM Studio (/v1/decisions)`;
    }
    sendJson(res, upstream.status, { error: errorMessage });
    return;
  }

  let rawResponse: unknown;
  try {
    rawResponse = await upstream.json();
  } catch {
    sendJson(res, 502, { error: 'Resposta JSON inválida do LM Studio (/v1/decisions)' });
    return;
  }

  if (!isRecord(rawResponse) || !Array.isArray(rawResponse.answers)) {
    sendJson(res, 502, { error: 'Formato inesperado retornado pelo LM Studio (/v1/decisions)' });
    return;
  }

  const actualModel =
    typeof rawResponse.model === 'string' && rawResponse.model.trim().length > 0
      ? rawResponse.model.trim()
      : requestedModel;
  if (actualModel.toLowerCase() !== requestedModel.toLowerCase()) {
    sendJson(res, 409, {
      error: `LM Studio executou "${actualModel}" em vez de "${requestedModel}". Verifique se "${requestedModel}" está carregado no LM Studio.`,
    });
    return;
  }

  let chosenId: number | null = null;
  let confidence = 0;
  let topProbabilities: AiMoveProbability[] = [];
  let goal: AiGoal | null = null;
  let dangerProbability: number | null = null;

  const labelById = new Map<number, string>();
  if (genericBody !== null) {
    for (const opt of genericBody.options) {
      labelById.set(opt.id, opt.label);
    }
  } else {
    for (const cand of tetrisBody!.candidates) {
      labelById.set(cand.id, formatMoveShortLabel(cand));
    }
  }

  for (const answer of rawResponse.answers) {
    if (!isRecord(answer)) {
      continue;
    }
    if (answer.type === 'choice' && answer.name === 'best_move') {
      const choiceVal = answer.choice;
      if (typeof choiceVal === 'string' || typeof choiceVal === 'boolean') {
        const parsedId = parseMoveChoiceValue(choiceVal);
        if (parsedId !== null && labelById.has(parsedId)) {
          chosenId = parsedId;
        }
      }
      if (isFiniteNumber(answer.confidence)) {
        confidence = Math.max(0, Math.min(1, answer.confidence));
      }
      if (Array.isArray(answer.probabilities)) {
        const ranked: AiMoveProbability[] = [];
        for (const item of answer.probabilities) {
          if (!isRecord(item) || !isFiniteNumber(item.probability)) {
            continue;
          }
          const val = item.value;
          if (typeof val !== 'string' && typeof val !== 'boolean') {
            continue;
          }
          const id = parseMoveChoiceValue(val);
          if (id === null) {
            continue;
          }
          const label = labelById.get(id);
          if (label === undefined) {
            continue;
          }
          ranked.push({
            moveId: id,
            label,
            probability: Math.max(0, Math.min(1, item.probability)),
          });
        }
        ranked.sort((a, b) => b.probability - a.probability);
        topProbabilities = ranked.slice(0, 3);
      }
    } else if (answer.type === 'choice' && answer.name === 'strategy_goal') {
      const choiceVal = answer.choice;
      if ((typeof choiceVal === 'string' || typeof choiceVal === 'boolean') && isAiGoal(choiceVal)) {
        goal = choiceVal;
      }
    } else if (answer.type === 'predicate' && answer.name === 'board_danger') {
      if (isFiniteNumber(answer.probability)) {
        dangerProbability = Math.max(0, Math.min(1, answer.probability));
      }
    }
  }

  if (chosenId === null) {
    sendJson(res, 502, {
      error: `O modelo "${actualModel}" no LM Studio não retornou uma jogada válida da lista.`,
    });
    return;
  }

  const rawUsage = isRecord(rawResponse.usage) ? rawResponse.usage : null;
  const usage: ParsedUsage | null =
    rawUsage !== null && isFiniteNumber(rawUsage.input_tokens) && isFiniteNumber(rawUsage.output_tokens)
      ? {
          input: Math.max(0, Math.round(rawUsage.input_tokens)),
          output: Math.max(0, Math.round(rawUsage.output_tokens)),
        }
      : null;
  const cachedTokens =
    rawUsage !== null &&
    isRecord(rawUsage.input_tokens_details) &&
    isFiniteNumber(rawUsage.input_tokens_details.cached_tokens)
      ? Math.max(0, Math.round(rawUsage.input_tokens_details.cached_tokens))
      : 0;

  const metrics: AiDecisionMetrics = {
    confidence,
    dangerProbability,
    cachedTokens,
    topProbabilities,
  };

  let finalGoal: AiGoal;
  let reason: string;
  if (genericBody !== null) {
    const matchedOpt = genericBody.options.find((opt) => opt.id === chosenId)!;
    finalGoal = goal ?? genericBody.goals[0]?.value ?? 'stack';
    const dangerText =
      dangerProbability !== null ? ` · risco ${Math.round(dangerProbability * 100)}%` : '';
    reason = `${matchedOpt.label} (${matchedOpt.description}) · confiança ${Math.round(confidence * 100)}%${dangerText}.`;
  } else {
    const matchedMove = tetrisBody!.candidates.find((cand) => cand.id === chosenId)!;
    finalGoal = goal ?? (matchedMove.linesCleared > 0 ? 'clear' : 'stack');
    reason = buildDecisionsSummaryReason(matchedMove, confidence, dangerProbability);
  }

  const decision = {
    moveId: chosenId,
    goal: finalGoal,
    reason,
  };

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  if (usage !== null) {
    writeSseEvent(res, 'usage', usage);
  }
  writeSseEvent(res, 'done', {
    text: JSON.stringify(decision),
    usage,
    model: actualModel,
    metrics,
  });
  res.end();
}

async function handleLmStudioDecideRequest(
  req: IncomingMessage,
  res: ServerResponse,
  mode: string,
): Promise<void> {
  const envConfig = loadServerEnv(mode);

  let rawBody: string;
  try {
    rawBody = await readRequestBody(req, MAX_BODY_BYTES);
  } catch (error: unknown) {
    if (error instanceof PayloadTooLargeError) {
      sendJson(res, 413, { error: error.message });
      return;
    }
    sendJson(res, 400, { error: 'Falha ao ler corpo da requisição' });
    return;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    sendJson(res, 400, { error: 'JSON inválido na requisição' });
    return;
  }

  const genericBody = parseGenericDecideRequest(parsedJson, envConfig.lmStudioModel);
  const body = genericBody === null ? parseDecideRequest(parsedJson, envConfig.lmStudioModel) : null;
  if (genericBody === null && body === null) {
    sendJson(res, 400, { error: 'Parâmetros inválidos para /api/ai/lmstudio/decide' });
    return;
  }

  const requestedBaseUrl = genericBody !== null ? genericBody.baseUrl : body!.baseUrl;
  const requestedModel = genericBody !== null ? genericBody.model : body!.model;
  const requestedEffort =
    genericBody !== null ? genericBody.reasoningEffort : body!.reasoningEffort;

  const baseUrl = normalizeLmStudioBaseUrl(requestedBaseUrl, envConfig.lmStudioUrl);
  if (baseUrl === null) {
    sendJson(res, 400, {
      error: 'URL do LM Studio inválida. Use um endereço local (ex.: http://127.0.0.1:1234).',
    });
    return;
  }

  const upstreamController = new AbortController();
  const abortUpstream = (): void => {
    if (!upstreamController.signal.aborted) {
      upstreamController.abort();
    }
  };
  req.on('close', () => {
    if (!req.complete) {
      abortUpstream();
    }
  });
  res.on('close', () => {
    if (!res.writableEnded) {
      abortUpstream();
    }
  });

  const catalogController = new AbortController();
  const catalogTimer = setTimeout(() => catalogController.abort(), 1500);
  let matchedCatalogModel: LmStudioModelInfo | undefined;
  try {
    const catalog = await fetchLmStudioModelCatalog(baseUrl, catalogController.signal);
    if (catalog.online) {
      matchedCatalogModel = catalog.models.find(
        (item) => item.id.toLowerCase() === requestedModel.toLowerCase(),
      );
    }
  } finally {
    clearTimeout(catalogTimer);
  }

  if (matchedCatalogModel?.type === 'embeddings') {
    sendJson(res, 400, {
      error: `O modelo "${requestedModel}" é de embeddings e não pode jogar. Selecione um modelo LLM ou Decision.`,
    });
    return;
  }

  if (matchedCatalogModel?.type === 'decision') {
    await handleLmStudioDecisionModelRequest(
      res,
      baseUrl,
      matchedCatalogModel.id,
      genericBody,
      body,
      upstreamController,
    );
    return;
  }

  const lmInstructions =
    genericBody !== null
      ? `${genericBody.systemGuide} Responda APENAS JSON válido: {"analysis": "<comparação curta em 1-2 frases>", "goal": "clear"|"stack"|"setup_tetris"|"survive", "moveId": <int>, "reason": "<até 10 palavras em português>"}.`
      : `${TETRIS_SYSTEM_CORE} Responda APENAS JSON válido: {"analysis": "<comparação curta em 1-2 frases>", "goal": "clear"|"stack"|"setup_tetris"|"survive", "moveId": <int>, "reason": "<até 10 palavras em português>"}.`;

  const lmEffort =
    requestedEffort === 'minimal'
      ? 'none'
      : requestedEffort === 'low'
        ? 'low'
        : 'medium';
  const lmMaxTokens =
    requestedEffort === 'minimal'
      ? 280
      : requestedEffort === 'low'
        ? 1024
        : 1600;

  const lmUserPrompt =
    genericBody !== null
      ? formatGenericPromptInput(genericBody)
      : buildLmStudioTetrisPrompt(body!);

  const buildPayload = (withSchema: boolean, withEffort: boolean): Record<string, unknown> => {
    const base: Record<string, unknown> = {
      model: requestedModel,
      messages: [
        { role: 'system', content: lmInstructions },
        { role: 'user', content: lmUserPrompt },
      ],
      temperature: 0.1,
      max_tokens: lmMaxTokens,
      stream: true,
    };
    if (withEffort) {
      base.reasoning_effort = lmEffort;
    }
    if (withSchema) {
      base.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'tetris_decision',
          strict: true,
          schema: DECISION_RESPONSE_SCHEMA,
        },
      };
    }
    return base;
  };

  let upstream: Response;
  try {
    upstream = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(buildPayload(true, true)),
      signal: upstreamController.signal,
    });
    if (upstream.status === 400 && !upstreamController.signal.aborted) {
      upstream = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(buildPayload(false, false)),
        signal: upstreamController.signal,
      });
    }
  } catch (error: unknown) {
    if (upstreamController.signal.aborted) {
      return;
    }
    const detail = error instanceof Error ? sanitizeErrorMessage(error.message) : '';
    sendJson(res, 503, {
      error: `LM Studio indisponível em ${baseUrl}. Ative o Local Server na porta 1234.${detail.length > 0 ? ` (${detail})` : ''}`,
    });
    return;
  }

  if (!upstream.ok) {
    let errorMessage = `Erro HTTP ${upstream.status} no LM Studio`;
    try {
      const errText = await upstream.text();
      const parsedErr: unknown = JSON.parse(errText);
      if (isRecord(parsedErr) && isRecord(parsedErr.error) && typeof parsedErr.error.message === 'string') {
        errorMessage = sanitizeErrorMessage(parsedErr.error.message);
      } else if (errText.trim().length > 0) {
        errorMessage = sanitizeErrorMessage(errText.trim().slice(0, 240));
      }
    } catch {
      errorMessage = `Erro HTTP ${upstream.status} no LM Studio`;
    }
    sendJson(res, upstream.status, { error: errorMessage });
    return;
  }

  if (upstream.body === null) {
    sendJson(res, 502, { error: 'Stream vazio retornado pelo LM Studio' });
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let accumulatedContent = '';
  let insideThinkTag = false;
  let pendingTagBuffer = '';
  let usage: ParsedUsage | null = null;
  let observedModel: string | null = null;
  let emittedTerminal = false;

  const emitContentChunk = (chunk: string): void => {
    pendingTagBuffer += chunk;
    while (pendingTagBuffer.length > 0) {
      if (insideThinkTag) {
        const closeIdx = pendingTagBuffer.indexOf('</think>');
        if (closeIdx !== -1) {
          const thought = pendingTagBuffer.slice(0, closeIdx);
          if (thought.length > 0) {
            writeSseEvent(res, 'reasoning', { delta: thought });
          }
          pendingTagBuffer = pendingTagBuffer.slice(closeIdx + 8);
          insideThinkTag = false;
          continue;
        }
        const safeCut = Math.max(0, pendingTagBuffer.length - 8);
        if (safeCut > 0) {
          writeSseEvent(res, 'reasoning', { delta: pendingTagBuffer.slice(0, safeCut) });
          pendingTagBuffer = pendingTagBuffer.slice(safeCut);
        }
        break;
      }

      const openIdx = pendingTagBuffer.indexOf('<think>');
      if (openIdx !== -1) {
        const before = pendingTagBuffer.slice(0, openIdx);
        if (before.length > 0) {
          accumulatedContent += before;
          writeSseEvent(res, 'delta', { delta: before });
        }
        pendingTagBuffer = pendingTagBuffer.slice(openIdx + 7);
        insideThinkTag = true;
        continue;
      }

      const safeCut = Math.max(0, pendingTagBuffer.length - 7);
      if (safeCut > 0) {
        const clean = pendingTagBuffer.slice(0, safeCut);
        accumulatedContent += clean;
        writeSseEvent(res, 'delta', { delta: clean });
        pendingTagBuffer = pendingTagBuffer.slice(safeCut);
      }
      break;
    }
  };

  const flushTagBuffer = (): void => {
    if (pendingTagBuffer.length === 0) {
      return;
    }
    if (insideThinkTag) {
      writeSseEvent(res, 'reasoning', { delta: pendingTagBuffer });
    } else {
      accumulatedContent += pendingTagBuffer;
      writeSseEvent(res, 'delta', { delta: pendingTagBuffer });
    }
    pendingTagBuffer = '';
  };

  const processLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) {
      return;
    }
    const payloadStr = trimmed.slice(5).trim();
    if (payloadStr.length === 0 || payloadStr === '[DONE]') {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadStr);
    } catch {
      return;
    }
    if (!isRecord(parsed) || emittedTerminal) {
      return;
    }
    if (typeof parsed.model === 'string' && parsed.model.trim().length > 0) {
      const actualModel = parsed.model.trim();
      observedModel = actualModel;
      if (actualModel.toLowerCase() !== requestedModel.toLowerCase()) {
        emittedTerminal = true;
        writeSseEvent(res, 'error', {
          message: `LM Studio executou "${actualModel}" em vez de "${requestedModel}". Carregue "${requestedModel}" no LM Studio ou selecione o modelo carregado.`,
        });
        abortUpstream();
        return;
      }
    }
    if (isRecord(parsed.usage)) {
      const promptTokens = isFiniteNumber(parsed.usage.prompt_tokens)
        ? Math.max(0, Math.round(parsed.usage.prompt_tokens))
        : 0;
      const completionTokens = isFiniteNumber(parsed.usage.completion_tokens)
        ? Math.max(0, Math.round(parsed.usage.completion_tokens))
        : 0;
      usage = { input: promptTokens, output: completionTokens };
    }
    if (!Array.isArray(parsed.choices)) {
      return;
    }
    const firstChoice = parsed.choices[0];
    if (!isRecord(firstChoice) || !isRecord(firstChoice.delta)) {
      return;
    }
    const reasoningDelta = firstChoice.delta.reasoning_content;
    if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
      writeSseEvent(res, 'reasoning', { delta: reasoningDelta });
    }
    const contentDelta = firstChoice.delta.content;
    if (typeof contentDelta === 'string' && contentDelta.length > 0) {
      emitContentChunk(contentDelta);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        processLine(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode().replace(/\r\n/g, '\n');
    if (buffer.trim().length > 0) {
      processLine(buffer);
    }
    flushTagBuffer();

    if (!emittedTerminal && !upstreamController.signal.aborted) {
      if (usage !== null) {
        writeSseEvent(res, 'usage', usage);
      }
      emittedTerminal = true;
      if (accumulatedContent.trim().length > 0) {
        writeSseEvent(res, 'done', {
          text: accumulatedContent,
          usage,
          model: observedModel ?? requestedModel,
        });
      } else {
        writeSseEvent(res, 'error', { message: 'LM Studio encerrou sem retornar decisão JSON' });
      }
    }
  } catch (error: unknown) {
    if (!upstreamController.signal.aborted && !emittedTerminal) {
      const message =
        error instanceof Error
          ? sanitizeErrorMessage(error.message)
          : 'Erro durante leitura do stream do LM Studio';
      writeSseEvent(res, 'error', { message });
    }
  } finally {
    reader.releaseLock();
    if (!res.writableEnded) {
      res.end();
    }
  }
}

function attachOpenAiMiddleware(middlewares: Connect.Server, mode: string): void {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url ?? '';
    const pathname = new URL(rawUrl, 'http://localhost').pathname;

    if (pathname === '/api/ai/status') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'Método não permitido' });
        return;
      }
      const envConfig = loadServerEnv(mode);
      sendJson(res, 200, {
        configured: envConfig.apiKey.length > 0,
        geminiConfigured: envConfig.geminiApiKey.length > 0,
        geminiDecisionsModel: envConfig.geminiDecisionsModel,
        defaultModel: envConfig.defaultModel,
        decisionsModel: DECISIONS_MODEL,
        lmStudioUrl: envConfig.lmStudioUrl,
        lmStudioModel: envConfig.lmStudioModel,
      });
      return;
    }

    if (pathname === '/api/ai/gemini/decisions') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Método não permitido' });
        return;
      }
      void handleGeminiDecisionsApiRequest(req, res, mode);
      return;
    }

    if (pathname === '/api/ai/lmstudio/models') {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'Método não permitido' });
        return;
      }
      void handleLmStudioModelsRequest(req, res, mode);
      return;
    }

    if (pathname === '/api/ai/lmstudio/decide') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Método não permitido' });
        return;
      }
      void handleLmStudioDecideRequest(req, res, mode);
      return;
    }

    if (pathname === '/api/ai/decisions') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Método não permitido' });
        return;
      }
      void handleDecisionsApiRequest(req, res, mode);
      return;
    }

    if (pathname === '/api/ai/decide') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Método não permitido' });
        return;
      }
      void handleDecideRequest(req, res, mode);
      return;
    }

    next();
  });
}

export function createOpenAiProxyPlugin(): Plugin {
  return {
    name: 'tetris-openai-proxy',
    configureServer(server) {
      attachOpenAiMiddleware(server.middlewares, server.config.mode);
    },
    configurePreviewServer(server) {
      attachOpenAiMiddleware(server.middlewares, server.config.mode);
    },
  };
}
