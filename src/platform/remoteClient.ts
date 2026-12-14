import {
  buildRemoteControllerUrl,
  generateRoomCode,
  normalizeRoomCode,
  parseRemoteServerMessage,
  type RemoteClientMessage,
  type RemoteCommand,
  type RemoteHostPhase,
  type RemoteHostState,
  type RemoteServerInfo,
} from './remoteProtocol';
import type { GamePhase } from '../engine/types';

export type RemoteConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export interface RemoteHostSnapshot {
  readonly status: RemoteConnectionStatus;
  readonly roomCode: string;
  readonly controllerCount: number;
  readonly lanAddresses: readonly string[];
  readonly selectedHost: string | null;
  readonly connectUrl: string;
  readonly isLocalhostFallback: boolean;
  readonly error: string | null;
}

export interface RemoteControllerSnapshot {
  readonly status: RemoteConnectionStatus;
  readonly roomCode: string;
  readonly hostConnected: boolean;
  readonly controllerCount: number;
  readonly hostState: RemoteHostState | null;
  readonly error: string | null;
}

const ROOM_STORAGE_KEY = 'arcade:remote-room-code';
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 3500;

export function mapGamePhaseToRemote(kind: GamePhase['kind']): RemoteHostPhase {
  if (kind === 'gameover') {
    return 'gameOver';
  }
  if (kind === 'confirm_restart') {
    return 'paused';
  }
  return kind;
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

function buildWsUrl(roomCode: string, role: 'host' | 'controller'): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;
  return `${protocol}//${host}/api/remote/ws?role=${role}&room=${encodeURIComponent(roomCode)}`;
}

