import type { GameAction } from '../engine/types';

type HorizontalAction = 'moveLeft' | 'moveRight';

const TOUCH_DAS_MS = 160;
const TOUCH_ARR_MS = 48;
const MAX_FRAME_DELTA_MS = 100;

export interface TouchControllerOptions {
  readonly onAction: (action: GameAction) => void;
  readonly getVibrationEnabled: () => boolean;
}

export class TouchController {
  private readonly onAction: (action: GameAction) => void;
  private readonly getVibrationEnabled: () => boolean;

  private heldHorizontal: HorizontalAction[] = [];
  private activeHorizontal: HorizontalAction | null = null;
  private horizontalDasElapsed = 0;
  private horizontalArrElapsed = 0;

  private softDropHeld = false;
  private softDropDasElapsed = 0;
  private softDropArrElapsed = 0;

  constructor(options: TouchControllerOptions) {
    this.onAction = options.onAction;
    this.getVibrationEnabled = options.getVibrationEnabled;
  }

  press(action: GameAction): void {
    this.triggerHaptic(action);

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
      this.softDropHeld = true;
      this.softDropDasElapsed = 0;
      this.softDropArrElapsed = 0;
      this.onAction('softDrop');
      return;
    }

    this.onAction(action);
  }

  release(action: GameAction): void {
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
  }

  releaseAll(): void {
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

    const dt = Math.min(deltaMs, MAX_FRAME_DELTA_MS);

    if (this.activeHorizontal !== null) {
      const action = this.activeHorizontal;
      if (this.horizontalDasElapsed < TOUCH_DAS_MS) {
        this.horizontalDasElapsed += dt;
        if (this.horizontalDasElapsed >= TOUCH_DAS_MS) {
          this.horizontalArrElapsed = this.horizontalDasElapsed - TOUCH_DAS_MS;
          this.onAction(action);
          while (this.activeHorizontal === action && this.horizontalArrElapsed >= TOUCH_ARR_MS) {
            this.horizontalArrElapsed -= TOUCH_ARR_MS;
            this.onAction(action);
          }
        }
      } else {
        this.horizontalArrElapsed += dt;
        while (this.activeHorizontal === action && this.horizontalArrElapsed >= TOUCH_ARR_MS) {
          this.horizontalArrElapsed -= TOUCH_ARR_MS;
          this.onAction(action);
        }
      }
    }

    if (this.softDropHeld) {
      if (this.softDropDasElapsed < TOUCH_DAS_MS) {
        this.softDropDasElapsed += dt;
        if (this.softDropDasElapsed >= TOUCH_DAS_MS) {
          this.softDropArrElapsed = this.softDropDasElapsed - TOUCH_DAS_MS;
          this.onAction('softDrop');
          while (this.softDropHeld && this.softDropArrElapsed >= TOUCH_ARR_MS) {
            this.softDropArrElapsed -= TOUCH_ARR_MS;
            this.onAction('softDrop');
          }
        }
      } else {
        this.softDropArrElapsed += dt;
        while (this.softDropHeld && this.softDropArrElapsed >= TOUCH_ARR_MS) {
          this.softDropArrElapsed -= TOUCH_ARR_MS;
          this.onAction('softDrop');
        }
      }
    }
  }

  vibrate(pattern: number | number[]): void {
    if (!this.getVibrationEnabled()) {
      return;
    }
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return;
    }
    try {
      navigator.vibrate(pattern);
    } catch {
      return;
    }
  }

  private triggerHaptic(action: GameAction): void {
    if (action === 'hardDrop') {
      this.vibrate(15);
      return;
    }
    if (
      action === 'moveLeft' ||
      action === 'moveRight' ||
      action === 'softDrop' ||
      action === 'rotateCW' ||
      action === 'rotateCCW' ||
      action === 'hold'
    ) {
      this.vibrate(8);
    }
  }
}
