import Peer, { type DataConnection } from 'peerjs';

export type PhoneConnectionStatus = 'DISCONNECTED' | 'WAITING' | 'CONNECTED';

export interface PhoneControlPacket {
  /** Analog steering: -1 (full left) .. 0 (center) .. +1 (full right) */
  steer: number;
  /** Accelerator pedal: 0..1 */
  throttle: number;
  /** Brake / reverse pedal: 0..1 */
  brake: number;
  /** Handbrake state */
  handbrake: boolean;
}

export interface PhoneTelemetryPacket {
  speed: number;
  rpm: number;
  maxRpm: number;
  gear: string;
  isDrifting: boolean;
  driftAngle: number;
  vehicleName: string;
}

export interface PhoneHostCallbacks {
  onStatusChange?: (status: PhoneConnectionStatus, roomCode: string, message?: string) => void;
  onInput?: (packet: Readonly<PhoneControlPacket>) => void;
}

export interface PhoneClientCallbacks {
  onStatusChange?: (status: PhoneConnectionStatus, message?: string) => void;
  onTelemetry?: (packet: Readonly<PhoneTelemetryPacket>) => void;
}

export const PEER_ID_PREFIX = 'drivevibe-';
const TELEMETRY_INTERVAL_MS = 40; // ~25 Hz smooth 2-way telemetry stream
const HOST_WATCHDOG_MS = 2800; // Auto-reset throttle/steer if phone packet stream stalls

export const ZERO_PHONE_CONTROL: Readonly<PhoneControlPacket> = {
  steer: 0,
  throttle: 0,
  brake: 0,
  handbrake: false,
};

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min <= 0 && max >= 0 ? 0 : min;
  return v < min ? min : v > max ? max : v;
}

export function generateRoomCode(): string {
  const num = 1000 + Math.floor(Math.random() * 9000);
  return String(num);
}

export function normalizeRoomCode(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  return digits;
}

export function toPeerId(roomCode: string): string {
  return `${PEER_ID_PREFIX}${normalizeRoomCode(roomCode)}`;
}

export function buildControllerUrl(roomCode: string): string {
  const clean = normalizeRoomCode(roomCode);
  return `${window.location.origin}?mode=controller&room=${clean}`;
}

function parseControlPacket(raw: unknown): PhoneControlPacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.steer !== 'number' &&
    typeof obj.throttle !== 'number' &&
    typeof obj.brake !== 'number'
  ) {
    return null;
  }
  return {
    steer: clamp(Number(obj.steer ?? 0), -1, 1),
    throttle: clamp(Number(obj.throttle ?? 0), 0, 1),
    brake: clamp(Number(obj.brake ?? 0), 0, 1),
    handbrake: Boolean(obj.handbrake),
  };
}

function parseTelemetryPacket(raw: unknown): PhoneTelemetryPacket | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.speed !== 'number' || typeof obj.rpm !== 'number') return null;
  return {
    speed: clamp(obj.speed, 0, 500),
    rpm: clamp(obj.rpm, 0, 25000),
    maxRpm: clamp(typeof obj.maxRpm === 'number' ? obj.maxRpm : 8000, 1000, 25000),
    gear: typeof obj.gear === 'string' ? obj.gear.slice(0, 2) : '1',
    isDrifting: Boolean(obj.isDrifting),
    driftAngle: clamp(typeof obj.driftAngle === 'number' ? obj.driftAngle : 0, -180, 180),
    vehicleName: typeof obj.vehicleName === 'string' ? obj.vehicleName.slice(0, 32) : '',
  };
}

/**
 * PC Host Controller (WebRTC via PeerJS):
 * - Claims `drivevibe-XXXX` room ID (auto-retries with a new 4-digit code on collision)
 * - Receives real-time analog steering/pedal packets from paired smartphone
 * - Auto-resets all inputs to zero immediately on disconnect or packet timeout (zero stuck throttle)
 * - Streams throttled (~25 Hz) 2-way vehicle telemetry back to the smartphone cockpit
 */
export class PhoneControllerHost {
  private readonly callbacks: PhoneHostCallbacks;
  private peer: Peer | null = null;
  private activeConn: DataConnection | null = null;
  private status: PhoneConnectionStatus = 'DISCONNECTED';
  private roomCode = '';
  private lastTelemetrySentAt = 0;
  private lastPacketAt = 0;
  private watchdogTimer: number | null = null;
  private retryCount = 0;
  private disposed = false;

  private readonly outgoingTelemetry: PhoneTelemetryPacket = {
    speed: 0,
    rpm: 0,
    maxRpm: 8000,
    gear: '1',
    isDrifting: false,
    driftAngle: 0,
    vehicleName: '',
  };

