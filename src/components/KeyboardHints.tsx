import { formatKeyCode } from '../input/keyLabels';
import type { KeyBindings } from '../storage/types';

interface KeyboardHintsProps {
  readonly bindings: KeyBindings;
}

export function KeyboardHints({ bindings }: KeyboardHintsProps) {
  return (
    <footer className="keyboard-hints" aria-label="Atalhos de teclado">
      <div className="hint-item">
        <span className="hint-keys">
          <kbd className="kbd">{formatKeyCode(bindings.moveLeft)}</kbd>
          <kbd className="kbd">{formatKeyCode(bindings.moveRight)}</kbd>
        </span>
        <span>Mover</span>
      </div>

      <div className="hint-item">
        <span className="hint-keys">
          <kbd className="kbd">{formatKeyCode(bindings.rotateCW)}</kbd>
          <kbd className="kbd">{formatKeyCode(bindings.rotateCCW)}</kbd>
        </span>
        <span>Girar</span>
      </div>

      <div className="hint-item">
        <span className="hint-keys">
          <kbd className="kbd">{formatKeyCode(bindings.softDrop)}</kbd>
        </span>
        <span>Descer</span>
      </div>

      <div className="hint-item">
        <span className="hint-keys">
          <kbd className="kbd">{formatKeyCode(bindings.hardDrop)}</kbd>
        </span>
        <span>Queda rápida</span>
      </div>

      <div className="hint-item">
        <span className="hint-keys">
          <kbd className="kbd">{formatKeyCode(bindings.hold)}</kbd>
        </span>
        <span>Hold</span>
      </div>

      <div className="hint-item">
        <span className="hint-keys">
          <kbd className="kbd">{formatKeyCode(bindings.pause)}</kbd>
        </span>
        <span>Pausar</span>
      </div>
    </footer>
  );
}
