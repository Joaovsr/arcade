import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  createRemoteRelay,
  type RemotePeerSocket,
  type RemoteRelayController,
} from '../remoteRelay';
import {
  buildRemoteControllerUrl,
  normalizeRoomCode,
  parseRemoteClientMessage,
  parseRemoteHash,
  parseRemoteServerMessage,
  type RemoteHostState,
  type RemoteServerMessage,
} from '../../src/platform/remoteProtocol';

class FakePeerSocket extends EventEmitter implements RemotePeerSocket {
  readyState: number = WebSocket.OPEN;
  readonly sent: RemoteServerMessage[] = [];
  closeCode: number | null = null;

  send(data: string): void {
    const parsed = parseRemoteServerMessage(data);
    if (!parsed) {
      throw new Error(`Invalid server message emitted: ${data}`);
    }
    this.sent.push(parsed);
  }

  close(code = 1000): void {
    if (this.readyState === WebSocket.CLOSED) {
      return;
    }
    this.closeCode = code;
    this.readyState = WebSocket.CLOSED;
    this.emit('close');
  }

  ping(): void {
    this.emit('pong');
  }

  terminate(): void {
    this.close(1006);
  }

  receiveClient(payload: unknown): void {
    this.emit('message', JSON.stringify(payload));
  }
}

describe('remoteProtocol', () => {
  it('normalizes room codes and parses remote hashes', () => {
    expect(normalizeRoomCode(' k7m4 ')).toBe('K7M4');
    expect(normalizeRoomCode('0O1I')).toBeNull();
    expect(normalizeRoomCode('AB')).toBeNull();
    expect(parseRemoteHash('#/remote/k7m4')).toBe('K7M4');
    expect(parseRemoteHash('#/tetris')).toBeNull();
    expect(buildRemoteControllerUrl('http://192.168.1.10:5173/', 'K7M4')).toBe(
      'http://192.168.1.10:5173/#/remote/K7M4',
    );
  });

  it('validates client commands and clamps normalized paddle coordinates', () => {
    const clamped = parseRemoteClientMessage(
      JSON.stringify({ type: 'command', command: { kind: 'breakout-paddle', normX: 1.8 } }),
    );
    expect(clamped).toEqual({
      type: 'command',
      command: { kind: 'breakout-paddle', normX: 1 },
    });

    const invalid = parseRemoteClientMessage(
      JSON.stringify({ type: 'command', command: { kind: 'tetris-press', action: 'fly' } }),
    );
    expect(invalid).toBeNull();
  });
});

describe('createRemoteRelay', () => {
  let relay: RemoteRelayController | null = null;

  afterEach(() => {
    relay?.close();
    relay = null;
  });

  it('relays host state, controller commands, haptics, and disconnect status', () => {
    relay = createRemoteRelay();
    const host = new FakePeerSocket();
    const controller = new FakePeerSocket();

    relay.connectPeer(host, 'K7M4', 'host');
    expect(host.sent[0]).toEqual({
      type: 'welcome',
      room: 'K7M4',
      role: 'host',
      hostConnected: true,
      controllerCount: 0,
      state: null,
    });

    const state: RemoteHostState = {
      view: 'tetris',
      phase: 'playing',
      score: 1200,
      level: 3,
      secondaryLabel: 'Lin',
      secondaryValue: 8,
      aiEnabled: false,
    };
    host.receiveClient({ type: 'state', state });

    relay.connectPeer(controller, 'K7M4', 'controller');
    expect(controller.sent[0]).toEqual({
      type: 'welcome',
      room: 'K7M4',
      role: 'controller',
      hostConnected: true,
      controllerCount: 1,
      state,
    });
    expect(host.sent.at(-1)).toEqual({
      type: 'peer-status',
      hostConnected: true,
      controllerCount: 1,
    });

    controller.receiveClient({
      type: 'command',
      command: { kind: 'tetris-press', action: 'hardDrop' },
    });
    const lastHostMsg = host.sent.at(-1);
    expect(lastHostMsg?.type).toBe('command');
    if (lastHostMsg?.type === 'command') {
      expect(lastHostMsg.command).toEqual({ kind: 'tetris-press', action: 'hardDrop' });
    }

    host.receiveClient({ type: 'haptic', pattern: [18, 28, 28] });
    expect(controller.sent.at(-1)).toEqual({
      type: 'haptic',
      pattern: [18, 28, 28],
    });

    controller.close();
    expect(host.sent.at(-1)).toEqual({
      type: 'peer-status',
      hostConnected: true,
      controllerCount: 0,
    });
    expect(relay.getRoomStats('K7M4')).toEqual({
      hostConnected: true,
      controllerCount: 0,
    });
  });

  it('enforces max 4 controllers per room and ignores invalid commands', () => {
    relay = createRemoteRelay();
    const host = new FakePeerSocket();
    relay.connectPeer(host, 'R8P2', 'host');

    const controllers = [1, 2, 3, 4].map(() => new FakePeerSocket());
    for (const c of controllers) {
      relay.connectPeer(c, 'R8P2', 'controller');
    }
    expect(relay.getRoomStats('R8P2')?.controllerCount).toBe(4);

    const overflow = new FakePeerSocket();
    relay.connectPeer(overflow, 'R8P2', 'controller');
    expect(overflow.closeCode).toBe(4002);
    expect(overflow.sent[0]).toEqual({
      type: 'error',
      code: 'room_full',
      message: 'Limite de controles conectados nesta sala atingido.',
    });

    const beforeCount = host.sent.length;
    controllers[0]!.receiveClient({
      type: 'command',
      command: { kind: 'unknown-action' },
    });
    expect(host.sent.length).toBe(beforeCount);
  });
});
