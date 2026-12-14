import type { GameAction } from '../engine/types';
import type { SnakeDirection } from '../games/snake/types';
import { GAME_IDS, type AppView, type GameId } from './types';

export type RemoteRole = 'host' | 'controller';

export type RemoteHostPhase = 'menu' | 'playing' | 'paused' | 'gameOver';

export interface RemoteHostState {
  readonly view: AppView;
  readonly phase: RemoteHostPhase;
  readonly score: number;
  readonly level: number;
  readonly secondaryLabel: string;
  readonly secondaryValue: number;
  readonly aiEnabled: boolean;
  readonly ballDocked?: boolean;
}

export type RemoteSystemAction = 'start' | 'restart' | 'pause' | 'goHome';

export type RemoteCommand =
  | { readonly kind: 'tetris-press'; readonly action: GameAction }
  | { readonly kind: 'tetris-release'; readonly action: GameAction }
  | { readonly kind: 'snake-dir'; readonly direction: SnakeDirection }
  | { readonly kind: 'breakout-axis'; readonly axis: -1 | 0 | 1 }
  | { readonly kind: 'breakout-paddle'; readonly normX: number }
  | { readonly kind: 'breakout-launch' }
  | { readonly kind: 'system'; readonly action: RemoteSystemAction }
  | { readonly kind: 'select-game'; readonly gameId: GameId };

export type RemoteClientMessage =
  | { readonly type: 'state'; readonly state: RemoteHostState }
  | { readonly type: 'haptic'; readonly pattern: number | readonly number[] }
  | { readonly type: 'command'; readonly command: RemoteCommand };

export type RemoteServerMessage =
  | {
      readonly type: 'welcome';
      readonly room: string;
      readonly role: RemoteRole;
      readonly hostConnected: boolean;
      readonly controllerCount: number;
      readonly state: RemoteHostState | null;
    }
  | {
      readonly type: 'peer-status';
      readonly hostConnected: boolean;
      readonly controllerCount: number;
    }
  | {
      readonly type: 'state';
      readonly state: RemoteHostState;
    }
  | {
      readonly type: 'command';
      readonly command: RemoteCommand;
      readonly fromId: string;
    }
  | {
      readonly type: 'haptic';
      readonly pattern: number | readonly number[];
    }
  | {
      readonly type: 'error';
      readonly code: string;
      readonly message: string;
    };

