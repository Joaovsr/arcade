import { getPieceCells } from '../engine/tetrominoes';
import type { AiBoardContext, AiDecision, AiGoal, CandidateMove } from './types';

function getDisplayColumn(move: CandidateMove): number {
  const cells = getPieceCells(move.piece, move.rotation);
  let minCol = Infinity;
  for (const cell of cells) {
    const col = move.targetX + cell.x;
    if (col < minCol) {
      minCol = col;
    }
  }
  return Math.max(1, minCol + 1);
}

function selectGoal(move: CandidateMove): AiGoal {
  if (move.linesCleared > 0) {
    return 'clear';
  }
  if (move.maxHeight >= 13) {
    return 'survive';
  }
  if (move.totalHoles === 0) {
    return 'setup_tetris';
  }
  return 'stack';
}

function buildReason(move: CandidateMove, goal: AiGoal, context: AiBoardContext): string {
  const col = getDisplayColumn(move);
  const intro = move.useHold
    ? `Usa Hold para encaixar ${move.piece} na coluna ${col}`
    : `Encaixa ${move.piece} na coluna ${col}`;

  if (move.linesCleared === 4) {
    return move.useHold
      ? `Usa Hold para encaixar ${move.piece} na coluna ${col} e fechar Tetris (4 linhas, altura máx. ${move.maxHeight}).`
      : `Fecha Tetris limpando 4 linhas com ${move.piece} na coluna ${col} (altura máx. ${move.maxHeight}).`;
  }

  if (move.linesCleared > 0) {
    const linesLabel = move.linesCleared === 1 ? '1 linha' : `${move.linesCleared} linhas`;
    const holeNote =
      move.holesDelta < 0
        ? `reduzindo ${Math.abs(move.holesDelta)} buraco(s)`
        : move.holesDelta === 0
          ? 'sem criar buracos'
          : `com +${move.holesDelta} buraco(s)`;

    return move.useHold
      ? `${intro} e limpa ${linesLabel} ${holeNote} (altura máx. ${move.maxHeight}).`
      : `Limpa ${linesLabel} na coluna ${col} ${holeNote} (altura máx. ${move.maxHeight}).`;
  }

  if (goal === 'survive') {
    return `${intro} para conter a pilha na altura máx. ${move.maxHeight} (${move.totalHoles} buracos).`;
  }

  if (goal === 'setup_tetris') {
    const hasIReady = context.hold === 'I' || context.nextQueue.includes('I');
    if (hasIReady) {
      return `${intro} sem buracos, preparando Tetris com I disponível (altura máx. ${move.maxHeight}).`;
    }
    return `${intro} mantendo a base limpa sem buracos e relevo ${move.bumpiness} (altura máx. ${move.maxHeight}).`;
  }

  if (move.holesDelta < 0) {
    return `${intro} reduzindo ${Math.abs(move.holesDelta)} buraco(s) (altura máx. ${move.maxHeight}).`;
  }

  return `${intro} mantendo altura máx. ${move.maxHeight}, relevo ${move.bumpiness} e ${move.totalHoles} buraco(s).`;
}

export function decideLocally(
  candidates: readonly CandidateMove[],
  context: AiBoardContext,
): AiDecision {
  const first = candidates[0];
  if (first === undefined) {
    return {
      moveId: 1,
      goal: 'survive',
      reason: 'Sem movimentos válidos disponíveis; mantendo queda direta.',
    };
  }

  let best = first;
  for (let index = 1; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (candidate !== undefined && candidate.heuristicScore > best.heuristicScore) {
      best = candidate;
    }
  }

  const goal = selectGoal(best);
  const reason = buildReason(best, goal, context);

  return {
    moveId: best.id,
    goal,
    reason,
  };
}
