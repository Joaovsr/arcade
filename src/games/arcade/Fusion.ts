import { traceRoundedRect } from '../../renderer/Tetromino';

const directions = [
  { target: 'left', label: 'Esquerda', start: 0, step: 1, line: 4 },
  { target: 'up', label: 'Cima', start: 0, step: 4, line: 1 },
  { target: 'right', label: 'Direita', start: 3, step: -1, line: 4 },
  { target: 'down', label: 'Baixo', start: 12, step: -4, line: 1 },
] as const;
type Direction = (typeof directions)[number];

function slide(cells: number[], { start, step, line }: Direction, destinations?: number[]) {
  const board = Array<number>(16).fill(0);
  let gain = 0;
  let changed = false;
  for (let row = 0; row < 4; row++) {
    let write = start + row * line;
    let pending = 0;
    for (let col = 0; col < 4; col++) {
      const i = start + row * line + col * step;
      const value = cells[i]!;
      if (!value) continue;
      if (value === pending) {
        write -= step;
        gain += value * 2;
        pending = 0;
      } else {
        pending = value;
      }
      if (destinations) destinations[i] = write;
      if (i !== write) changed = true;
      board[write] = board[write]! + value;
      write += step;
    }
  }
  return changed ? { board, gain } : null;
}

// Keep the largest tiles in a winding chain, with room to combine smaller tiles.
const chain = [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12];
function evaluate(board: number[]) {
  let value = 0;
  let previous = 2048;
  for (const i of chain) {
    const tile = board[i]!;
    if (!tile) value += 9;
    if (tile > previous) value -= (tile - previous) * 0.6;
    if (tile && tile === previous) value += 4;
    previous = tile;
  }
  return value;
}

function expectedValue(board: number[], next: number, depth: number): number {
  if (board.includes(2048)) return 10000;
  if (depth === 0) return evaluate(board);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < 16; i++) {
    if (board[i]) continue;
    board[i] = next;
    let best = -1000;
    for (const direction of directions) {
      const result = slide(board, direction);
      if (result) best = Math.max(best, expectedValue(result.board, 2, depth - 1));
    }
    board[i] = 0;
    sum += best;
    count++;
  }
  return sum / count;
}

export class Fusion {
  readonly id = '2048';
  cells = Array<number>(16).fill(0);
  score = 0;
  turn = 0;
  combo = 0;
  next = 2;
  ended = false;
  private readonly rng: () => number;
  private previous: number[] = [];
  private destinations: number[] = [];
  private movedAt = -Infinity;

  constructor(rng = Math.random) {
    this.rng = rng;
    this.spawn();
    this.spawn();
  }

  get level() { return Math.max(...this.cells); }
  get secondary() { return this.turn; }
  get won() { return this.level >= 2048; }

  private spawn() {
    const empty = this.cells.flatMap((tile, i) => tile ? [] : [i]);
    this.cells[empty[Math.floor(this.rng() * empty.length)]!] = this.next;
    this.next = this.rng() < 0.9 ? 2 : 4;
  }

  move(target: Direction['target']) {
    if (this.ended) return false;
    const destinations: number[] = [];
    const result = slide(this.cells, directions.find(dir => dir.target === target)!, destinations);
    if (!result) return false;
    this.previous = this.cells;
    this.destinations = destinations;
    this.movedAt = performance.now();
    this.cells = result.board;
    this.combo = result.gain ? this.combo + 1 : 0;
    this.score += result.gain * this.combo;
    this.turn++;
    if (!this.won) this.spawn();
    this.ended = this.won || !directions.some(dir => slide(this.cells, dir));
    return true;
  }

  choices(rankLocally = true) {
    if (this.ended) return [];
    const occupied = rankLocally ? this.cells.filter(Boolean).length : 0;
    const depth = occupied >= 13 ? 3 : occupied >= 9 ? 2 : 1;
    return directions.flatMap(dir => {
      const result = slide(this.cells, dir);
      if (!result) return [];
      const { board, gain } = result;
      return [{
        target: dir.target,
        label: dir.label,
        description: `+${gain * (this.combo + 1)} pontos. Antes da próxima peça: ${board.join(' ')}`,
        merit: rankLocally ? expectedValue(board, this.next, depth) + 0.1 * evaluate(board) : 0,
      }];
    });
  }

  draw(ctx: CanvasRenderingContext2D, reducedMotion = false) {
    ctx.fillStyle = '#0B1220';
    ctx.fillRect(0, 0, 360, 360);
    const progress = this.ended || reducedMotion ? 1 : Math.min(1, (performance.now() - this.movedAt) / 110);
    const colors = ['#152033', '#164D4A', '#107366', '#126790', '#2D53B9', '#5747C9',
      '#803ACC', '#B43291', '#BC345E', '#AF4A21', '#975A0B', '#FFD978'];
    for (let i = 0; i < 16; i++) {
      traceRoundedRect(ctx, 12 + i % 4 * 86, 12 + Math.floor(i / 4) * 86, 78, 78, 12);
      ctx.fillStyle = colors[0]!;
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const moving = progress < 1;
    const tiles = moving ? this.previous : this.cells;
    tiles.forEach((tile, i) => {
      if (!tile) return;
      const end = moving ? this.destinations[i]! : i;
      const t = 1 - (1 - progress) ** 3;
      const x = 12 + (i % 4 * (1 - t) + end % 4 * t) * 86;
      const y = 12 + (Math.floor(i / 4) * (1 - t) + Math.floor(end / 4) * t) * 86;
      const color = colors[Math.log2(tile)]!;
      traceRoundedRect(ctx, x, y, 78, 78, 12);
      const fill = ctx.createLinearGradient(x, y, x + 12, y + 78);
      fill.addColorStop(0, color);
      fill.addColorStop(1, color + 'B5');
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = tile <= 4 ? '#5EEAD4AA' : '#FFFFFF60';
      ctx.stroke();
      ctx.fillStyle = tile === 2048 ? '#422006' : tile === 2 ? '#A7FFDF' : '#FFFFFF';
      ctx.font = `bold ${tile >= 1000 ? 24 : tile >= 100 ? 32 : 38}px "Space Grotesk", sans-serif`;
      ctx.fillText(String(tile), x + 39, y + 41);
    });
  }
}
