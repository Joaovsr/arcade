import type { GameAction } from '../engine/types';
import type { KeyBindings } from '../storage/types';

type HorizontalAction = 'moveLeft' | 'moveRight';

const GAME_ACTIONS: readonly GameAction[] = [
  'moveLeft',
  'moveRight',
  'softDrop',
  'hardDrop',
  'rotateCW',
  'rotateCCW',
  'hold',
  'pause',
];

const HORIZONTAL_DAS_MS = 150;
const HORIZONTAL_ARR_MS = 42;
const SOFT_DROP_DAS_MS = 90;
const SOFT_DROP_ARR_MS = 35;
const MAX_FRAME_DELTA_MS = 100;

export interface KeyboardControllerOptions {
  readonly bindings: KeyBindings;
  readonly onAction: (action: GameAction) => void;
  readonly isEnabled: () => boolean;
}

export class KeyboardController {
  private readonly onAction: (action: GameAction) => void;
  private readonly isEnabled: () => boolean;
  private codeToAction = new Map<string, GameAction>();
  private attached = false;

  private heldHorizontal: HorizontalAction[] = [];
  private activeHorizontal: HorizontalAction | null = null;
  private horizontalDasElapsed = 0;
  private horizontalArrElapsed = 0;

  private softDropHeld = false;
  private softDropDasElapsed = 0;
  private softDropArrElapsed = 0;

  constructor(options: KeyboardControllerOptions) {
    this.onAction = options.onAction;
    this.isEnabled = options.isEnabled;
    this.rebuildMap(options.bindings);
  }

  attach(): void {
    if (this.attached || typeof window === 'undefined') {
      return;
    }
    this.attached = true;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  detach(): void {
    if (!this.attached || typeof window === 'undefined') {
      return;
    }
    this.attached = false;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.reset();
  }

  setBindings(bindings: KeyBindings): void {
    this.rebuildMap(bindings);
    this.reset();
  }

  reset(): void {
    this.heldHorizontal = [];
    this.activeHorizontal = null;
    this.horizontalDasElapsed = 0;
    this.horizontalArrElapsed = 0;
    this.softDropHeld = false;
    this.softDropDasElapsed = 0;
    this.softDropArrElapsed = 0;
  }

  update(deltaMs: number): void {
    if (deltaMs <= 0) {
      return;
    }
    if (!this.isEnabled()) {
      this.reset();
      return;
    }

    const dt = Math.min(deltaMs, MAX_FRAME_DELTA_MS);

    if (this.activeHorizontal !== null) {
      const action = this.activeHorizontal;
      if (this.horizontalDasElapsed < HORIZONTAL_DAS_MS) {
        this.horizontalDasElapsed += dt;
        if (this.horizontalDasElapsed >= HORIZONTAL_DAS_MS) {
          this.horizontalArrElapsed = this.horizontalDasElapsed - HORIZONTAL_DAS_MS;
          this.emitRepeatable(action);
          while (this.activeHorizontal === action && this.horizontalArrElapsed >= HORIZONTAL_ARR_MS) {
            this.horizontalArrElapsed -= HORIZONTAL_ARR_MS;
            this.emitRepeatable(action);
          }
        }
      } else {
        this.horizontalArrElapsed += dt;
        while (this.activeHorizontal === action && this.horizontalArrElapsed >= HORIZONTAL_ARR_MS) {
          this.horizontalArrElapsed -= HORIZONTAL_ARR_MS;
          this.emitRepeatable(action);
        }
      }
    }

    if (this.softDropHeld) {
      if (this.softDropDasElapsed < SOFT_DROP_DAS_MS) {
        this.softDropDasElapsed += dt;
        if (this.softDropDasElapsed >= SOFT_DROP_DAS_MS) {
          this.softDropArrElapsed = this.softDropDasElapsed - SOFT_DROP_DAS_MS;
          this.emitRepeatable('softDrop');
          while (this.softDropHeld && this.softDropArrElapsed >= SOFT_DROP_ARR_MS) {
            this.softDropArrElapsed -= SOFT_DROP_ARR_MS;
            this.emitRepeatable('softDrop');
          }
        }
      } else {
        this.softDropArrElapsed += dt;
        while (this.softDropHeld && this.softDropArrElapsed >= SOFT_DROP_ARR_MS) {
          this.softDropArrElapsed -= SOFT_DROP_ARR_MS;
          this.emitRepeatable('softDrop');
        }
      }
    }
  }

  private emitRepeatable(action: GameAction): void {
    if (!this.isEnabled()) {
      this.reset();
      return;
    }
    this.onAction(action);
  }

  private rebuildMap(bindings: KeyBindings): void {
    const nextMap = new Map<string, GameAction>();
    for (const action of GAME_ACTIONS) {
      const code = bindings[action];
      if (code.length > 0) {
        nextMap.set(code, action);
      }
    }
    this.codeToAction = nextMap;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.isEnabled()) {
      return;
    }
    const action = this.codeToAction.get(event.code);
    if (action === undefined) {
      return;
    }

    event.preventDefault();

    if (event.repeat) {
      return;
    }

    if (action === 'moveLeft' || action === 'moveRight') {
      this.heldHorizontal = this.heldHorizontal.filter((dir) => dir !== action);
      this.heldHorizontal.push(action);
      this.activeHorizontal = action;
      this.horizontalDasElapsed = 0;
      this.horizontalArrElapsed = 0;
      this.onAction(action);
      return;
    }

    if (action === 'softDrop') {
      if (!this.softDropHeld) {
        this.softDropHeld = true;
        this.softDropDasElapsed = 0;
        this.softDropArrElapsed = 0;
        this.onAction('softDrop');
      }
      return;
    }

    this.onAction(action);
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    const action = this.codeToAction.get(event.code);
    if (action === undefined) {
      return;
    }

    if (action === 'moveLeft' || action === 'moveRight') {
      this.heldHorizontal = this.heldHorizontal.filter((dir) => dir !== action);
      const next = this.heldHorizontal[this.heldHorizontal.length - 1] ?? null;
      if (next !== this.activeHorizontal) {
        this.activeHorizontal = next;
        this.horizontalDasElapsed = 0;
        this.horizontalArrElapsed = 0;
      }
      return;
    }

    if (action === 'softDrop') {
      this.softDropHeld = false;
      this.softDropDasElapsed = 0;
      this.softDropArrElapsed = 0;
    }
  };

  private readonly handleBlur = (): void => {
    this.reset();
  };
}
