import type { PieceKind } from '../engine/types';
import { TetrominoPreview } from './TetrominoPreview';

interface HoldPanelProps {
  readonly piece: PieceKind | null;
  readonly locked: boolean;
  readonly keyLabel?: string;
}

export function HoldPanel({ piece, locked, keyLabel }: HoldPanelProps) {
  return (
    <section className="panel" aria-label="Peça reservada">
      <div className="panel-header">
        <h2 className="panel-title">Hold</h2>
        {keyLabel && <span className="panel-keycap">{keyLabel}</span>}
      </div>

      <div className="hold-slot" data-locked={locked}>
        {piece ? (
          <TetrominoPreview kind={piece} cellSize={17} width={88} height={48} dimmed={locked} />
        ) : (
          <span className="hold-empty">Vazio</span>
        )}
      </div>
    </section>
  );
}
