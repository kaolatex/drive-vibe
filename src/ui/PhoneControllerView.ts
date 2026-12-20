import {
  Compass,
  Gauge,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Wifi,
} from 'lucide';
import type { IconNode } from 'lucide';
import {
  normalizeRoomCode,
  PhoneControllerClient,
  ZERO_PHONE_CONTROL,
  type PhoneConnectionStatus,
  type PhoneControlPacket,
  type PhoneTelemetryPacket,
} from '../systems/PhoneController';

type SteeringMode = 'touch' | 'gyro';
type PedalKey = 'throttle' | 'brake' | 'handbrake';

const GYRO_DEADZONE_DEG = 3.5;
const GYRO_MAX_TILT_DEG = 42.0;
const CONTROL_SEND_INTERVAL_MS = 32; // ~31 Hz responsive analog steering + watchdog keepalive

function renderIcon(node: IconNode, size = 16, strokeWidth = 2): string {
  const inner = node
    .map(([tag, attrs]) => {
      const attrStr = Object.entries(attrs)
        .map(([k, v]) => `${k}="${String(v)}"`)
        .join(' ');
      return `<${tag} ${attrStr}/>`;
    })
    .join('');
  return `<svg class="ui-icon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

const PHONE_SVG = renderIcon(Smartphone, 44, 1.7);
const WIFI_SVG = renderIcon(Wifi, 14);
const COMPASS_SVG = renderIcon(Compass, 14);
const SLIDER_SVG = renderIcon(SlidersHorizontal, 14);
const CALIBRATE_SVG = renderIcon(RotateCcw, 14);
const GAUGE_SVG = renderIcon(Gauge, 14);

interface DeviceOrientationEventIOS {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

function getOrientationAngle(): number {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  const winOrient = (window as unknown as { orientation?: number }).orientation;
  return typeof winOrient === 'number' ? winOrient : 90;
}

function isInsecureHttpContext(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  return !window.isSecureContext && !isLocal;
}

/**
 * Lightweight Drive Vibe v0.2 Smartphone Cockpit Controller (`?mode=controller&room=XXXX`).
 * Boots directly without importing Three.js / WebGL for instant mobile startup & battery savings.
 */
export function mountPhoneControllerView(initialRoomRaw: string): () => void {
  const app = document.getElementById('app');
  if (!app) {
    throw new Error('Root #app container not found.');
  }

  document.title = 'Drive Vibe · Phone Controller';
  const initialRoom = normalizeRoomCode(initialRoomRaw);

  const root = document.createElement('div');
  root.className = 'pc-cockpit-root';
  root.innerHTML = `
    <!-- Portrait Orientation Guard -->
    <div class="pc-rotate-overlay" role="dialog" aria-label="Rotate device to landscape">
      <div class="pc-rotate-card">
        <div class="pc-rotate-icon">${PHONE_SVG}</div>
        <div class="lobby-brand pc-rotate-brand">
          <span class="lobby-brand-mark">DRIVE VIBE</span>
          <span class="phone-beta-badge">BETA</span>
        </div>
        <div class="lobby-divider pc-rotate-divider"></div>
        <h2 class="pc-rotate-title">หมุนหน้าจอเป็นแนวนอน</h2>
        <p class="pc-rotate-desc">
          กรุณาถือมือถือในแนวนอน (Landscape) เพื่อใช้งานพวงมาลัยไร้สาย หน้าปัดความเร็ว และแป้นเหยียบ Multi-Touch
        </p>
      </div>
    </div>

    <!-- Landscape Cockpit Shell -->
    <div class="pc-cockpit-shell">
      <!-- Top Bar -->
      <header class="pc-topbar">
        <div class="pc-topbar-left">
          <div class="lobby-brand pc-brand">
            <span class="lobby-brand-mark">DRIVE VIBE</span>
            <span class="phone-beta-badge">BETA</span>
          </div>
          <span class="pc-vehicle-tag" data-pc="vehicle">WIRELESS COCKPIT</span>
        </div>

        <div class="pc-room-bar">
          <span class="phone-status-pill is-disconnected" data-pc="status">
            ${WIFI_SVG}
            <span data-pc="status-text">DISCONNECTED</span>
          </span>
          <input
            type="text"
            inputmode="numeric"
            maxlength="4"
            class="pc-room-input"
            data-pc="room-input"
            placeholder="0000"
            value="${initialRoom}"
            aria-label="4-digit room code"
          />
          <button type="button" class="pc-connect-btn" data-pc="connect-btn">
            CONNECT
          </button>
        </div>

        <div class="pc-mode-switch" role="group" aria-label="Steering input mode">
          <button type="button" class="pc-mode-btn is-active" data-pc-mode="touch" aria-pressed="true">
            ${SLIDER_SVG}
            <span>TOUCH</span>
          </button>
          <button type="button" class="pc-mode-btn" data-pc-mode="gyro" aria-pressed="false">
            ${COMPASS_SVG}
            <span>GYRO</span>
          </button>
        </div>
      </header>

      <!-- Subtle Status / HTTP Notice Banner -->
      <div class="pc-notice-bar" data-pc="notice" hidden></div>

      <!-- Main 3-Column Driving Cockpit -->
      <main class="pc-deck">
        <!-- LEFT: Steering (Touch Slider + Left/Right Pads OR Gyro Tilt Wheel) -->
        <section class="pc-zone pc-zone-steer" aria-label="Steering controls">
          <!-- Touch Steering Panel -->
          <div class="pc-steer-panel" data-pc-panel="touch">
            <div class="pc-zone-header">
              <span class="pc-zone-kicker">ANALOG STEERING</span>
              <span class="pc-zone-sub">SLIDE OR HOLD</span>
            </div>

            <div class="pc-slider-track" data-pc="steer-slider" aria-label="Analog steering slider">
              <div class="pc-slider-center-mark"></div>
              <div class="pc-slider-fill" data-pc="slider-fill"></div>
              <div class="pc-slider-thumb" data-pc="slider-thumb"></div>
            </div>

            <div class="pc-steer-buttons">
              <button type="button" class="touch-pad pc-steer-btn" data-pc-steer="left" aria-label="Steer left">◄</button>
              <button type="button" class="touch-pad pc-steer-btn" data-pc-steer="right" aria-label="Steer right">►</button>
            </div>
          </div>

          <!-- Gyro Steering Panel -->
          <div class="pc-steer-panel" data-pc-panel="gyro" hidden>
            <div class="pc-zone-header">
              <span class="pc-zone-kicker">GYRO WHEEL</span>
              <span class="pc-zone-sub" data-pc="gyro-deg">0°</span>
            </div>

            <div class="pc-gyro-visual">
              <div class="pc-gyro-wheel" data-pc="gyro-wheel">
                <div class="pc-gyro-rim">
                  <span class="pc-gyro-top-stripe"></span>
                  <span class="pc-gyro-hub">${GAUGE_SVG}</span>
                </div>
              </div>
              <p class="pc-gyro-hint" data-pc="gyro-hint">เอียงมือถือซ้าย-ขวาเหมือนพวงมาลัย</p>
            </div>

            <div class="pc-gyro-actions">
              <button type="button" class="pc-action-btn" data-pc="gyro-perm-btn" hidden>
                ENABLE GYRO (iOS)
              </button>
              <button type="button" class="pc-action-btn" data-pc="gyro-cal-btn">
                ${CALIBRATE_SVG}
                <span>CALIBRATE</span>
              </button>
            </div>
          </div>
        </section>

        <!-- CENTER: Drive Vibe v0.2 Telemetry HUD + Live Steering Angle Bar -->
        <section class="pc-zone pc-zone-hud" aria-label="Vehicle telemetry">
          <div class="pc-hud-card">
            <div class="hud-top-telemetry pc-hud-top">
              <div class="hud-speed-block">
                <span class="hud-speed-value pc-speed-val" data-pc="speed">0</span>
                <span class="hud-speed-unit">KM/H</span>
              </div>
              <div class="hud-gear-block">
                <span class="hud-gear-label">GEAR</span>
                <span class="hud-gear-value" data-pc="gear">1</span>
              </div>
            </div>

            <div class="hud-rpm-section">
              <div class="hud-rpm-bar">
                <div class="hud-rpm-fill" data-pc="rpm-fill"></div>
                <div class="hud-rpm-redline-mark"></div>
              </div>
              <div class="hud-rpm-footer">
                <span class="hud-rpm-value" data-pc="rpm">0 RPM</span>
                <span class="hud-drift-badge" data-pc="drift">DRIFT</span>
              </div>
            </div>

            <!-- Live Steering Deflection Indicator -->
            <div class="pc-steer-gauge">
              <div class="pc-steer-gauge-head">
                <span>STEER ANGLE</span>
                <span class="pc-steer-pct" data-pc="steer-angle">0°</span>
              </div>
              <div class="pc-steer-bar-track">
                <div class="pc-steer-bar-center"></div>
                <div class="pc-steer-bar-fill" data-pc="steer-bar-fill"></div>
              </div>
            </div>
          </div>
        </section>

        <!-- RIGHT: Multi-Touch Pedals (HB, BRK, Tall GAS) -->
        <section class="pc-zone pc-zone-pedals" aria-label="Driving pedals">
          <div class="pc-pedal-cluster">
            <button type="button" class="touch-pad pc-pedal pc-pedal-hb" data-pc-pedal="handbrake" aria-label="Handbrake">
              <span class="pc-pedal-title">HB</span>
              <span class="pc-pedal-sub">DRIFT</span>
            </button>
            <button type="button" class="touch-pad pc-pedal pc-pedal-brk" data-pc-pedal="brake" aria-label="Brake or Reverse">
              <span class="pc-pedal-title">BRK</span>
              <span class="pc-pedal-sub">REV</span>
            </button>
            <button type="button" class="touch-pad pc-pedal pc-pedal-gas" data-pc-pedal="throttle" aria-label="Accelerate">
              <span class="pc-pedal-title">GAS</span>
              <span class="pc-pedal-sub">DRIVE</span>
            </button>
          </div>
        </section>
      </main>
    </div>
  `;

  app.textContent = '';
  app.appendChild(root);

  const q = <T extends HTMLElement>(sel: string): T => {
    const el = root.querySelector<T>(sel);
    if (!el) throw new Error(`PhoneControllerView element missing: ${sel}`);
    return el;
  };

  // DOM References
  const statusPillEl = q<HTMLElement>('[data-pc="status"]');
  const statusTextEl = q<HTMLElement>('[data-pc="status-text"]');
  const vehicleTagEl = q<HTMLElement>('[data-pc="vehicle"]');
  const roomInputEl = q<HTMLInputElement>('[data-pc="room-input"]');
  const connectBtnEl = q<HTMLButtonElement>('[data-pc="connect-btn"]');
  const noticeBarEl = q<HTMLElement>('[data-pc="notice"]');

  const modeTouchBtn = q<HTMLButtonElement>('[data-pc-mode="touch"]');
  const modeGyroBtn = q<HTMLButtonElement>('[data-pc-mode="gyro"]');
  const panelTouchEl = q<HTMLElement>('[data-pc-panel="touch"]');
  const panelGyroEl = q<HTMLElement>('[data-pc-panel="gyro"]');

  const sliderTrackEl = q<HTMLElement>('[data-pc="steer-slider"]');
  const sliderFillEl = q<HTMLElement>('[data-pc="slider-fill"]');
  const sliderThumbEl = q<HTMLElement>('[data-pc="slider-thumb"]');
  const steerLeftBtn = q<HTMLButtonElement>('[data-pc-steer="left"]');
  const steerRightBtn = q<HTMLButtonElement>('[data-pc-steer="right"]');

  const gyroDegEl = q<HTMLElement>('[data-pc="gyro-deg"]');
  const gyroWheelEl = q<HTMLElement>('[data-pc="gyro-wheel"]');
  const gyroHintEl = q<HTMLElement>('[data-pc="gyro-hint"]');
  const gyroPermBtn = q<HTMLButtonElement>('[data-pc="gyro-perm-btn"]');
  const gyroCalBtn = q<HTMLButtonElement>('[data-pc="gyro-cal-btn"]');

  const speedEl = q<HTMLElement>('[data-pc="speed"]');
  const gearEl = q<HTMLElement>('[data-pc="gear"]');
  const rpmEl = q<HTMLElement>('[data-pc="rpm"]');
  const rpmFillEl = q<HTMLElement>('[data-pc="rpm-fill"]');
  const driftEl = q<HTMLElement>('[data-pc="drift"]');
  const steerAngleEl = q<HTMLElement>('[data-pc="steer-angle"]');
  const steerBarFillEl = q<HTMLElement>('[data-pc="steer-bar-fill"]');

  const pedalButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-pc-pedal]'));

  // Controller State
  let steeringMode: SteeringMode = 'touch';
  let touchSliderSteer = 0;
  let touchSteerPointerId: number | null = null;
  let btnLeftHeld = false;
  let btnRightHeld = false;
  let gyroActive = false;
  let gyroRawDeg = 0;
  let gyroCenterDeg = 0;
  let gyroSteer = 0;
  let hasReceivedGyroEvent = false;

  const activePedalPointers = new Map<number, { pedal: PedalKey; btn: HTMLButtonElement }>();
  const activeSteerBtnPointers = new Map<number, { dir: 'left' | 'right'; btn: HTMLButtonElement }>();

  const currentControl: PhoneControlPacket = { ...ZERO_PHONE_CONTROL };

  const showNotice = (text: string | null, isWarning = false): void => {
    if (!text) {
      noticeBarEl.hidden = true;
      noticeBarEl.textContent = '';
      return;
    }
    noticeBarEl.hidden = false;
    noticeBarEl.textContent = text;
    noticeBarEl.classList.toggle('is-warn', isWarning);
  };

  const updateConnectionUI = (status: PhoneConnectionStatus, message?: string): void => {
    statusTextEl.textContent = status;
    statusPillEl.classList.toggle('is-disconnected', status === 'DISCONNECTED');
    statusPillEl.classList.toggle('is-waiting', status === 'WAITING');
    statusPillEl.classList.toggle('is-connected', status === 'CONNECTED');

    connectBtnEl.textContent = status === 'DISCONNECTED' ? 'CONNECT' : 'DISCONNECT';
    connectBtnEl.classList.toggle('is-active', status !== 'DISCONNECTED');
    roomInputEl.disabled = status !== 'DISCONNECTED';

    if (status === 'CONNECTED') {
      showNotice(null);
    } else if (message) {
      showNotice(message, status === 'DISCONNECTED');
    }
  };

  const renderTelemetry = (t: Readonly<PhoneTelemetryPacket>): void => {
    speedEl.textContent = String(Math.round(t.speed));
    gearEl.textContent = t.gear;
    const roundedRpm = Math.round(t.rpm / 10) * 10;
    rpmEl.textContent = `${roundedRpm} RPM`;

    const ratio = Math.min(Math.max(t.rpm / Math.max(t.maxRpm, 1), 0), 1);
    rpmFillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
    rpmFillEl.classList.toggle('is-redline', ratio >= 0.88);
    driftEl.classList.toggle('is-active', t.isDrifting);

    if (t.vehicleName) {
      vehicleTagEl.textContent = t.vehicleName;
    }
  };

  const client = new PhoneControllerClient({
    onStatusChange: updateConnectionUI,
    onTelemetry: renderTelemetry,
  });

  const computeSteerValue = (): number => {
    if (steeringMode === 'gyro' && gyroActive) {
      return gyroSteer;
    }
    const btnSteer = (btnRightHeld ? 1 : 0) - (btnLeftHeld ? 1 : 0);
    if (btnSteer !== 0) return btnSteer;
    return touchSliderSteer;
  };

  const isPedalActive = (pedal: PedalKey): boolean => {
    for (const entry of activePedalPointers.values()) {
      if (entry.pedal === pedal) return true;
    }
    return false;
  };

  const syncControlVisualsAndSend = (forceSend = false): void => {
    const steer = Math.max(-1, Math.min(1, computeSteerValue()));
    const throttle = isPedalActive('throttle') ? 1 : 0;
    const brake = isPedalActive('brake') ? 1 : 0;
    const handbrake = isPedalActive('handbrake');

    currentControl.steer = Math.round(steer * 1000) / 1000;
    currentControl.throttle = throttle;
    currentControl.brake = brake;
    currentControl.handbrake = handbrake;

    // Update Touch Slider Thumb & Center-Fill Bar
    const sliderPct = ((steer + 1) * 0.5) * 100;
    sliderThumbEl.style.left = `${sliderPct.toFixed(1)}%`;
    const fillLeft = steer >= 0 ? 50 : sliderPct;
    const fillWidth = Math.abs(steer) * 50;
    sliderFillEl.style.left = `${fillLeft.toFixed(1)}%`;
    sliderFillEl.style.width = `${fillWidth.toFixed(1)}%`;

    // Update Center Telemetry Steering Angle Bar (-35°..+35° visual wheel lock)
    const wheelDeg = Math.round(steer * 35);
    steerAngleEl.textContent = `${wheelDeg > 0 ? '+' : ''}${wheelDeg}°`;
    steerBarFillEl.style.left = `${fillLeft.toFixed(1)}%`;
    steerBarFillEl.style.width = `${fillWidth.toFixed(1)}%`;

    // Update Gyro Wheel graphic
    if (steeringMode === 'gyro') {
      gyroWheelEl.style.transform = `rotate(${(steer * 78).toFixed(1)}deg)`;
      gyroDegEl.textContent = `${Math.round(steer * GYRO_MAX_TILT_DEG)}°`;
    }

    if (forceSend) {
      client.sendControl(currentControl);
    }
  };

  // --- Steering Mode Switching & Gyroscope Sensor Handling ---
  const handleDeviceOrientation = (event: DeviceOrientationEvent): void => {
    if (event.beta === null && event.gamma === null) return;
    hasReceivedGyroEvent = true;

    const orientAngle = getOrientationAngle();
    // Landscape-primary (90°): right-tilt produces +beta; Landscape-secondary (270° / -90°): inverted
    const sign = orientAngle === 270 || orientAngle === -90 ? -1 : 1;
    gyroRawDeg = (event.beta ?? 0) * sign;

    const delta = gyroRawDeg - gyroCenterDeg;
    const absDelta = Math.abs(delta);
    if (absDelta <= GYRO_DEADZONE_DEG) {
      gyroSteer = 0;
    } else {
      const effective = (absDelta - GYRO_DEADZONE_DEG) / (GYRO_MAX_TILT_DEG - GYRO_DEADZONE_DEG);
      const curved = Math.pow(Math.min(effective, 1), 1.18);
      gyroSteer = Math.sign(delta) * curved;
    }
  };

  const startGyroListener = (): void => {
    if (gyroActive) return;
    gyroActive = true;
    hasReceivedGyroEvent = false;
    window.addEventListener('deviceorientation', handleDeviceOrientation);
    gyroPermBtn.hidden = true;
    gyroHintEl.textContent = 'เอียงเครื่องซ้าย-ขวาเพื่อเลี้ยว · กด CALIBRATE เพื่อตั้งศูนย์';
  };

  const stopGyroListener = (): void => {
    if (!gyroActive) return;
    gyroActive = false;
    gyroSteer = 0;
    window.removeEventListener('deviceorientation', handleDeviceOrientation);
  };

  const needsIOSGyroPermission = (): boolean => {
    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventIOS | undefined;
    return Boolean(ctor && typeof ctor.requestPermission === 'function');
  };

  const setSteeringMode = (mode: SteeringMode): void => {
    steeringMode = mode;
    const isGyro = mode === 'gyro';
    modeTouchBtn.classList.toggle('is-active', !isGyro);
    modeTouchBtn.setAttribute('aria-pressed', String(!isGyro));
    modeGyroBtn.classList.toggle('is-active', isGyro);
    modeGyroBtn.setAttribute('aria-pressed', String(isGyro));
    panelTouchEl.hidden = isGyro;
    panelGyroEl.hidden = !isGyro;

    if (isGyro) {
      touchSliderSteer = 0;
      btnLeftHeld = false;
      btnRightHeld = false;

      if (isInsecureHttpContext()) {
        showNotice(
          'กำลังเปิดผ่าน HTTP — iOS/เบราว์เซอร์บางรุ่นบล็อกเซ็นเซอร์ Gyro แนะนำให้เปิดผ่าน HTTPS หรือสลับไปโหมด TOUCH',
          true,
        );
      }

      if (needsIOSGyroPermission() && !gyroActive) {
        gyroPermBtn.hidden = false;
        gyroHintEl.textContent = 'แตะ ENABLE GYRO (iOS) เพื่ออนุญาตการใช้งานเซ็นเซอร์เอียงเครื่อง';
      } else {
        startGyroListener();
      }
    } else {
      stopGyroListener();
      if (client.getStatus() === 'CONNECTED') {
        showNotice(null);
      }
    }
    syncControlVisualsAndSend(true);
  };

  const handleGyroPermClick = async (): Promise<void> => {
    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventIOS | undefined;
    if (!ctor || typeof ctor.requestPermission !== 'function') {
      startGyroListener();
      return;
    }
    try {
      const result = await ctor.requestPermission();
      if (result === 'granted') {
        startGyroListener();
        showNotice(null);
      } else {
        showNotice('ไม่ได้รับสิทธิ์ Gyroscope — สลับไปใช้โหมด TOUCH ได้ทันที', true);
      }
    } catch {
      showNotice(
        'iOS บล็อกสิทธิ์ Gyroscope บน HTTP — กรุณาเปิดผ่าน HTTPS หรือสลับไปใช้โหมด TOUCH',
        true,
      );
    }
  };

  const handleGyroCalibrate = (): void => {
    gyroCenterDeg = gyroRawDeg;
    gyroSteer = 0;
    if (!hasReceivedGyroEvent && isInsecureHttpContext()) {
      showNotice('ไม่พบสัญญาณ Gyro บน HTTP — กรุณาใช้ HTTPS หรือสลับเป็นโหมด TOUCH', true);
    }
    syncControlVisualsAndSend(true);
  };

  // --- Touch Analog Slider Pointer Capture ---
  const updateSliderFromPointer = (clientX: number): void => {
    const rect = sliderTrackEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const norm = ((clientX - rect.left) / rect.width) * 2 - 1;
    touchSliderSteer = Math.max(-1, Math.min(1, norm));
    syncControlVisualsAndSend(true);
  };

  const handleSliderDown = (e: PointerEvent): void => {
    e.preventDefault();
    touchSteerPointerId = e.pointerId;
    try {
      sliderTrackEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    sliderTrackEl.classList.add('is-dragging');
    updateSliderFromPointer(e.clientX);
  };

  const handleSliderMove = (e: PointerEvent): void => {
    if (e.pointerId !== touchSteerPointerId) return;
    e.preventDefault();
    updateSliderFromPointer(e.clientX);
  };

  const handleSliderUp = (e: PointerEvent): void => {
    if (e.pointerId !== touchSteerPointerId) return;
    touchSteerPointerId = null;
    touchSliderSteer = 0;
    sliderTrackEl.classList.remove('is-dragging');
    syncControlVisualsAndSend(true);
  };

  // --- Multi-Touch Steer Buttons (Left / Right) ---
  const handleSteerBtnDown = (e: PointerEvent): void => {
    const btn = e.currentTarget as HTMLButtonElement;
    const dir = btn.dataset.pcSteer as 'left' | 'right' | undefined;
    if (!dir) return;
    e.preventDefault();
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    activeSteerBtnPointers.set(e.pointerId, { dir, btn });
    btn.classList.add('is-pressed');
    if (dir === 'left') btnLeftHeld = true;
    else btnRightHeld = true;
    syncControlVisualsAndSend(true);
  };

  const handleSteerBtnUp = (e: PointerEvent): void => {
    const entry = activeSteerBtnPointers.get(e.pointerId);
    if (!entry) return;
    activeSteerBtnPointers.delete(e.pointerId);

    let stillHeld = false;
    for (const item of activeSteerBtnPointers.values()) {
      if (item.dir === entry.dir) stillHeld = true;
    }
    if (!stillHeld) {
      entry.btn.classList.remove('is-pressed');
      if (entry.dir === 'left') btnLeftHeld = false;
      else btnRightHeld = false;
    }
    syncControlVisualsAndSend(true);
  };

  // --- Multi-Touch Pedals (GAS / BRK / HB) ---
  const handlePedalDown = (e: PointerEvent): void => {
    const btn = e.currentTarget as HTMLButtonElement;
    const pedal = btn.dataset.pcPedal as PedalKey | undefined;
    if (!pedal) return;
    e.preventDefault();
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    activePedalPointers.set(e.pointerId, { pedal, btn });
    btn.classList.add('is-pressed');
    syncControlVisualsAndSend(true);
  };

  const handlePedalUp = (e: PointerEvent): void => {
    const entry = activePedalPointers.get(e.pointerId);
    if (!entry) return;
    activePedalPointers.delete(e.pointerId);
    if (!isPedalActive(entry.pedal)) {
      entry.btn.classList.remove('is-pressed');
    }
    syncControlVisualsAndSend(true);
  };

  const releaseAllControls = (): void => {
    touchSteerPointerId = null;
    touchSliderSteer = 0;
    btnLeftHeld = false;
    btnRightHeld = false;
    sliderTrackEl.classList.remove('is-dragging');
    for (const entry of activeSteerBtnPointers.values()) {
      entry.btn.classList.remove('is-pressed');
    }
    activeSteerBtnPointers.clear();
    for (const entry of activePedalPointers.values()) {
      entry.btn.classList.remove('is-pressed');
    }
    activePedalPointers.clear();
    syncControlVisualsAndSend(true);
  };

  // --- Room Connect / Disconnect ---
  const handleConnectClick = (): void => {
    connectBtnEl.blur();
    if (client.getStatus() !== 'DISCONNECTED') {
      releaseAllControls();
      client.disconnect();
      return;
    }
    const clean = normalizeRoomCode(roomInputEl.value);
    roomInputEl.value = clean;
    client.connect(clean);
  };

  const handleRoomInput = (): void => {
    roomInputEl.value = normalizeRoomCode(roomInputEl.value);
  };

  const handleRoomKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Enter') {
      handleConnectClick();
    }
  };

  const preventContext = (e: Event): void => e.preventDefault();
  const handleVisibilityChange = (): void => {
    if (document.hidden) {
      releaseAllControls();
    }
  };

  // Wire listeners
  connectBtnEl.addEventListener('click', handleConnectClick);
  roomInputEl.addEventListener('input', handleRoomInput);
  roomInputEl.addEventListener('keydown', handleRoomKeyDown);
  modeTouchBtn.addEventListener('click', () => setSteeringMode('touch'));
  modeGyroBtn.addEventListener('click', () => setSteeringMode('gyro'));
  gyroPermBtn.addEventListener('click', () => void handleGyroPermClick());
  gyroCalBtn.addEventListener('click', handleGyroCalibrate);

  sliderTrackEl.addEventListener('pointerdown', handleSliderDown);
  sliderTrackEl.addEventListener('pointermove', handleSliderMove);
  sliderTrackEl.addEventListener('pointerup', handleSliderUp);
  sliderTrackEl.addEventListener('pointercancel', handleSliderUp);
  sliderTrackEl.addEventListener('lostpointercapture', handleSliderUp);
  sliderTrackEl.addEventListener('contextmenu', preventContext);

  for (const btn of [steerLeftBtn, steerRightBtn]) {
    btn.addEventListener('pointerdown', handleSteerBtnDown);
    btn.addEventListener('pointerup', handleSteerBtnUp);
    btn.addEventListener('pointercancel', handleSteerBtnUp);
    btn.addEventListener('lostpointercapture', handleSteerBtnUp);
    btn.addEventListener('contextmenu', preventContext);
  }

  for (const btn of pedalButtons) {
    btn.addEventListener('pointerdown', handlePedalDown);
    btn.addEventListener('pointerup', handlePedalUp);
    btn.addEventListener('pointercancel', handlePedalUp);
    btn.addEventListener('lostpointercapture', handlePedalUp);
    btn.addEventListener('contextmenu', preventContext);
  }

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('blur', releaseAllControls);

  // Continuous ~31 Hz control packet transmitter & UI updater
  const sendIntervalId = window.setInterval(() => {
    syncControlVisualsAndSend(true);
  }, CONTROL_SEND_INTERVAL_MS);

  // Auto-connect immediately when opened from a scanned QR code (`?mode=controller&room=XXXX`)
  if (initialRoom.length === 4) {
    client.connect(initialRoom);
  }

  const dispose = (): void => {
    window.clearInterval(sendIntervalId);
    stopGyroListener();
    releaseAllControls();
    client.dispose();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('blur', releaseAllControls);
    root.remove();
  };

  window.addEventListener('beforeunload', dispose);
  return dispose;
}
