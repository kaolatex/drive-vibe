import type { OsmMapData, OsmRoad } from '../world/OsmMapBuilder';

export interface MinimapPose {
  x: number;
  z: number;
  /** Yaw heading in radians (0 = -Z / North, positive = counter-clockwise / West) */
  heading: number;
}

export interface MinimapTelemetry {
  vehicle: MinimapPose;
  adminCam?: MinimapPose;
  isAdminMode: boolean;
}

export interface TeleportTarget {
  x: number;
  z: number;
  heading: number;
  roadName: string;
}

export interface MinimapCallbacks {
  onTeleport?: (target: TeleportTarget) => void;
  onExpandedChange?: (expanded: boolean) => void;
}

const COMPACT_SIZE = 196;
const COMPACT_VIEW_RADIUS_METERS = 460;
const CACHE_LONG_SIDE_PX = 1500;
const ROAD_SNAP_MAX_DIST = 180;

const ROAD_STYLE: Record<string, { color: string; width: number; order: number; dash?: readonly number[]; casing?: string }> = {
  pulloff: { color: 'rgba(235, 222, 194, 0.48)', width: 5.0, order: 0 },
  service: { color: 'rgba(255, 255, 255, 0.18)', width: 1.0, order: 1 },
  living_street: { color: 'rgba(255, 255, 255, 0.18)', width: 1.0, order: 1 },
  residential: { color: 'rgba(255, 255, 255, 0.24)', width: 1.2, order: 2 },
  road: { color: 'rgba(255, 255, 255, 0.24)', width: 1.2, order: 2 },
  unclassified: { color: 'rgba(255, 255, 255, 0.3)', width: 1.4, order: 3 },
  tertiary_link: { color: 'rgba(255, 255, 255, 0.38)', width: 1.5, order: 4 },
  tertiary: { color: 'rgba(255, 255, 255, 0.48)', width: 1.9, order: 5 },
  secondary_link: { color: 'rgba(255, 255, 255, 0.68)', width: 2.2, order: 6 },
  secondary: { color: 'rgba(230, 238, 248, 0.86)', width: 2.8, order: 7 },
  primary_link: { color: 'rgba(245, 250, 255, 0.9)', width: 2.8, order: 8 },
  primary: { color: '#ffffff', width: 3.2, order: 9 },
  trunk_link: { color: '#ffffff', width: 2.8, order: 9 },
  trunk: { color: '#ffffff', width: 3.4, order: 10 },
  motorway_link: { color: '#ffffff', width: 2.8, order: 10 },
  motorway: { color: '#ffffff', width: 3.8, order: 11 },
  bridge: { color: '#ffffff', width: 4.0, order: 12, casing: '#64dcff' },
  tunnel: { color: '#86e5ff', width: 3.2, order: 13, dash: [6, 5], casing: 'rgba(134, 229, 255, 0.24)' },
};

/**
 * Lightweight 2D Canvas Interactive Minimap (minimalist monochrome):
 * - Pre-renders OSM coastline, beaches, water, and roads once onto an offscreen canvas
 *   so per-frame updates cost a single `drawImage` + marker arrow (< 0.1 ms).
 * - Click minimap or press M to expand full-screen map overlay.
 * - Click any location on the expanded map to snap to the nearest road and teleport.
 */
export class Minimap {
  private readonly callbacks: MinimapCallbacks;

  // Compact bottom-left widget
  private readonly compactRoot: HTMLDivElement;
  private readonly compactCanvas: HTMLCanvasElement;
  private readonly compactCtx: CanvasRenderingContext2D;

  // Expanded center modal overlay
  private readonly modalBackdrop: HTMLDivElement;
  private readonly modalTitleEl: HTMLElement;
  private readonly modalHoverEl: HTMLElement;
  private readonly modalCloseBtn: HTMLButtonElement;
  private readonly fullCanvas: HTMLCanvasElement;
  private readonly fullCtx: CanvasRenderingContext2D;