export interface RemoteServerInfo {
  readonly lanAddresses: readonly string[];
  readonly preferredHost: string | null;
  readonly port: number | null;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_PATTERN = /^[A-Z2-9]{4,8}$/;

const VALID_GAME_ACTIONS: ReadonlySet<string> = new Set<GameAction>([
  'moveLeft',
  'moveRight',
  'softDrop',
  'hardDrop',
  'rotateCW',
  'rotateCCW',
  'hold',
  'pause',
]);

const VALID_SNAKE_DIRECTIONS: ReadonlySet<string> = new Set<SnakeDirection>([
  'up',
  'down',
  'left',
  'right',
]);

const VALID_SYSTEM_ACTIONS: ReadonlySet<string> = new Set<RemoteSystemAction>([
  'start',
  'restart',
  'pause',
  'goHome',
]);

const VALID_PHASES: ReadonlySet<string> = new Set<RemoteHostPhase>([
  'menu',
  'playing',
  'paused',
  'gameOver',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isGameId(value: unknown): value is GameId {
  return typeof value === 'string' && GAME_IDS.some((id) => id === value);
}

function isAppView(value: unknown): value is AppView {
  return value === 'home' || isGameId(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function generateRoomCode(length = 4): string {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    const idx = Math.floor(Math.random() * ROOM_ALPHABET.length);
    code += ROOM_ALPHABET[idx] ?? 'A';
  }
  return code;
}

export function normalizeRoomCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  if (!ROOM_CODE_PATTERN.test(normalized)) {
    return null;
  }
  return normalized;
}

export function parseRemoteRole(raw: string | null | undefined): RemoteRole | null {
  if (raw === 'host' || raw === 'controller') {
    return raw;
  }
  return null;
}

export function parseRemoteHostState(value: unknown): RemoteHostState | null {
  if (!isRecord(value)) {
    return null;
  }
  const { view, phase, score, level, secondaryLabel, secondaryValue, aiEnabled, ballDocked } =
    value;
  if (
    !isAppView(view) ||
    typeof phase !== 'string' ||
    !VALID_PHASES.has(phase) ||
    !isFiniteNumber(score) ||
    !isFiniteNumber(level) ||
    typeof secondaryLabel !== 'string' ||
    !isFiniteNumber(secondaryValue) ||
    typeof aiEnabled !== 'boolean'
  ) {
    return null;
  }
  const result: RemoteHostState = {
    view,
    phase: phase as RemoteHostPhase,
    score: Math.max(0, Math.round(score)),
    level: Math.max(view === 'pong' ? 0 : 1, Math.round(level)),
    secondaryLabel: secondaryLabel.slice(0, 24),
    secondaryValue: Math.max(0, Math.round(secondaryValue)),
    aiEnabled,
    ...(typeof ballDocked === 'boolean' ? { ballDocked } : {}),
  };
  return result;
}

export function parseHapticPattern(value: unknown): number | readonly number[] | null {
  if (isFiniteNumber(value)) {
    const ms = Math.max(0, Math.min(200, Math.round(value)));
    return ms;
  }
  if (Array.isArray(value) && value.length > 0 && value.length <= 8) {
    const pattern: number[] = [];
    for (const item of value) {
      if (!isFiniteNumber(item)) {
        return null;
      }
      pattern.push(Math.max(0, Math.min(200, Math.round(item))));
    }
    return pattern;
  }
  return null;
}

export function parseRemoteCommand(value: unknown): RemoteCommand | null {
  if (!isRecord(value) || typeof value.kind !== 'string') {
    return null;
  }

  switch (value.kind) {
    case 'tetris-press':
    case 'tetris-release': {
      if (typeof value.action !== 'string' || !VALID_GAME_ACTIONS.has(value.action)) {
        return null;
      }
      return {
        kind: value.kind,
        action: value.action as GameAction,
      };
    }
    case 'snake-dir': {
      if (typeof value.direction !== 'string' || !VALID_SNAKE_DIRECTIONS.has(value.direction)) {
        return null;
      }
      return {
        kind: 'snake-dir',
        direction: value.direction as SnakeDirection,
      };
    }
    case 'breakout-axis': {
      if (value.axis !== -1 && value.axis !== 0 && value.axis !== 1) {
        return null;
      }
      return {
        kind: 'breakout-axis',
        axis: value.axis,
      };
    }
    case 'breakout-paddle': {
      if (!isFiniteNumber(value.normX)) {
        return null;
      }
      return {
        kind: 'breakout-paddle',
        normX: Math.max(0, Math.min(1, value.normX)),
      };
    }
    case 'breakout-launch': {
      return { kind: 'breakout-launch' };
    }
    case 'system': {
      if (typeof value.action !== 'string' || !VALID_SYSTEM_ACTIONS.has(value.action)) {
        return null;
      }
      return {
        kind: 'system',
        action: value.action as RemoteSystemAction,
      };
    }
    case 'select-game': {
      if (!isGameId(value.gameId)) {
        return null;
      }
      return {
        kind: 'select-game',
        gameId: value.gameId,
      };
    }
    default:
      return null;
  }
}

export function parseRemoteClientMessage(raw: string): RemoteClientMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    return null;
  }

  if (parsed.type === 'state') {
    const state = parseRemoteHostState(parsed.state);
    return state ? { type: 'state', state } : null;
  }
  if (parsed.type === 'haptic') {
    const pattern = parseHapticPattern(parsed.pattern);
    return pattern !== null ? { type: 'haptic', pattern } : null;
  }
  if (parsed.type === 'command') {
    const command = parseRemoteCommand(parsed.command);
    return command ? { type: 'command', command } : null;
  }
  return null;
}

export function parseRemoteServerMessage(raw: string): RemoteServerMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    return null;
  }

  if (parsed.type === 'welcome') {
    const room = normalizeRoomCode(typeof parsed.room === 'string' ? parsed.room : null);
    const role = parseRemoteRole(typeof parsed.role === 'string' ? parsed.role : null);
    if (
      !room ||
      !role ||
      typeof parsed.hostConnected !== 'boolean' ||
      !isFiniteNumber(parsed.controllerCount)
    ) {
      return null;
    }
    const state = parsed.state === null ? null : parseRemoteHostState(parsed.state);
    if (parsed.state !== null && !state) {
      return null;
    }
    return {
      type: 'welcome',
      room,
      role,
      hostConnected: parsed.hostConnected,
      controllerCount: Math.max(0, Math.round(parsed.controllerCount)),
      state,
    };
  }

  if (parsed.type === 'peer-status') {
    if (typeof parsed.hostConnected !== 'boolean' || !isFiniteNumber(parsed.controllerCount)) {
      return null;
    }
    return {
      type: 'peer-status',
      hostConnected: parsed.hostConnected,
      controllerCount: Math.max(0, Math.round(parsed.controllerCount)),
    };
  }

  if (parsed.type === 'state') {
    const state = parseRemoteHostState(parsed.state);
    return state ? { type: 'state', state } : null;
  }

  if (parsed.type === 'command') {
    const command = parseRemoteCommand(parsed.command);
    if (!command || typeof parsed.fromId !== 'string') {
      return null;
    }
    return {
      type: 'command',
      command,
      fromId: parsed.fromId,
    };
  }

  if (parsed.type === 'haptic') {
    const pattern = parseHapticPattern(parsed.pattern);
    return pattern !== null ? { type: 'haptic', pattern } : null;
  }

  if (parsed.type === 'error') {
    if (typeof parsed.code !== 'string' || typeof parsed.message !== 'string') {
      return null;
    }
    return {
      type: 'error',
      code: parsed.code,
      message: parsed.message,
    };
  }

  return null;
}

export function buildRemoteControllerUrl(origin: string, roomCode: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/#/remote/${roomCode}`;
}

export function parseRemoteHash(hash: string): string | null {
  const trimmed = hash.replace(/^#\/?/, '').trim();
  const match = /^remote\/([A-Za-z0-9_-]{4,8})$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  return normalizeRoomCode(match[1]);
}
