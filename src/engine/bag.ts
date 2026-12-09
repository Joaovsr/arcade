import { PIECE_KINDS, type PieceKind } from './types';

export class SevenBag {
  private readonly rng: () => number;
  private queue: PieceKind[] = [];

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  next(): PieceKind {
    this.ensureAvailable(1);
    const piece = this.queue.shift();
    if (piece === undefined) {
      return PIECE_KINDS[0];
    }
    return piece;
  }

  peek(count: number): PieceKind[] {
    const safeCount = Math.max(0, Math.floor(count));
    this.ensureAvailable(safeCount);
    return this.queue.slice(0, safeCount);
  }

  reset(): void {
    this.queue = [];
  }

  private ensureAvailable(count: number): void {
    while (this.queue.length < count) {
      this.refill();
    }
  }

  private refill(): void {
    const bag: PieceKind[] = [...PIECE_KINDS];
    for (let i = bag.length - 1; i > 0; i -= 1) {
      const sample = this.rng();
      const clamped = Number.isFinite(sample)
        ? Math.min(Math.max(sample, 0), 0.999999999999)
        : 0;
      const j = Math.floor(clamped * (i + 1));
      const current = bag[i];
      const swap = bag[j];
      if (current !== undefined && swap !== undefined) {
        bag[i] = swap;
        bag[j] = current;
      }
    }
    this.queue.push(...bag);
  }
}