  // Cached static map image & world-to-cache transform
  private mapData: OsmMapData | null = null;
  private cacheCanvas: HTMLCanvasElement | null = null;
  private cacheOriginX = 0;
  private cacheOriginZ = 0;
  private cachePixelsPerMeter = 0.2;

  private expanded = false;
  private hoverTarget: TeleportTarget | null = null;
  private lastTelemetry: MinimapTelemetry | null = null;

  // Dirty-check guards avoid wasting 2D canvas blits while vehicle/map are stationary
  private compactDirty = true;
  private lastCompactX = Number.NaN;
  private lastCompactZ = Number.NaN;
  private lastCompactHeading = Number.NaN;
  private lastCompactAdmin = false;
  private expandedDirty = true;
  private lastExpandedHover: TeleportTarget | null = null;

  constructor(container: HTMLElement, callbacks: MinimapCallbacks = {}) {
    this.callbacks = callbacks;

    // 1. Compact Minimap (bottom-left)
    this.compactRoot = document.createElement('div');
    this.compactRoot.className = 'minimap-compact';
    this.compactRoot.title = 'Click or press M to expand map';
    this.compactRoot.innerHTML = `
      <canvas class="minimap-compact-canvas" width="${COMPACT_SIZE}" height="${COMPACT_SIZE}"></canvas>
      <div class="minimap-compact-label">
        <span>MAP</span>
        <span class="minimap-key">M</span>
      </div>
      <div class="minimap-north">N</div>
    `;
    container.appendChild(this.compactRoot);

    this.compactCanvas = this.compactRoot.querySelector('canvas') as HTMLCanvasElement;
    const cCtx = this.compactCanvas.getContext('2d');
    if (!cCtx) throw new Error('2D context unavailable for compact minimap.');
    this.compactCtx = cCtx;

    // 2. Expanded Full Map Overlay
    this.modalBackdrop = document.createElement('div');
    this.modalBackdrop.className = 'minimap-modal-backdrop';
    this.modalBackdrop.hidden = true;
    this.modalBackdrop.innerHTML = `
      <div class="minimap-modal" role="dialog" aria-label="Interactive map">
        <div class="minimap-modal-header">
          <div class="minimap-modal-title-group">
            <span class="minimap-modal-title" data-map="title">INTERACTIVE MAP</span>
            <span class="minimap-modal-hint" data-map="hover">CLICK ANY ROAD TO TELEPORT</span>
          </div>
          <button type="button" class="hud-action-btn minimap-close-btn" data-map="close">
            CLOSE · ESC
          </button>
        </div>
        <div class="minimap-modal-body">
          <canvas class="minimap-full-canvas" width="960" height="640"></canvas>
        </div>
      </div>
    `;
    container.appendChild(this.modalBackdrop);

    this.modalTitleEl = this.modalBackdrop.querySelector('[data-map="title"]') as HTMLElement;
    this.modalHoverEl = this.modalBackdrop.querySelector('[data-map="hover"]') as HTMLElement;
    this.modalCloseBtn = this.modalBackdrop.querySelector('[data-map="close"]') as HTMLButtonElement;
    this.fullCanvas = this.modalBackdrop.querySelector('canvas') as HTMLCanvasElement;
    const fCtx = this.fullCanvas.getContext('2d');
    if (!fCtx) throw new Error('2D context unavailable for full map.');
    this.fullCtx = fCtx;

    this.compactRoot.addEventListener('click', this.handleCompactClick);
    this.modalCloseBtn.addEventListener('click', this.handleCloseClick);
    this.modalBackdrop.addEventListener('click', this.handleBackdropClick);
    this.fullCanvas.addEventListener('pointermove', this.handleFullPointerMove);
    this.fullCanvas.addEventListener('pointerleave', this.handleFullPointerLeave);
    this.fullCanvas.addEventListener('click', this.handleFullClick);
  }

  public isExpanded(): boolean {
    return this.expanded;
  }

