import type { CSSProperties, PointerEvent, ReactNode } from 'react';
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
} from '../../components/Icons';
import type { SnakeDirection } from './types';

export interface SnakeTouchControlsProps {
  readonly variant: 'portrait' | 'landscape-left' | 'landscape-right';
  readonly onDirection: (dir: SnakeDirection) => void;
  readonly onInteract?: () => void;
}

interface DirectionButtonProps {
  readonly direction: SnakeDirection;
  readonly ariaLabel: string;
  readonly onDirection: (dir: SnakeDirection) => void;
  readonly onInteract?: () => void;
  readonly children: ReactNode;
}

const PORTRAIT_GRID_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: '8px',
  touchAction: 'none',
  userSelect: 'none',
  WebkitUserSelect: 'none',
};

const LANDSCAPE_LEFT_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: '6px',
  touchAction: 'none',
  userSelect: 'none',
  WebkitUserSelect: 'none',
};

const LANDSCAPE_RIGHT_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: '6px',
  touchAction: 'none',
  userSelect: 'none',
  WebkitUserSelect: 'none',
};

const BUTTON_STYLE: CSSProperties = {
  minHeight: '52px',
  minWidth: '48px',
  touchAction: 'none',
  userSelect: 'none',
  WebkitUserSelect: 'none',
};

function ArrowUpIcon({ size = 20 }: { readonly size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 19V5" />
      <path d="M6 11l6-6 6 6" />
    </svg>
  );
}

function DirectionButton({
  direction,
  ariaLabel,
  onDirection,
  onInteract,
  children,
}: DirectionButtonProps) {
  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      undefined;
    }
    e.currentTarget.dataset.pressed = 'true';
    onInteract?.();
    onDirection(direction);
  };

  const handlePointerEnd = (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (e.currentTarget.dataset.pressed === 'true') {
      delete e.currentTarget.dataset.pressed;
    }
  };

  return (
    <button
      type="button"
      className="touch-btn"
      style={BUTTON_STYLE}
      aria-label={ariaLabel}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

export function SnakeTouchControls({
  variant,
  onDirection,
  onInteract,
}: SnakeTouchControlsProps) {
  if (variant === 'landscape-left') {
    return (
      <div
        style={LANDSCAPE_LEFT_STYLE}
        role="group"
        aria-label="Controles horizontais"
      >
        <DirectionButton
          direction="left"
          ariaLabel="Mover para a esquerda"
          onDirection={onDirection}
          onInteract={onInteract}
        >
          <ArrowLeftIcon size={20} />
        </DirectionButton>
        <DirectionButton
          direction="right"
          ariaLabel="Mover para a direita"
          onDirection={onDirection}
          onInteract={onInteract}
        >
          <ArrowRightIcon size={20} />
        </DirectionButton>
      </div>
    );
  }

  if (variant === 'landscape-right') {
    return (
      <div
        style={LANDSCAPE_RIGHT_STYLE}
        role="group"
        aria-label="Controles verticais"
      >
        <DirectionButton
          direction="up"
          ariaLabel="Mover para cima"
          onDirection={onDirection}
          onInteract={onInteract}
        >
          <ArrowUpIcon size={20} />
        </DirectionButton>
        <DirectionButton
          direction="down"
          ariaLabel="Mover para baixo"
          onDirection={onDirection}
          onInteract={onInteract}
        >
          <ArrowDownIcon size={20} />
        </DirectionButton>
      </div>
    );
  }

  return (
    <div
      style={PORTRAIT_GRID_STYLE}
      role="group"
      aria-label="Controles direcionais"
    >
      <DirectionButton
        direction="left"
        ariaLabel="Mover para a esquerda"
        onDirection={onDirection}
        onInteract={onInteract}
      >
        <ArrowLeftIcon size={22} />
      </DirectionButton>
      <DirectionButton
        direction="up"
        ariaLabel="Mover para cima"
        onDirection={onDirection}
        onInteract={onInteract}
      >
        <ArrowUpIcon size={22} />
      </DirectionButton>
      <DirectionButton
        direction="down"
        ariaLabel="Mover para baixo"
        onDirection={onDirection}
        onInteract={onInteract}
      >
        <ArrowDownIcon size={22} />
      </DirectionButton>
      <DirectionButton
        direction="right"
        ariaLabel="Mover para a direita"
        onDirection={onDirection}
        onInteract={onInteract}
      >
        <ArrowRightIcon size={22} />
      </DirectionButton>
    </div>
  );
}
