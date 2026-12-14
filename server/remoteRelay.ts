import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import type { Duplex } from 'node:stream';
import type { Connect, Plugin } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  normalizeRoomCode,
  parseRemoteClientMessage,
  parseRemoteRole,
  type RemoteHostState,
  type RemoteRole,
  type RemoteServerInfo,
  type RemoteServerMessage,
} from '../src/platform/remoteProtocol';

const REMOTE_WS_PATH = '/api/remote/ws';
const REMOTE_INFO_PATH = '/api/remote/info';
const MAX_PAYLOAD_BYTES = 8 * 1024;
const HEARTBEAT_INTERVAL_MS = 15_000;
const ROOM_IDLE_TTL_MS = 10 * 60 * 1000;
const MAX_CONTROLLERS_PER_ROOM = 4;

interface AliveWebSocket extends RemotePeerSocket {
  isAlive?: boolean;
}

export interface RemotePeerSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  ping(): void;
  terminate(): void;
  on(event: 'message', listener: (data: string | Buffer | ArrayBuffer | Buffer[]) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  on(event: 'pong', listener: () => void): unknown;
}

interface RemoteRoom {
  readonly code: string;
  host: AliveWebSocket | null;
  readonly controllers: Map<string, AliveWebSocket>;
  lastState: RemoteHostState | null;
  lastActivityMs: number;
}

interface HttpUpgradeEmitter {
  on(
    event: 'upgrade',
    listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
  ): unknown;
  on(event: 'close', listener: () => void): unknown;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function sendWsMessage(socket: RemotePeerSocket | null, message: RemoteServerMessage): void {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return;
  }
  socket.send(JSON.stringify(message));
}

function scoreLanCandidate(ifaceName: string, address: string): number {
  const lower = ifaceName.toLowerCase();
  let score = 0;

  if (address.startsWith('192.168.')) {
    score += 100;
  } else if (address.startsWith('10.')) {
    score += 80;
  } else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(address)) {
    score += 70;
  } else if (address.startsWith('169.254.')) {
    score -= 100;
  }

  if (
    lower === 'en0' ||
    lower.startsWith('wlan') ||
    lower.startsWith('wi-fi') ||
    lower.startsWith('wifi')
  ) {
    score += 50;
  } else if (lower.startsWith('en') || lower.startsWith('eth')) {
    score += 25;
  }

  if (
    lower.includes('utun') ||
    lower.includes('awdl') ||
    lower.includes('llw') ||
    lower.includes('bridge') ||
    lower.includes('docker') ||
    lower.includes('veth') ||
    lower.includes('vmnet') ||
    lower.includes('tailscale')
  ) {
    score -= 60;
  }

  return score;
}