  /** Shows or hides the compact minimap (hidden on Title Screen, visible in-game). */
  public setVisible(visible: boolean): void {
    this.compactRoot.hidden = !visible;
    if (!visible && this.expanded) {
      this.setExpanded(false);
    }
  }

  /** Repositions the compact minimap cleanly above touch steering when Mobile GUI is active. */
  public setMobileLayout(enabled: boolean): void {
    this.compactRoot.classList.toggle('is-mobile-layout', enabled);
  }

  public setExpanded(expanded: boolean): void {
    if (this.expanded === expanded) return;
    this.expanded = expanded;
    this.modalBackdrop.hidden = !expanded;
    this.hoverTarget = null;
    this.updateHoverLabel();

    if (expanded) {
      this.expandedDirty = true;
      this.resizeFullCanvas();
      if (this.lastTelemetry) {
        this.renderExpanded(this.lastTelemetry);
        this.expandedDirty = false;
      }
    }

    this.callbacks.onExpandedChange?.(expanded);
  }

  public toggleExpanded(): boolean {
    this.setExpanded(!this.expanded);
    return this.expanded;
  }

  /** Pre-renders the loaded OSM map dataset once onto a static offscreen canvas. */
  public setMapData(data: OsmMapData): void {
    this.mapData = data;
    this.modalTitleEl.textContent = data.meta.name.toUpperCase();
    const modalEl = this.modalBackdrop.querySelector('.minimap-modal');
    modalEl?.setAttribute('aria-label', `${data.meta.name} interactive map`);
    this.buildStaticCache(data);
    this.compactDirty = true;
    this.expandedDirty = true;
    this.resizeFullCanvas();
  }

  public update(telemetry: Readonly<MinimapTelemetry>): void {
    this.lastTelemetry = telemetry;
    const focus =
      telemetry.isAdminMode && telemetry.adminCam ? telemetry.adminCam : telemetry.vehicle;
    const movedCompact =
      this.compactDirty ||
      telemetry.isAdminMode !== this.lastCompactAdmin ||
      Math.abs(focus.x - this.lastCompactX) > 0.35 ||
      Math.abs(focus.z - this.lastCompactZ) > 0.35 ||
      Math.abs(focus.heading - this.lastCompactHeading) > 0.012;

    if (movedCompact) {
      this.compactDirty = false;
      this.lastCompactAdmin = telemetry.isAdminMode;
      this.lastCompactX = focus.x;
      this.lastCompactZ = focus.z;
      this.lastCompactHeading = focus.heading;
      this.renderCompact(telemetry);
    }

    if (this.expanded && (this.expandedDirty || movedCompact || this.hoverTarget !== this.lastExpandedHover)) {
      this.expandedDirty = false;
      this.lastExpandedHover = this.hoverTarget;
      this.renderExpanded(telemetry);
    }
  }

  public resize(): void {
    if (this.expanded) {
      this.expandedDirty = true;
      this.resizeFullCanvas();
    }
  }

  public dispose(): void {
    this.compactRoot.removeEventListener('click', this.handleCompactClick);
    this.modalCloseBtn.removeEventListener('click', this.handleCloseClick);
    this.modalBackdrop.removeEventListener('click', this.handleBackdropClick);
    this.fullCanvas.removeEventListener('pointermove', this.handleFullPointerMove);
    this.fullCanvas.removeEventListener('pointerleave', this.handleFullPointerLeave);
    this.fullCanvas.removeEventListener('click', this.handleFullClick);
    if (this.cacheCanvas) {
      this.cacheCanvas.width = 0;
      this.cacheCanvas.height = 0;
      this.cacheCanvas = null;
    }
    this.mapData = null;
    this.compactRoot.remove();
    this.modalBackdrop.remove();
  }

