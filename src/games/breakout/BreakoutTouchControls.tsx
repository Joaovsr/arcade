import { useState, type PointerEvent } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, PlayIcon } from '../../components/Icons';

export interface BreakoutTouchControlsProps {
  readonly ballDocked: boolean;
  readonly onAxisChange: (axis: -1 | 0 | 1) => void;
  readonly onLaunch: () => void;
  readonly onInteract: () => void;
}

export function BreakoutTouchControls({
  ballDocked,
  onAxisChange,
  onLaunch,
  onInteract,
}: BreakoutTouchControlsProps) {
  const [activeSide, setActiveSide] = useState<-1 | 0 | 1>(0);

  const handlePress = (side: -1 | 1) => (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    onInteract();
    setActiveSide(side);
    onAxisChange(side);
  };

  const handleRelease = (side: -1 | 1) => (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setActiveSide((current) => {
      if (current === side) {
        onAxisChange(0);
        return 0;
      }
      return current;
    });
  };

  return (
    <div className="breakout-touch-bar" role="group" aria-label="Controles de toque do Breakout">
      <button
        type="button"
        className="breakout-touch-btn"
        data-pressed={activeSide === -1}
        aria-label="Mover raquete para a esquerda"
        onPointerDown={handlePress(-1)}
        onPointerUp={handleRelease(-1)}
        onPointerCancel={handleRelease(-1)}
      >
        <ArrowLeftIcon size={20} />
      </button>

      <button
        type="button"
        className="breakout-touch-btn breakout-launch-btn"
        disabled={!ballDocked}
        aria-label="Lançar bola"
        onPointerDown={(e) => {
          e.preventDefault();
          onInteract();
          onLaunch();
        }}
      >
        <PlayIcon size={14} />
        Lançar
      </button>

      <button
        type="button"
        className="breakout-touch-btn"
        data-pressed={activeSide === 1}
        aria-label="Mover raquete para a direita"
        onPointerDown={handlePress(1)}
        onPointerUp={handleRelease(1)}
        onPointerCancel={handleRelease(1)}
      >
        <ArrowRightIcon size={20} />
      </button>
    </div>
  );
}