export function detectLanIpv4Addresses(): readonly string[] {
  const interfaces = os.networkInterfaces();
  const candidates: { address: string; score: number }[] = [];
  const seen = new Set<string>();

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) {
      continue;
    }
    for (const entry of entries) {
      const family = typeof entry.family === 'string' ? entry.family : String(entry.family);
      if (family !== 'IPv4' || entry.internal) {
        continue;
      }
      if (entry.address.startsWith('169.254.') || seen.has(entry.address)) {
        continue;
      }
      seen.add(entry.address);
      candidates.push({
        address: entry.address,
        score: scoreLanCandidate(name, entry.address),
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.map((item) => item.address);
}

function extractPortFromHostHeader(hostHeader: string | undefined): number | null {
  if (!hostHeader) {
    return null;
  }
  const match = /:(\d+)$/.exec(hostHeader.trim());
  if (!match) {
    return null;
  }
  const port = Number(match[1]);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
}

export interface RemoteRelayController {
  readonly attachToHttpServer: (httpServer: HttpUpgradeEmitter) => void;
  readonly attachMiddleware: (middlewares: Connect.Server) => void;
  readonly connectPeer: (socket: RemotePeerSocket, roomCode: string, role: RemoteRole) => void;
  readonly getRoomStats: (code: string) => { hostConnected: boolean; controllerCount: number } | null;
  readonly close: () => void;
}

export function createRemoteRelay(): RemoteRelayController {
  const rooms = new Map<string, RemoteRoom>();
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES,
  });

  let controllerSeq = 1;
  let closed = false;

  const getOrCreateRoom = (code: string): RemoteRoom => {
    const existing = rooms.get(code);
    if (existing) {
      existing.lastActivityMs = Date.now();
      return existing;
    }
    const created: RemoteRoom = {
      code,
      host: null,
      controllers: new Map(),
      lastState: null,
      lastActivityMs: Date.now(),
    };
    rooms.set(code, created);
    return created;
  };

  const broadcastPeerStatus = (room: RemoteRoom): void => {
    const statusMessage: RemoteServerMessage = {
      type: 'peer-status',
      hostConnected: room.host !== null && room.host.readyState === WebSocket.OPEN,
      controllerCount: room.controllers.size,
    };
    sendWsMessage(room.host, statusMessage);
    for (const controller of room.controllers.values()) {
      sendWsMessage(controller, statusMessage);
    }
  };

  const handleConnection = (
    ws: AliveWebSocket,
    roomCode: string,
    role: RemoteRole,
  ): void => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    const room = getOrCreateRoom(roomCode);

    if (role === 'host') {
      if (room.host && room.host !== ws) {
        sendWsMessage(room.host, {
          type: 'error',
          code: 'host_replaced',
          message: 'Outra janela assumiu esta sala.',
        });
        room.host.close(4001, 'Host replaced');
      }
      room.host = ws;
      room.lastActivityMs = Date.now();

      sendWsMessage(ws, {
        type: 'welcome',
        room: room.code,
        role: 'host',
        hostConnected: true,
        controllerCount: room.controllers.size,
        state: room.lastState,
      });
      broadcastPeerStatus(room);

      ws.on('message', (data) => {
        room.lastActivityMs = Date.now();
        const text = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
        const message = parseRemoteClientMessage(text);
        if (!message) {
          return;
        }
        if (message.type === 'state') {
          room.lastState = message.state;
          const out: RemoteServerMessage = { type: 'state', state: message.state };
          for (const controller of room.controllers.values()) {
            sendWsMessage(controller, out);
          }
        } else if (message.type === 'haptic') {
          const out: RemoteServerMessage = { type: 'haptic', pattern: message.pattern };
          for (const controller of room.controllers.values()) {
            sendWsMessage(controller, out);
          }
        }
      });

      ws.on('close', () => {
        if (room.host === ws) {
          room.host = null;
          room.lastActivityMs = Date.now();
          broadcastPeerStatus(room);
        }
      });
      return;
    }

    if (room.controllers.size >= MAX_CONTROLLERS_PER_ROOM) {
      sendWsMessage(ws, {
        type: 'error',
        code: 'room_full',
        message: 'Limite de controles conectados nesta sala atingido.',
      });
      ws.close(4002, 'Room full');
      return;
    }

    const controllerId = `c-${controllerSeq}`;
    controllerSeq += 1;
    room.controllers.set(controllerId, ws);
    room.lastActivityMs = Date.now();

    sendWsMessage(ws, {
      type: 'welcome',
      room: room.code,
      role: 'controller',
      hostConnected: room.host !== null && room.host.readyState === WebSocket.OPEN,
      controllerCount: room.controllers.size,
      state: room.lastState,
    });
    broadcastPeerStatus(room);

    ws.on('message', (data) => {
      room.lastActivityMs = Date.now();
      const text = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
      const message = parseRemoteClientMessage(text);
      if (!message || message.type !== 'command') {
        return;
      }
      sendWsMessage(room.host, {
        type: 'command',
        command: message.command,
        fromId: controllerId,
      });
    });

    ws.on('close', () => {
      if (room.controllers.delete(controllerId)) {
        room.lastActivityMs = Date.now();
        broadcastPeerStatus(room);
      }
    });
  };

  const heartbeatTimer = setInterval(() => {
    const now = Date.now();
    for (const client of wss.clients) {
      const aliveClient = client as AliveWebSocket;
      if (aliveClient.isAlive === false) {
        aliveClient.terminate();
        continue;
      }
      aliveClient.isAlive = false;
      aliveClient.ping();
    }
    for (const [code, room] of rooms.entries()) {
      const empty = room.host === null && room.controllers.size === 0;
      if (empty && now - room.lastActivityMs > ROOM_IDLE_TTL_MS) {
        rooms.delete(code);
      }
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref?.();

  const attachToHttpServer = (httpServer: HttpUpgradeEmitter): void => {
    httpServer.on('upgrade', (req, socket, head) => {
      if (closed) {
        return;
      }
      const rawUrl = req.url ?? '';
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl, 'http://localhost');
      } catch {
        return;
      }

      if (parsedUrl.pathname !== REMOTE_WS_PATH) {
        return;
      }

      const roomCode = normalizeRoomCode(parsedUrl.searchParams.get('room'));
      const role = parseRemoteRole(parsedUrl.searchParams.get('role'));
      if (!roomCode || !role) {
        socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        handleConnection(ws as AliveWebSocket, roomCode, role);
      });
    });

    httpServer.on('close', () => {
      close();
    });
  };

  const attachMiddleware = (middlewares: Connect.Server): void => {
    middlewares.use((req, res, next) => {
      const rawUrl = req.url ?? '';
      const pathname = new URL(rawUrl, 'http://localhost').pathname;

      if (pathname === REMOTE_INFO_PATH) {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'Método não permitido' });
          return;
        }
        const lanAddresses = detectLanIpv4Addresses();
        const info: RemoteServerInfo = {
          lanAddresses,
          preferredHost: lanAddresses[0] ?? null,
          port: extractPortFromHostHeader(req.headers.host),
        };
        sendJson(res, 200, info);
        return;
      }

      next();
    });
  };

  const getRoomStats = (
    code: string,
  ): { hostConnected: boolean; controllerCount: number } | null => {
    const normalized = normalizeRoomCode(code);
    if (!normalized) {
      return null;
    }
    const room = rooms.get(normalized);
    if (!room) {
      return null;
    }
    return {
      hostConnected: room.host !== null && room.host.readyState === WebSocket.OPEN,
      controllerCount: room.controllers.size,
    };
  };

  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    clearInterval(heartbeatTimer);
    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down');
    }
    wss.close();
    rooms.clear();
  };

  return {
    attachToHttpServer,
    attachMiddleware,
    connectPeer: handleConnection,
    getRoomStats,
    close,
  };
}

export function createRemoteRelayPlugin(): Plugin {
  return {
    name: 'arcade-remote-relay',
    configureServer(server) {
      const relay = createRemoteRelay();
      relay.attachMiddleware(server.middlewares);
      if (server.httpServer) {
        relay.attachToHttpServer(server.httpServer);
      }
    },
    configurePreviewServer(server) {
      const relay = createRemoteRelay();
      relay.attachMiddleware(server.middlewares);
      if (server.httpServer) {
        relay.attachToHttpServer(server.httpServer);
      }
    },
  };
}