  private buildStaticCache(data: OsmMapData): void {
    const pad = 220;
    const minX = data.meta.bounds.minX - pad;
    const maxX = data.meta.bounds.maxX + pad;
    const minZ = data.meta.bounds.minZ - pad;
    const maxZ = data.meta.bounds.maxZ + pad;

    const worldW = Math.max(maxX - minX, 100);
    const worldH = Math.max(maxZ - minZ, 100);
    const scale = CACHE_LONG_SIDE_PX / Math.max(worldW, worldH);

    const width = Math.max(256, Math.round(worldW * scale));
    const height = Math.max(256, Math.round(worldH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    this.cacheOriginX = minX;
    this.cacheOriginZ = minZ;
    this.cachePixelsPerMeter = scale;

    const toX = (wx: number): number => (wx - minX) * scale;
    const toY = (wz: number): number => (wz - minZ) * scale;

    // 1. Land base
    ctx.fillStyle = '#16191f';
    ctx.fillRect(0, 0, width, height);

    // 2. Ocean west of coastline
    if (data.coastlines.length > 0) {
      let mainCoast = data.coastlines[0];
      for (const c of data.coastlines) {
        if (c.length > mainCoast.length) mainCoast = c;
      }

      const localCoast = mainCoast.filter(
        ([x, z]) => x >= minX - 1000 && x <= maxX + 1000 && z >= minZ - 1000 && z <= maxZ + 1000,
      );
      const pts = localCoast.length >= 2 ? localCoast : mainCoast;
      const ordered = pts[0][1] <= pts[pts.length - 1][1] ? pts : pts.slice().reverse();

      if (ordered.length >= 2) {
        ctx.fillStyle = '#090c11';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(toX(ordered[0][0]), 0);
        for (const [x, z] of ordered) {
          ctx.lineTo(toX(x), toY(z));
        }
        ctx.lineTo(toX(ordered[ordered.length - 1][0]), height);
        ctx.lineTo(0, height);
        ctx.closePath();
        ctx.fill();

        // Crisp monochrome shoreline contour
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(toX(ordered[0][0]), toY(ordered[0][1]));
        for (let i = 1; i < ordered.length; i++) {
          ctx.lineTo(toX(ordered[i][0]), toY(ordered[i][1]));
        }
        ctx.stroke();
      }
    }

    // 3. Beaches & inland water
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    for (const poly of data.beaches) {
      if (poly.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(toX(poly[0][0]), toY(poly[0][1]));
      for (let i = 1; i < poly.length; i++) ctx.lineTo(toX(poly[i][0]), toY(poly[i][1]));
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = '#090d14';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.4;
    for (const poly of data.waters) {
      if (poly.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(toX(poly[0][0]), toY(poly[0][1]));
      for (let i = 1; i < poly.length; i++) ctx.lineTo(toX(poly[i][0]), toY(poly[i][1]));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // 4. Roads sorted by hierarchy so major highways sit crisply on top
    const sortedRoads = [...data.roads].sort((a, b) => {
      const oa = ROAD_STYLE[a.type]?.order ?? 2;
      const ob = ROAD_STYLE[b.type]?.order ?? 2;
      return oa - ob;
    });

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const road of sortedRoads) {
      if (road.points.length < 2) continue;
      const style = ROAD_STYLE[road.type] ?? ROAD_STYLE.residential;

      const tracePath = (): void => {
        ctx.beginPath();
        ctx.moveTo(toX(road.points[0][0]), toY(road.points[0][1]));
        for (let i = 1; i < road.points.length; i++) {
          ctx.lineTo(toX(road.points[i][0]), toY(road.points[i][1]));
        }
      };

      // Optional bridge parapet casing or tunnel bore glow casing
      if (style.casing) {
        ctx.save();
        ctx.setLineDash([]);
        ctx.lineCap = road.type === 'bridge' ? 'butt' : 'round';
        ctx.strokeStyle = style.casing;
        ctx.lineWidth = style.width + (road.type === 'bridge' ? 2.8 : 3.4);
        tracePath();
        ctx.stroke();

        if (road.type === 'bridge') {
          ctx.strokeStyle = '#090d14';
          ctx.lineWidth = style.width + 0.9;
          tracePath();
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.save();
      ctx.setLineDash(style.dash ? [...style.dash] : []);
      ctx.strokeStyle = style.color;
      ctx.lineWidth = style.width;
      tracePath();
      ctx.stroke();

      // Draw crisp portal tick marks & micro-labels for Tunnels & Bridges
      if (road.type === 'tunnel' || road.type === 'bridge') {
        ctx.setLineDash([]);
        const p0 = road.points[0];
        const p1 = road.points[road.points.length - 1];
        const mx = (toX(p0[0]) + toX(p1[0])) * 0.5;
        const my = (toY(p0[1]) + toY(p1[1])) * 0.5;

        if (road.type === 'tunnel') {
          for (const pt of [p0, p1]) {
            const px = toX(pt[0]);
            const py = toY(pt[1]);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(px, py - 5);
            ctx.lineTo(px, py + 5);
            ctx.stroke();
          }
        }

        ctx.font = '700 10px "Segoe UI", Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = road.type === 'tunnel' ? '#9beaff' : '#d8f4ff';
        ctx.fillText(road.type === 'tunnel' ? 'TUNNEL' : 'BRIDGE', mx, my - 9);
      }
      ctx.restore();
    }

    if (this.cacheCanvas) {
      this.cacheCanvas.width = 0;
      this.cacheCanvas.height = 0;
    }
    this.cacheCanvas = canvas;
  }

  private renderCompact(telemetry: Readonly<MinimapTelemetry>): void {
    const ctx = this.compactCtx;
    const size = COMPACT_SIZE;
    const half = size * 0.5;

    ctx.fillStyle = '#0c0e12';
    ctx.fillRect(0, 0, size, size);

    const focus = telemetry.isAdminMode && telemetry.adminCam ? telemetry.adminCam : telemetry.vehicle;

    if (this.cacheCanvas) {
      const viewDiamMeters = COMPACT_VIEW_RADIUS_METERS * 2;
      const srcSize = viewDiamMeters * this.cachePixelsPerMeter;
      const focusCacheX = (focus.x - this.cacheOriginX) * this.cachePixelsPerMeter;
      const focusCacheY = (focus.z - this.cacheOriginZ) * this.cachePixelsPerMeter;

      const rawSx = focusCacheX - srcSize * 0.5;
      const rawSy = focusCacheY - srcSize * 0.5;
      const cacheW = this.cacheCanvas.width;
      const cacheH = this.cacheCanvas.height;

      const sx = Math.max(0, rawSx);
      const sy = Math.max(0, rawSy);
      const ex = Math.min(cacheW, rawSx + srcSize);
      const ey = Math.min(cacheH, rawSy + srcSize);
      const sw = ex - sx;
      const sh = ey - sy;

      if (sw > 0 && sh > 0 && srcSize > 0) {
        const scale = size / srcSize;
        const dx = (sx - rawSx) * scale;
        const dy = (sy - rawSy) * scale;
        ctx.drawImage(this.cacheCanvas, sx, sy, sw, sh, dx, dy, sw * scale, sh * scale);
      }
    } else {
      // Fallback monochrome radar grid when no OSM map is loaded
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      const step = 28;
      const ox = ((-focus.x * 0.25) % step + step) % step;
      const oy = ((-focus.z * 0.25) % step + step) % step;
      ctx.beginPath();
      for (let p = ox; p < size; p += step) {
        ctx.moveTo(p, 0);
        ctx.lineTo(p, size);
      }
      for (let p = oy; p < size; p += step) {
        ctx.moveTo(0, p);
        ctx.lineTo(size, p);
      }
      ctx.stroke();
    }

    const pxPerMeter = size / (COMPACT_VIEW_RADIUS_METERS * 2);

    // Draw vehicle marker relative to focus
    const vehPx = half + (telemetry.vehicle.x - focus.x) * pxPerMeter;
    const vehPy = half + (telemetry.vehicle.z - focus.z) * pxPerMeter;
    if (vehPx >= -12 && vehPx <= size + 12 && vehPy >= -12 && vehPy <= size + 12) {
      this.drawArrow(ctx, vehPx, vehPy, telemetry.vehicle.heading, 7, '#ffffff', '#0b0d10', false);
    }

    // Draw Admin Free-Cam marker when flying
    if (telemetry.isAdminMode && telemetry.adminCam) {
      const camPx = half + (telemetry.adminCam.x - focus.x) * pxPerMeter;
      const camPy = half + (telemetry.adminCam.z - focus.z) * pxPerMeter;
      this.drawArrow(ctx, camPx, camPy, telemetry.adminCam.heading, 8, '#ffffff', '#0b0d10', true);
    }
  }

  private renderExpanded(telemetry: Readonly<MinimapTelemetry>): void {
    const ctx = this.fullCtx;
    const w = this.fullCanvas.width;
    const h = this.fullCanvas.height;

    ctx.fillStyle = '#0c0e12';
    ctx.fillRect(0, 0, w, h);

    if (!this.cacheCanvas) return;

    ctx.drawImage(this.cacheCanvas, 0, 0, this.cacheCanvas.width, this.cacheCanvas.height, 0, 0, w, h);

    const scaleX = w / this.cacheCanvas.width;
    const scaleY = h / this.cacheCanvas.height;
    const worldToCanvas = (wx: number, wz: number): [number, number] => [
      (wx - this.cacheOriginX) * this.cachePixelsPerMeter * scaleX,
      (wz - this.cacheOriginZ) * this.cachePixelsPerMeter * scaleY,
    ];

    // Draw hover snap reticle if hovering near a road
    if (this.hoverTarget) {
      const [hx, hy] = worldToCanvas(this.hoverTarget.x, this.hoverTarget.z);
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(hx, hy, 8, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(hx - 14, hy);
      ctx.lineTo(hx - 5, hy);
      ctx.moveTo(hx + 5, hy);
      ctx.lineTo(hx + 14, hy);
      ctx.moveTo(hx, hy - 14);
      ctx.lineTo(hx, hy - 5);
      ctx.moveTo(hx, hy + 5);
      ctx.lineTo(hx, hy + 14);
      ctx.stroke();
      ctx.restore();
    }

    // Draw vehicle marker
    const [vx, vy] = worldToCanvas(telemetry.vehicle.x, telemetry.vehicle.z);
    this.drawArrow(ctx, vx, vy, telemetry.vehicle.heading, 9.5, '#ffffff', '#0b0d10', false);

    // Draw Admin Free-Cam marker
    if (telemetry.isAdminMode && telemetry.adminCam) {
      const [cx, cy] = worldToCanvas(telemetry.adminCam.x, telemetry.adminCam.z);
      this.drawArrow(ctx, cx, cy, telemetry.adminCam.heading, 10, '#ffffff', '#0b0d10', true);
    }
  }

  /**
   * Draws a clean monochrome heading arrow.
   * Heading convention: 0 faces North (-Z -> canvas up -Y), +heading turns CCW (West -> -X).
   */
  private drawArrow(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    heading: number,
    size: number,
    fill: string,
    stroke: string,
    hollow: boolean,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-heading);

    if (hollow) {
      // Subtle FOV wedge for Admin Free-Cam
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-size * 1.4, -size * 2.5);
      ctx.lineTo(size * 1.4, -size * 2.5);
      ctx.closePath();
      ctx.fill();
    }

    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(size * 0.72, size * 0.85);
    ctx.lineTo(0, size * 0.4);
    ctx.lineTo(-size * 0.72, size * 0.85);
    ctx.closePath();

    if (hollow) {
      ctx.fillStyle = stroke;
      ctx.fill();
      ctx.strokeStyle = fill;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.restore();
  }

  private resizeFullCanvas(): void {
    if (!this.cacheCanvas) return;
    const maxW = Math.min(window.innerWidth * 0.82, 1080);
    const maxH = Math.min(window.innerHeight * 0.76, 780);
    const aspect = this.cacheCanvas.width / this.cacheCanvas.height;

    let w = maxW;
    let h = w / aspect;
    if (h > maxH) {
      h = maxH;
      w = h * aspect;
    }

    this.fullCanvas.width = Math.max(320, Math.round(w));
    this.fullCanvas.height = Math.max(240, Math.round(h));
  }

  private canvasEventToWorld(event: MouseEvent): [number, number] | null {
    if (!this.cacheCanvas) return null;
    const rect = this.fullCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const u = (event.clientX - rect.left) / rect.width;
    const v = (event.clientY - rect.top) / rect.height;
    const cacheX = u * this.cacheCanvas.width;
    const cacheY = v * this.cacheCanvas.height;

    const wx = this.cacheOriginX + cacheX / this.cachePixelsPerMeter;
    const wz = this.cacheOriginZ + cacheY / this.cachePixelsPerMeter;
    return [wx, wz];
  }

  /** Finds the closest point & aligned lane heading on any OSM road near `(wx, wz)`. */
  private findNearestRoad(wx: number, wz: number): TeleportTarget | null {
    if (!this.mapData || this.mapData.roads.length === 0) return null;

    let bestDistSq = ROAD_SNAP_MAX_DIST * ROAD_SNAP_MAX_DIST;
    let bestTarget: TeleportTarget | null = null;

    const roads: readonly OsmRoad[] = this.mapData.roads;
    for (let r = 0; r < roads.length; r++) {
      const road = roads[r];
      const pts = road.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i][0];
        const az = pts[i][1];
        const bx = pts[i + 1][0];
        const bz = pts[i + 1][1];
        const dx = bx - ax;
        const dz = bz - az;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-4) continue;

        let t = ((wx - ax) * dx + (wz - az) * dz) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;

        const px = ax + dx * t;
        const pz = az + dz * t;
        const distSq = (wx - px) * (wx - px) + (wz - pz) * (wz - pz);
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          const heading = Math.atan2(-dx, -dz);
          bestTarget = {
            x: px,
            z: pz,
            heading,
            roadName: road.name || road.type.toUpperCase(),
          };
        }
      }
    }

    return bestTarget;
  }

  private updateHoverLabel(): void {
    if (this.hoverTarget) {
      this.modalHoverEl.textContent = `TELEPORT TO: ${this.hoverTarget.roadName}`;
    } else {
      this.modalHoverEl.textContent = 'CLICK ANY ROAD TO TELEPORT';
    }
  }

  private readonly handleCompactClick = (event: MouseEvent): void => {
    event.stopPropagation();
    this.setExpanded(true);
  };

  private readonly handleCloseClick = (event: MouseEvent): void => {
    event.stopPropagation();
    this.modalCloseBtn.blur();
    this.setExpanded(false);
  };

  private readonly handleBackdropClick = (event: MouseEvent): void => {
    if (event.target === this.modalBackdrop) {
      this.setExpanded(false);
    }
  };

  private readonly handleFullPointerMove = (event: PointerEvent): void => {
    const world = this.canvasEventToWorld(event);
    if (!world) return;
    this.hoverTarget = this.findNearestRoad(world[0], world[1]);
    this.expandedDirty = true;
    this.fullCanvas.style.cursor = this.hoverTarget ? 'crosshair' : 'default';
    this.updateHoverLabel();
  };

  private readonly handleFullPointerLeave = (): void => {
    this.hoverTarget = null;
    this.expandedDirty = true;
    this.updateHoverLabel();
  };

  private readonly handleFullClick = (event: MouseEvent): void => {
    event.stopPropagation();
    const world = this.canvasEventToWorld(event);
    if (!world) return;
    const snapped = this.findNearestRoad(world[0], world[1]);
    if (!snapped) return;

    this.callbacks.onTeleport?.(snapped);
    this.setExpanded(false);
  };
}
