import type { PieceKind } from '../engine/types';
import { TetrominoPreview } from './TetrominoPreview';

interface NextPiecesPanelProps {
  readonly queue: readonly [PieceKind, PieceKind, PieceKind];
}

export function NextPiecesPanel({ queue }: NextPiecesPanelProps) {
  return (
    <section className="panel" aria-label="Próximas peças">
      <div className="panel-header">
        <h2 className="panel-title">Próximas</h2>
      </div>

      <div className="next-list">
        {queue.map((kind, index) => (
          <div
            key={`${index}-${kind}`}
            className={index === 0 ? 'next-slot next-slot-primary' : 'next-slot'}
          >
            <TetrominoPreview
              kind={kind}
              cellSize={index === 0 ? 17 : 14}
              width={index === 0 ? 88 : 74}
              height={index === 0 ? 50 : 42}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