  constructor(callbacks: PhoneHostCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public getStatus(): PhoneConnectionStatus {
    return this.status;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public isActive(): boolean {
    return this.status !== 'DISCONNECTED';
  }

  public start(preferredCode?: string): string {
    if (this.disposed) return '';
    this.stop();

    const code = preferredCode ? normalizeRoomCode(preferredCode) : generateRoomCode();
    this.roomCode = code.length === 4 ? code : generateRoomCode();
    this.retryCount = 0;
    this.openPeerSession(this.roomCode);
    return this.roomCode;
  }

  public stop(): void {
    this.clearWatchdog();
    this.emitZeroInput();

    if (this.activeConn) {
      try {
        this.activeConn.close();
      } catch {
        // Ignore teardown errors
      }
      this.activeConn = null;
    }

    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore teardown errors
      }
      this.peer = null;
    }

    this.roomCode = '';
    this.setStatus('DISCONNECTED');
  }

  /** Streams vehicle telemetry back to the paired smartphone at ~25 Hz (no-op when disconnected). */
  public sendTelemetry(
    speed: number,
    rpm: number,
    maxRpm: number,
    gear: string,
    isDrifting: boolean,
    driftAngle: number,
    vehicleName: string,
  ): void {
    const conn = this.activeConn;
    if (!conn || !conn.open || this.status !== 'CONNECTED') return;

    const now = performance.now();
    if (now - this.lastTelemetrySentAt < TELEMETRY_INTERVAL_MS) return;
    this.lastTelemetrySentAt = now;

    this.outgoingTelemetry.speed = Math.round(speed);
    this.outgoingTelemetry.rpm = Math.round(rpm);
    this.outgoingTelemetry.maxRpm = Math.round(maxRpm);
    this.outgoingTelemetry.gear = gear;
    this.outgoingTelemetry.isDrifting = isDrifting;
    this.outgoingTelemetry.driftAngle = Math.round(driftAngle * 10) / 10;
    this.outgoingTelemetry.vehicleName = vehicleName;

    try {
      conn.send(this.outgoingTelemetry);
    } catch {
      // Connection teardown will trigger close handler & input reset
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stop();
  }

  private openPeerSession(code: string): void {
    this.setStatus('WAITING', `ROOM ${code}`);

    const peer = new Peer(toPeerId(code), {
      debug: 0,
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.peer !== peer || this.disposed) return;
      this.setStatus('WAITING', `READY · ${this.roomCode}`);
    });

    peer.on('connection', (conn) => {
      if (this.peer !== peer || this.disposed) {
        conn.close();
        return;
      }

      // Replace any previous stale smartphone session cleanly
      if (this.activeConn && this.activeConn !== conn) {
        this.emitZeroInput();
        try {
          this.activeConn.close();
        } catch {
          // Ignore
        }
      }

      this.activeConn = conn;
      this.lastPacketAt = performance.now();

      const markConnected = (): void => {
        if (this.activeConn !== conn || this.disposed) return;
        this.lastPacketAt = performance.now();
        this.startWatchdog();
        this.setStatus('CONNECTED', `PAIRED · ${this.roomCode}`);
      };

      if (conn.open) {
        markConnected();
      } else {
        conn.on('open', markConnected);
      }

      conn.on('data', (raw) => {
        if (this.activeConn !== conn || this.disposed) return;
        const packet = parseControlPacket(raw);
        if (packet) {
          this.lastPacketAt = performance.now();
          this.callbacks.onInput?.(packet);
        }
      });

      const handleDisconnect = (): void => {
        if (this.activeConn !== conn) return;
        this.activeConn = null;
        this.clearWatchdog();
        this.emitZeroInput();
        if (this.peer === peer && !this.disposed) {
          this.setStatus('WAITING', `WAITING · ${this.roomCode}`);
        }
      };

      conn.on('close', handleDisconnect);
      conn.on('error', handleDisconnect);
    });

    peer.on('disconnected', () => {
      if (this.peer !== peer || this.disposed) return;
      if (this.retryCount >= 4) {
        this.stop();
        this.setStatus('DISCONNECTED', 'SIGNALING DISCONNECTED');
        return;
      }
      this.retryCount++;
      window.setTimeout(() => {
        if (this.peer !== peer || this.disposed || peer.destroyed || !peer.disconnected) return;
        try {
          peer.reconnect();
        } catch {
          // Ignore reconnect failure
        }
      }, 600 * this.retryCount);
    });

    peer.on('error', (err) => {
      if (this.peer !== peer || this.disposed) return;
      const errType = (err as { type?: string })?.type ?? '';
      // Auto-regenerate fresh 4-digit room code if colliding on public PeerJS broker
      if (errType === 'unavailable-id' && this.retryCount < 4) {
        this.retryCount++;
        try {
          peer.destroy();
        } catch {
          // Ignore
        }
        this.peer = null;
        this.roomCode = generateRoomCode();
        this.openPeerSession(this.roomCode);
        return;
      }

      const fatal =
        errType === 'unavailable-id' ||
        errType === 'network' ||
        errType === 'server-error' ||
        errType === 'ssl-unavailable' ||
        errType === 'browser-incompatible';
      this.emitZeroInput();
      if (fatal) {
        this.stop();
        this.setStatus('DISCONNECTED', errType ? `ERROR: ${errType.toUpperCase()}` : 'CONNECTION ERROR');
        return;
      }
      if (!this.activeConn) {
        this.setStatus('WAITING', errType ? `SIGNALING: ${errType.toUpperCase()}` : 'RECONNECTING');
      }
    });
  }