function loadOrCreateRoomCode(): string {
  try {
    const stored = normalizeRoomCode(window.sessionStorage.getItem(ROOM_STORAGE_KEY));
    if (stored) {
      return stored;
    }
    const fresh = generateRoomCode(4);
    window.sessionStorage.setItem(ROOM_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return generateRoomCode(4);
  }
}

function saveRoomCode(code: string): void {
  try {
    window.sessionStorage.setItem(ROOM_STORAGE_KEY, code);
  } catch {
    // ignore storage errors
  }
}

export function resolveConnectUrl(
  roomCode: string,
  selectedHost: string | null,
  serverPort: number | null,
): { readonly connectUrl: string; readonly isLocalhostFallback: boolean } {
  if (typeof window === 'undefined') {
    return {
      connectUrl: buildRemoteControllerUrl('http://localhost:5173', roomCode),
      isLocalhostFallback: true,
    };
  }

  const { protocol, hostname, port, origin } = window.location;
  if (!isLoopbackHost(hostname)) {
    return {
      connectUrl: buildRemoteControllerUrl(origin, roomCode),
      isLocalhostFallback: false,
    };
  }

  if (selectedHost) {
    const effectivePort = port || (serverPort ? String(serverPort) : '');
    const hostWithPort = effectivePort ? `${selectedHost}:${effectivePort}` : selectedHost;
    return {
      connectUrl: buildRemoteControllerUrl(`${protocol}//${hostWithPort}`, roomCode),
      isLocalhostFallback: false,
    };
  }

  return {
    connectUrl: buildRemoteControllerUrl(origin, roomCode),
    isLocalhostFallback: true,
  };
}

function areStatesEqual(a: RemoteHostState | null, b: RemoteHostState): boolean {
  if (!a) {
    return false;
  }
  return (
    a.view === b.view &&
    a.phase === b.phase &&
    a.score === b.score &&
    a.level === b.level &&
    a.secondaryLabel === b.secondaryLabel &&
    a.secondaryValue === b.secondaryValue &&
    a.aiEnabled === b.aiEnabled &&
    a.ballDocked === b.ballDocked
  );
}

export class RemoteHostManager {
  private readonly snapshotListeners = new Set<(snapshot: RemoteHostSnapshot) => void>();
  private readonly commandListeners = new Set<(command: RemoteCommand) => void>();
  private readonly disconnectListeners = new Set<() => void>();

  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectDelayMs = RECONNECT_BASE_MS;
  private active = false;
  private disposed = false;

  private status: RemoteConnectionStatus = 'idle';
  private roomCode: string = loadOrCreateRoomCode();
  private controllerCount = 0;
  private lanAddresses: readonly string[] = [];
  private selectedHost: string | null = null;
  private serverPort: number | null = null;
  private error: string | null = null;
  private lastState: RemoteHostState | null = null;

  getSnapshot(): RemoteHostSnapshot {
    const { connectUrl, isLocalhostFallback } = resolveConnectUrl(
      this.roomCode,
      this.selectedHost,
      this.serverPort,
    );
    return {
      status: this.status,
      roomCode: this.roomCode,
      controllerCount: this.controllerCount,
      lanAddresses: this.lanAddresses,
      selectedHost: this.selectedHost,
      connectUrl,
      isLocalhostFallback,
      error: this.error,
    };
  }

  subscribe(listener: (snapshot: RemoteHostSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  }

  onCommand(listener: (command: RemoteCommand) => void): () => void {
    this.commandListeners.add(listener);
    return () => {
      this.commandListeners.delete(listener);
    };
  }

  onAllControllersDisconnected(listener: () => void): () => void {
    this.disconnectListeners.add(listener);
    return () => {
      this.disconnectListeners.delete(listener);
    };
  }

  async refreshNetworkInfo(): Promise<void> {
    try {
      const response = await fetch('/api/remote/info', { cache: 'no-store' });
      if (!response.ok) {
        return;
      }
      const data = (await response.json()) as Partial<RemoteServerInfo>;
      if (Array.isArray(data.lanAddresses)) {
        const valid = data.lanAddresses.filter((item): item is string => typeof item === 'string');
        this.lanAddresses = valid;
        if (!this.selectedHost || !valid.includes(this.selectedHost)) {
          this.selectedHost =
            typeof data.preferredHost === 'string' && valid.includes(data.preferredHost)
              ? data.preferredHost
              : (valid[0] ?? null);
        }
      }
      if (typeof data.port === 'number' && Number.isInteger(data.port)) {
        this.serverPort = data.port;
      }
      this.emitSnapshot();
    } catch {
      // ignore info fetch failures when offline
    }
  }

  setSelectedHost(host: string): void {
    if (!this.lanAddresses.includes(host)) {
      return;
    }
    this.selectedHost = host;
    this.emitSnapshot();
  }

  connect(): void {
    this.disposed = false;
    this.active = true;
    void this.refreshNetworkInfo();
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.openSocket();
  }

  disconnect(): void {
    this.active = false;
    this.clearReconnectTimer();
    const prevCount = this.controllerCount;
    this.controllerCount = 0;
    if (prevCount > 0) {
      this.notifyAllControllersDisconnected();
    }
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.onmessage = null;
      this.socket.close(1000, 'Disconnected');
      this.socket = null;
    }
    this.status = 'idle';
    this.emitSnapshot();
  }

  regenerateRoom(): void {
    if (this.disposed) {
      return;
    }
    this.clearReconnectTimer();
    const prevCount = this.controllerCount;
    this.controllerCount = 0;
    if (prevCount > 0) {
      this.notifyAllControllersDisconnected();
    }

    let nextCode = generateRoomCode(4);
    if (nextCode === this.roomCode) {
      nextCode = generateRoomCode(4);
    }
    this.roomCode = nextCode;
    saveRoomCode(nextCode);

    if (this.socket) {
      const oldSocket = this.socket;
      this.socket = null;
      oldSocket.onclose = null;
      oldSocket.onerror = null;
      oldSocket.onmessage = null;
      oldSocket.close(1000, 'Room rotated');
    }

    this.error = null;
    this.emitSnapshot();
    if (this.active) {
      this.openSocket();
    }
  }

  publishState(state: RemoteHostState): void {
    if (areStatesEqual(this.lastState, state)) {
      return;
    }
    this.lastState = state;
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.send({ type: 'state', state });
    }
  }

  sendHaptic(pattern: number | readonly number[]): void {
    if (this.controllerCount <= 0) {
      return;
    }
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.send({ type: 'haptic', pattern });
    }
  }

  dispose(): void {
    this.disposed = true;
    this.active = false;
    this.clearReconnectTimer();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.onmessage = null;
      this.socket.close(1000, 'Disposed');
      this.socket = null;
    }
    this.snapshotListeners.clear();
    this.commandListeners.clear();
    this.disconnectListeners.clear();
  }

  private openSocket(): void {
    this.clearReconnectTimer();
    this.status = this.status === 'idle' ? 'connecting' : 'reconnecting';
    this.error = null;
    this.emitSnapshot();

    let ws: WebSocket;
    try {
      ws = new WebSocket(buildWsUrl(this.roomCode, 'host'));
    } catch {
      this.status = 'error';
      this.error = 'Não foi possível iniciar a conexão local.';
      this.emitSnapshot();
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      if (this.socket !== ws) {
        return;
      }
      this.reconnectDelayMs = RECONNECT_BASE_MS;
      this.status = 'connected';
      this.error = null;
      this.emitSnapshot();
      if (this.lastState) {
        this.send({ type: 'state', state: this.lastState });
      }
    };

    ws.onmessage = (event) => {
      if (this.socket !== ws || typeof event.data !== 'string') {
        return;
      }
      const message = parseRemoteServerMessage(event.data);
      if (!message) {
        return;
      }

      if (message.type === 'welcome' || message.type === 'peer-status') {
        const prevCount = this.controllerCount;
        this.controllerCount = message.controllerCount;
        if (prevCount > 0 && this.controllerCount === 0) {
          this.notifyAllControllersDisconnected();
        }
        this.emitSnapshot();
      } else if (message.type === 'command') {
        for (const listener of this.commandListeners) {
          listener(message.command);
        }
      } else if (message.type === 'error') {
        this.error = message.message;
        this.emitSnapshot();
      }
    };

    ws.onerror = () => {
      if (this.socket !== ws) {
        return;
      }
      this.error = 'Conexão com o servidor local instável.';
      this.emitSnapshot();
    };

    ws.onclose = () => {
      if (this.socket !== ws) {
        return;
      }
      this.socket = null;
      const prevCount = this.controllerCount;
      this.controllerCount = 0;
      if (prevCount > 0) {
        this.notifyAllControllersDisconnected();
      }
      if (!this.active || this.disposed) {
        this.status = 'idle';
        this.emitSnapshot();
        return;
      }
      this.status = 'reconnecting';
      this.emitSnapshot();
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(RECONNECT_MAX_MS, Math.round(delay * 1.6));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.active && !this.disposed) {
        this.openSocket();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private send(message: RemoteClientMessage): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private notifyAllControllersDisconnected(): void {
    for (const listener of this.disconnectListeners) {
      listener();
    }
  }

  private emitSnapshot(): void {
    const snap = this.getSnapshot();
    for (const listener of this.snapshotListeners) {
      listener(snap);
    }
  }
}

export class RemoteControllerClient {
  private readonly snapshotListeners = new Set<(snapshot: RemoteControllerSnapshot) => void>();
  private readonly hapticListeners = new Set<(pattern: number | readonly number[]) => void>();

  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectDelayMs = RECONNECT_BASE_MS;
  private disposed = false;

  private readonly roomCode: string;
  private status: RemoteConnectionStatus = 'connecting';
  private hostConnected = false;
  private controllerCount = 0;
  private hostState: RemoteHostState | null = null;
  private error: string | null = null;

  constructor(roomCode: string) {
    this.roomCode = roomCode;
  }

  getSnapshot(): RemoteControllerSnapshot {
    return {
      status: this.status,
      roomCode: this.roomCode,
      hostConnected: this.hostConnected,
      controllerCount: this.controllerCount,
      hostState: this.hostState,
      error: this.error,
    };
  }

  subscribe(listener: (snapshot: RemoteControllerSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  }

  onHaptic(listener: (pattern: number | readonly number[]) => void): () => void {
    this.hapticListeners.add(listener);
    return () => {
      this.hapticListeners.delete(listener);
    };
  }

  connect(): void {
    this.disposed = false;
    if (
      this.socket &&
      (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.openSocket();
  }

  disconnect(): void {
    this.disposed = true;
    this.clearReconnectTimer();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.onmessage = null;
      this.socket.close(1000, 'Disconnected');
      this.socket = null;
    }
    this.hostConnected = false;
    this.status = 'idle';
    this.emitSnapshot();
  }

  sendCommand(command: RemoteCommand): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    const payload: RemoteClientMessage = { type: 'command', command };
    this.socket.send(JSON.stringify(payload));
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.clearReconnectTimer();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.onmessage = null;
      this.socket.close(1000, 'Disposed');
      this.socket = null;
    }
    this.snapshotListeners.clear();
    this.hapticListeners.clear();
  }

  private openSocket(): void {
    this.clearReconnectTimer();
    this.status = this.status === 'connected' ? 'reconnecting' : 'connecting';
    this.emitSnapshot();

    let ws: WebSocket;
    try {
      ws = new WebSocket(buildWsUrl(this.roomCode, 'controller'));
    } catch {
      this.status = 'error';
      this.error = 'Não foi possível conectar ao computador.';
      this.emitSnapshot();
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      if (this.socket !== ws) {
        return;
      }
      this.reconnectDelayMs = RECONNECT_BASE_MS;
      this.status = 'connected';
      this.error = null;
      this.emitSnapshot();
    };

    ws.onmessage = (event) => {
      if (this.socket !== ws || typeof event.data !== 'string') {
        return;
      }
      const message = parseRemoteServerMessage(event.data);
      if (!message) {
        return;
      }

      if (message.type === 'welcome') {
        this.hostConnected = message.hostConnected;
        this.controllerCount = message.controllerCount;
        if (message.state) {
          this.hostState = message.state;
        }
        this.emitSnapshot();
      } else if (message.type === 'peer-status') {
        this.hostConnected = message.hostConnected;
        this.controllerCount = message.controllerCount;
        this.emitSnapshot();
      } else if (message.type === 'state') {
        this.hostState = message.state;
        this.emitSnapshot();
      } else if (message.type === 'haptic') {
        for (const listener of this.hapticListeners) {
          listener(message.pattern);
        }
      } else if (message.type === 'error') {
        this.error = message.message;
        this.emitSnapshot();
      }
    };

    ws.onerror = () => {
      if (this.socket !== ws) {
        return;
      }
      this.error = 'Conexão instável com o computador.';
      this.emitSnapshot();
    };

    ws.onclose = (event) => {
      if (this.socket !== ws) {
        return;
      }
      this.socket = null;
      this.hostConnected = false;
      if (this.disposed) {
        return;
      }
      if (event.code === 4002) {
        this.status = 'error';
        this.error = 'A sala já atingiu o limite de controles.';
        this.emitSnapshot();
        return;
      }
      this.status = 'reconnecting';
      this.emitSnapshot();
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(RECONNECT_MAX_MS, Math.round(delay * 1.6));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed) {
        this.openSocket();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private emitSnapshot(): void {
    const snap = this.getSnapshot();
    for (const listener of this.snapshotListeners) {
      listener(snap);
    }
  }
}
