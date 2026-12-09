import type { PointerEvent } from 'react';
import type { GameAction } from '../engine/types';
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  HardDropIcon,
  HoldIcon,
  RotateCWIcon,
} from './Icons';

interface TouchControlsProps {
  readonly variant: 'portrait' | 'landscape-left' | 'landscape-right';
  readonly onPress: (action: GameAction) => void;
  readonly onRelease: (action: GameAction) => void;
  readonly onInteract?: () => void;
}

interface TouchButtonProps {
  readonly action: GameAction;
  readonly ariaLabel: string;
  readonly label?: string;
  readonly highlighted?: boolean;
  readonly onPress: (action: GameAction) => void;
  readonly onRelease: (action: GameAction) => void;
  readonly onInteract?: () => void;
  readonly children: React.ReactNode;
}

function TouchButton({
  action,
  ariaLabel,
  label,
  highlighted = false,
  onPress,
  onRelease,
  onInteract,
  children,
}: TouchButtonProps) {
  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      undefined;
    }
    e.currentTarget.dataset.pressed = 'true';
    onInteract?.();
    onPress(action);
  };

  const handlePointerEnd = (e: PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (e.currentTarget.dataset.pressed === 'true') {
      delete e.currentTarget.dataset.pressed;
      onRelease(action);
    }
  };

  return (
    <button
      type="button"
      className={highlighted ? 'touch-btn touch-btn-drop' : 'touch-btn'}
      aria-label={ariaLabel}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
      {label && <span className="touch-btn-label">{label}</span>}
    </button>
  );
}

export function TouchControls({
  variant,
  onPress,
  onRelease,
  onInteract,
}: TouchControlsProps) {
  const directionalCluster = (
    <div className="touch-cluster" role="group" aria-label="Controles direcionais">
      <TouchButton
        action="moveLeft"
        ariaLabel="Mover para a esquerda"
        onPress={onPress}
        onRelease={onRelease}
        onInteract={onInteract}
      >
        <ArrowLeftIcon size={20} />
      </TouchButton>
      <TouchButton
        action="softDrop"
        ariaLabel="Descer mais rápido"
        onPress={onPress}
        onRelease={onRelease}
        onInteract={onInteract}
      >
        <ArrowDownIcon size={20} />
      </TouchButton>
      <TouchButton
        action="moveRight"
        ariaLabel="Mover para a direita"
        onPress={onPress}
        onRelease={onRelease}
        onInteract={onInteract}
      >
        <ArrowRightIcon size={20} />
      </TouchButton>
    </div>
  );

  const actionCluster = (
    <div
      className="touch-cluster touch-cluster-actions"
      role="group"
      aria-label="Controles de ação"
    >
      <TouchButton
        action="hold"
        ariaLabel="Reservar peça"
        label="Hold"
        onPress={onPress}
        onRelease={onRelease}
        onInteract={onInteract}
      >
        <HoldIcon size={16} />
      </TouchButton>
      <TouchButton
        action="rotateCW"
        ariaLabel="Girar peça"
        label="Girar"
        onPress={onPress}
        onRelease={onRelease}
        onInteract={onInteract}
      >
        <RotateCWIcon size={17} />
      </TouchButton>
      <TouchButton
        action="hardDrop"
        ariaLabel="Queda rápida"
        label="Drop"
        highlighted
        onPress={onPress}
        onRelease={onRelease}
        onInteract={onInteract}
      >
        <HardDropIcon size={18} />
      </TouchButton>
    </div>
  );

  if (variant === 'landscape-left') {
    return directionalCluster;
  }

  if (variant === 'landscape-right') {
    return actionCluster;
  }

  return (
    <div className="touch-tray-grid">
      {directionalCluster}
      {actionCluster}
    </div>
  );
}