  private startWatchdog(): void {
    this.clearWatchdog();
    this.watchdogTimer = window.setInterval(() => {
      if (!this.activeConn || !this.activeConn.open) {
        this.emitZeroInput();
        return;
      }
      if (performance.now() - this.lastPacketAt > HOST_WATCHDOG_MS) {
        this.emitZeroInput();
      }
    }, 500);
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null) {
      window.clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private emitZeroInput(): void {
    this.callbacks.onInput?.(ZERO_PHONE_CONTROL);
  }

  private setStatus(status: PhoneConnectionStatus, message?: string): void {
    this.status = status;
    this.callbacks.onStatusChange?.(status, this.roomCode, message);
  }
}

/**
 * Smartphone Client Controller (WebRTC via PeerJS):
 * - Connects to PC Host `drivevibe-XXXX` over low-latency WebRTC DataChannel
 * - Sends analog steering + multi-touch pedal states to PC
 * - Receives live 2-way Speed / Gear / RPM telemetry from PC
 */
export class PhoneControllerClient {
  private readonly callbacks: PhoneClientCallbacks;
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private status: PhoneConnectionStatus = 'DISCONNECTED';
  private disposed = false;

  constructor(callbacks: PhoneClientCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public getStatus(): PhoneConnectionStatus {
    return this.status;
  }

  public connect(roomCode: string): void {
    if (this.disposed) return;
    const clean = normalizeRoomCode(roomCode);
    if (clean.length !== 4) {
      this.setStatus('DISCONNECTED', 'กรุณากรอกรหัสห้อง 4 หลัก');
      return;
    }

    this.disconnect();
    this.setStatus('WAITING', `CONNECTING TO ROOM ${clean}...`);

    const peer = new Peer({
      debug: 0,
    });
    this.peer = peer;

    peer.on('open', () => {
      if (this.peer !== peer || this.disposed) return;
      const conn = peer.connect(toPeerId(clean), {
        reliable: false,
        serialization: 'json',
      });
      this.conn = conn;

      conn.on('open', () => {
        if (this.conn !== conn || this.disposed) return;
        this.setStatus('CONNECTED', `CONNECTED · ROOM ${clean}`);
      });

      conn.on('data', (raw) => {
        if (this.conn !== conn || this.disposed) return;
        const telemetry = parseTelemetryPacket(raw);
        if (telemetry) {
          this.callbacks.onTelemetry?.(telemetry);
        }
      });

      conn.on('close', () => {
        if (this.conn !== conn) return;
        this.disconnect();
        this.setStatus('DISCONNECTED', 'PC HOST DISCONNECTED');
      });

      conn.on('error', () => {
        if (this.conn !== conn) return;
        this.disconnect();
        this.setStatus('DISCONNECTED', 'CONNECTION LOST');
      });
    });

    peer.on('disconnected', () => {
      if (this.peer !== peer || this.disposed) return;
      this.disconnect();
      this.setStatus('DISCONNECTED', 'SIGNALING DISCONNECTED');
    });

    peer.on('error', (err) => {
      if (this.peer !== peer || this.disposed) return;
      const errType = (err as { type?: string })?.type ?? '';
      this.disconnect();
      if (errType === 'peer-unavailable') {
        this.setStatus('DISCONNECTED', `ไม่พบห้อง ${clean} — ตรวจสอบว่าเปิด Phone Host บน PC แล้ว`);
      } else {
        this.setStatus('DISCONNECTED', errType ? `ERROR: ${errType.toUpperCase()}` : 'CONNECTION ERROR');
      }
    });
  }

  public sendControl(packet: Readonly<PhoneControlPacket>): void {
    if (!this.conn || !this.conn.open || this.status !== 'CONNECTED') return;
    try {
      this.conn.send(packet);
    } catch {
      // Close handler manages disconnect
    }
  }

  public disconnect(): void {
    if (this.conn) {
      try {
        if (this.conn.open) {
          this.conn.send(ZERO_PHONE_CONTROL);
        }
        this.conn.close();
      } catch {
        // Ignore teardown errors
      }
      this.conn = null;
    }

    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore teardown errors
      }
      this.peer = null;
    }

    this.setStatus('DISCONNECTED');
  }

  public dispose(): void {
    this.disposed = true;
    this.disconnect();
  }

  private setStatus(status: PhoneConnectionStatus, message?: string): void {
    this.status = status;
    this.callbacks.onStatusChange?.(status, message);
  }
}
