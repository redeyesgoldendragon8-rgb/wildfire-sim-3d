/**
 * compassGizmo.js - Blender-Style 3D Viewport Compass & Live Wind Direction Gizmo
 *
 * Features:
 * - Fixed top-left viewport HUD kept strictly in-frame and visible at all times
 * - Real-time 3D rotation synced with the Three.js camera (like Blender's top-right gizmo)
 * - Depth-sorted N, E, S, W cardinal axis stems and orbs on a 3D projected horizon ring
 * - Live 3D Wind Direction vector arrow with animated flow & cardinal/speed readout badge
 * - Interactive Blender-style drag-to-orbit and click-axis-to-align camera views
 */

import * as THREE from 'three';

export class CompassGizmo {
  constructor(options = {}) {
    this.camera = options.camera;
    this.controls = options.controls;
    this.ui = options.ui;

    // Logical canvas dimensions (CSS px) - generous internal margin prevents clipping
    this.size = 136;
    this.center = this.size / 2; // 68
    this.backdropRadius = 56;
    this.axisRadius = 43;
    this.orbRadius = 11;

    // Reusable Three.js math objects
    this.invCamQuat = new THREE.Quaternion();
    this.tmpVec = new THREE.Vector3();
    this.windVec = new THREE.Vector3();
    this.spherical = new THREE.Spherical();

    // Cardinal 3D world directions on XZ terrain plane:
    // North = -Z, South = +Z, East = +X, West = -X
    // Matches ControlMode unit circle: East = 0°, North = 90°, West = 180°, South = 270°
    this.axes = [
      {
        id: 'N',
        label: 'N',
        dir: new THREE.Vector3(0, 0, -1),
        color: '#ef4444',
        glow: 'rgba(239, 68, 68, 0.55)',
        textColor: '#ffffff',
        solid: true,
        targetTheta: 0
      },
      {
        id: 'E',
        label: 'E',
        dir: new THREE.Vector3(1, 0, 0),
        color: '#22c55e',
        glow: 'rgba(34, 197, 94, 0.45)',
        textColor: '#052e16',
        solid: true,
        targetTheta: -Math.PI / 2
      },
      {
        id: 'S',
        label: 'S',
        dir: new THREE.Vector3(0, 0, 1),
        color: '#ef4444',
        fill: '#151c2c',
        textColor: '#fca5a5',
        solid: false,
        targetTheta: Math.PI
      },
      {
        id: 'W',
        label: 'W',
        dir: new THREE.Vector3(-1, 0, 0),
        color: '#22c55e',
        fill: '#151c2c',
        textColor: '#86efac',
        solid: false,
        targetTheta: Math.PI / 2
      }
    ];

    // Interaction & animation state
    this.isHovered = false;
    this.hoveredAxisId = null;
    this.isDragging = false;
    this.dragMoved = false;
    this.lastPointer = { x: 0, y: 0 };
    this.projectedAxes = [];
    this.snapAnim = null;
    this.lastBadgeText = '';

    this.initDOM();
    this.bindEvents();
  }

  initDOM() {
    this.container = document.createElement('div');
    this.container.id = 'viewport-compass-hud';
    this.container.setAttribute('aria-label', '3D Wind & Orientation Compass');

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'viewport-compass-canvas';
    this.canvas.style.width = `${this.size}px`;
    this.canvas.style.height = `${this.size}px`;
    this.ctx = this.canvas.getContext('2d');
    this.updateCanvasDPR();

    // Live Wind Direction Readout Pill below compass
    this.badge = document.createElement('div');
    this.badge.className = 'viewport-compass-badge';
    this.badge.innerHTML = `
      <span class="viewport-compass-wind-dot"></span>
      <span class="viewport-compass-wind-text">Wind: 90° N</span>
    `;
    this.badgeTextEl = this.badge.querySelector('.viewport-compass-wind-text');

    this.container.appendChild(this.canvas);
    this.container.appendChild(this.badge);
    document.body.appendChild(this.container);
  }

  updateCanvasDPR() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (this.dpr !== dpr) {
      this.dpr = dpr;
      this.canvas.width = Math.round(this.size * dpr);
      this.canvas.height = Math.round(this.size * dpr);
    }
  }

  bindEvents() {
    // Prevent gizmo interactions from leaking through to terrain sculpting / object placement
    const stopProp = (e) => e.stopPropagation();
    this.container.addEventListener('mousedown', stopProp);
    this.container.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;

      this.isDragging = true;
      this.dragMoved = false;
      this.snapAnim = null;
      this.lastPointer.x = e.clientX;
      this.lastPointer.y = e.clientY;
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = 'grabbing';
    });

    this.canvas.addEventListener('pointermove', (e) => {
      e.stopPropagation();
      const rect = this.canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      const distFromCenter = Math.hypot(localX - this.center, localY - this.center);
      this.isHovered = distFromCenter <= this.backdropRadius + 4;

      if (this.isDragging) {
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        if (Math.hypot(dx, dy) > 2) {
          this.dragMoved = true;
        }
        this.lastPointer.x = e.clientX;
        this.lastPointer.y = e.clientY;

        if (this.dragMoved) {
          this.orbitCamera(dx, dy);
        }
        return;
      }

      // Hit-test cardinal axis orbs (front-most first)
      this.hoveredAxisId = this.pickAxisOrb(localX, localY);
      if (this.hoveredAxisId) {
        this.canvas.style.cursor = 'pointer';
      } else if (this.isHovered) {
        this.canvas.style.cursor = 'grab';
      } else {
        this.canvas.style.cursor = 'default';
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      e.stopPropagation();
      if (!this.isDragging) return;
      this.isDragging = false;
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }

      const rect = this.canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      // If clicked without dragging on a cardinal orb, smoothly align view like Blender
      if (!this.dragMoved) {
        const hitId = this.pickAxisOrb(localX, localY);
        if (hitId) {
          const axis = this.axes.find((a) => a.id === hitId);
          if (axis) this.snapToAxis(axis);
        }
      }

      this.hoveredAxisId = this.pickAxisOrb(localX, localY);
      this.canvas.style.cursor = this.hoveredAxisId ? 'pointer' : (this.isHovered ? 'grab' : 'default');
    });

    this.canvas.addEventListener('pointerleave', () => {
      if (!this.isDragging) {
        this.isHovered = false;
        this.hoveredAxisId = null;
        this.canvas.style.cursor = 'default';
      }
    });

    this.container.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    window.addEventListener('resize', () => this.updateCanvasDPR());
  }

  pickAxisOrb(x, y) {
    // Check front-to-back so foreground orbs win overlap
    for (let i = this.projectedAxes.length - 1; i >= 0; i--) {
      const item = this.projectedAxes[i];
      if (Math.hypot(x - item.sx, y - item.sy) <= item.r + 3) {
        return item.axis.id;
      }
    }
    return null;
  }

  orbitCamera(dx, dy) {
    if (!this.camera || !this.controls) return;
    const target = this.controls.target;
    const offset = this.tmpVec.copy(this.camera.position).sub(target);
    this.spherical.setFromVector3(offset);

    this.spherical.theta -= dx * 0.012;
    this.spherical.phi = THREE.MathUtils.clamp(
      this.spherical.phi - dy * 0.012,
      0.08,
      Math.PI * 0.48
    );

    offset.setFromSpherical(this.spherical);
    this.camera.position.copy(target).add(offset);
    this.camera.lookAt(target);
    this.controls.update();
  }

  snapToAxis(axis) {
    if (!this.camera || !this.controls) return;
    const target = this.controls.target;
    const offset = this.tmpVec.copy(this.camera.position).sub(target);
    const startSpherical = new THREE.Spherical().setFromVector3(offset);

    // Shortest angular delta for theta
    let deltaTheta = ((axis.targetTheta - startSpherical.theta + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (deltaTheta < -Math.PI) deltaTheta += Math.PI * 2;

    const targetPhi = THREE.MathUtils.clamp(startSpherical.phi, 0.45, 1.05);

    this.snapAnim = {
      startTime: performance.now(),
      duration: 280,
      startRadius: startSpherical.radius,
      startTheta: startSpherical.theta,
      deltaTheta,
      startPhi: startSpherical.phi,
      targetPhi
    };
  }

  updateSnapAnimation(now) {
    if (!this.snapAnim || !this.camera || !this.controls) return;
    const elapsed = now - this.snapAnim.startTime;
    const t = Math.min(elapsed / this.snapAnim.duration, 1);
    // Cubic ease-out
    const ease = 1 - Math.pow(1 - t, 3);

    const theta = this.snapAnim.startTheta + this.snapAnim.deltaTheta * ease;
    const phi = THREE.MathUtils.lerp(this.snapAnim.startPhi, this.snapAnim.targetPhi, ease);

    this.spherical.set(this.snapAnim.startRadius, phi, theta);
    const offset = this.tmpVec.setFromSpherical(this.spherical);
    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.lookAt(this.controls.target);
    this.controls.update();

    if (t >= 1) {
      this.snapAnim = null;
    }
  }

  /**
   * Project a 3D world direction vector into 2D gizmo space + depth
   */
  projectDir(worldVec) {
    const v = this.tmpVec.copy(worldVec).applyQuaternion(this.invCamQuat);
    return {
      vx: v.x,
      vy: v.y,
      vz: v.z, // +vz = closer to viewer, -vz = behind center
      sx: this.center + v.x * this.axisRadius,
      sy: this.center - v.y * this.axisRadius
    };
  }

  getWindState() {
    const cm = this.ui && this.ui.controlMode;
    const windAngle = cm && typeof cm.windAngle === 'number' ? cm.windAngle : 90;
    const windSpeed = cm && cm.values && typeof cm.values.windSpeed === 'number' ? cm.values.windSpeed : 26;
    const directions = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
    const cardinal = directions[Math.floor(((windAngle + 22.5) % 360) / 45)];
    return { windAngle, windSpeed, cardinal };
  }

  /**
   * Render frame update - call inside main animation loop
   */
  update(now = performance.now()) {
    if (!this.camera || !this.ctx) return;

    this.updateSnapAnimation(now);
    this.updateCanvasDPR();

    // Inverse camera quaternion transforms world vectors into camera view space
    this.invCamQuat.copy(this.camera.quaternion).invert();

    const { windAngle, windSpeed, cardinal } = this.getWindState();

    // Update live text readout pill when changed
    const badgeStr = `Wind: ${windAngle}° ${cardinal} · ${windSpeed} km/h`;
    if (badgeStr !== this.lastBadgeText && this.badgeTextEl) {
      this.lastBadgeText = badgeStr;
      this.badgeTextEl.textContent = badgeStr;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.size, this.size);

    const cx = this.center;
    const cy = this.center;

    // 1. Blender-style Circular Translucent Backdrop
    ctx.save();
    const bgGrad = ctx.createRadialGradient(cx, cy - 12, 6, cx, cy, this.backdropRadius);
    if (this.isHovered || this.isDragging) {
      bgGrad.addColorStop(0, 'rgba(38, 50, 76, 0.86)');
      bgGrad.addColorStop(1, 'rgba(15, 23, 42, 0.78)');
    } else {
      bgGrad.addColorStop(0, 'rgba(28, 36, 56, 0.72)');
      bgGrad.addColorStop(1, 'rgba(12, 17, 30, 0.62)');
    }
    ctx.beginPath();
    ctx.arc(cx, cy, this.backdropRadius, 0, Math.PI * 2);
    ctx.fillStyle = bgGrad;
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = (this.isHovered || this.isDragging)
      ? 'rgba(103, 232, 249, 0.45)'
      : 'rgba(148, 163, 184, 0.22)';
    ctx.stroke();
    ctx.restore();

    // 2. 3D Projected Horizon Compass Ring (XZ ground circle)
    this.drawHorizonRing(ctx);

    // 3. Prepare Depth-Sorted Cardinal Axes
    const axisItems = this.axes.map((axis) => {
      const p = this.projectDir(axis.dir);
      // Perspective scale & alpha cues (like Blender's 3D gizmo)
      const depthFactor = (p.vz + 1) * 0.5; // 0 (back) .. 1 (front)
      const r = this.orbRadius * (0.84 + 0.22 * depthFactor);
      const alpha = 0.48 + 0.52 * depthFactor;
      return {
        type: 'axis',
        z: p.vz,
        axis,
        sx: p.sx,
        sy: p.sy,
        r,
        alpha
      };
    });

    // Store sorted axes for pointer hit-testing
    this.projectedAxes = [...axisItems].sort((a, b) => a.z - b.z);

    // 4. Prepare 3D Wind Vector Item
    const windRad = (windAngle * Math.PI) / 180;
    this.windVec.set(Math.cos(windRad), 0, -Math.sin(windRad));
    const windProj = this.projectDir(this.windVec);

    // Interleave back axes (z < 0), center/wind vector, and front axes (z >= 0)
    const backAxes = this.projectedAxes.filter((item) => item.z < 0);
    const frontAxes = this.projectedAxes.filter((item) => item.z >= 0);

    backAxes.forEach((item) => this.drawAxisItem(ctx, item));

    if (windProj.vz < 0) {
      this.drawWindVector(ctx, windProj, windSpeed, now);
      this.drawCenterPivot(ctx);
    } else {
      this.drawCenterPivot(ctx);
      this.drawWindVector(ctx, windProj, windSpeed, now);
    }

    frontAxes.forEach((item) => this.drawAxisItem(ctx, item));

    ctx.restore();
  }

  drawHorizonRing(ctx) {
    const segments = 64;
    const ringRadius = this.axisRadius;

    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;

      this.tmpVec.set(Math.cos(a0), 0, Math.sin(a0)).applyQuaternion(this.invCamQuat);
      const x0 = this.center + this.tmpVec.x * ringRadius;
      const y0 = this.center - this.tmpVec.y * ringRadius;
      const z0 = this.tmpVec.z;

      this.tmpVec.set(Math.cos(a1), 0, Math.sin(a1)).applyQuaternion(this.invCamQuat);
      const x1 = this.center + this.tmpVec.x * ringRadius;
      const y1 = this.center - this.tmpVec.y * ringRadius;

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = z0 >= 0
        ? 'rgba(203, 213, 225, 0.34)'
        : 'rgba(148, 163, 184, 0.14)';
      ctx.stroke();
    }

    // Intercardinal 45° tick marks (NE, NW, SE, SW)
    const diagAngles = [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4];
    diagAngles.forEach((ang) => {
      this.tmpVec.set(Math.cos(ang), 0, Math.sin(ang)).applyQuaternion(this.invCamQuat);
      const inner = ringRadius - 3.5;
      const outer = ringRadius + 3.5;
      ctx.beginPath();
      ctx.moveTo(this.center + this.tmpVec.x * inner, this.center - this.tmpVec.y * inner);
      ctx.lineTo(this.center + this.tmpVec.x * outer, this.center - this.tmpVec.y * outer);
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = this.tmpVec.z >= 0
        ? 'rgba(226, 232, 240, 0.45)'
        : 'rgba(148, 163, 184, 0.2)';
      ctx.stroke();
    });
  }

  drawCenterPivot(ctx) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(this.center, this.center, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
    ctx.restore();
  }

  drawAxisItem(ctx, item) {
    const { axis, sx, sy, r, alpha } = item;
    const isHovered = this.hoveredAxisId === axis.id;
    const cx = this.center;
    const cy = this.center;

    ctx.save();
    ctx.globalAlpha = isHovered ? 1 : alpha;

    // Axis Stem from center to orb edge
    const dx = sx - cx;
    const dy = sy - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > r + 2) {
      const trimX = sx - (dx / dist) * r;
      const trimY = sy - (dy / dist) * r;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(trimX, trimY);
      ctx.lineWidth = axis.solid ? 2.4 : 1.5;
      ctx.strokeStyle = axis.color;
      ctx.stroke();
    }

    // Axis Orb
    ctx.beginPath();
    ctx.arc(sx, sy, isHovered ? r + 1.5 : r, 0, Math.PI * 2);

    if (axis.solid) {
      if (axis.glow) {
        ctx.shadowColor = axis.glow;
        ctx.shadowBlur = isHovered ? 12 : 6;
      }
      ctx.fillStyle = axis.color;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = isHovered ? 2 : 1.2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.stroke();
    } else {
      ctx.fillStyle = axis.fill;
      ctx.fill();
      ctx.lineWidth = isHovered ? 2.4 : 1.8;
      ctx.strokeStyle = axis.color;
      ctx.stroke();
    }

    // Axis Letter Label (N, E, S, W)
    ctx.font = `800 ${Math.round(r * 1.05)}px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isHovered && !axis.solid ? '#ffffff' : axis.textColor;
    ctx.fillText(axis.label, sx, sy + 0.5);

    ctx.restore();
  }

  drawWindVector(ctx, windProj, windSpeed, now) {
    const cx = this.center;
    const cy = this.center;

    // Keep arrow tip slightly inside the cardinal orb ring so labels are never covered
    const maxTipLen = this.axisRadius - this.orbRadius - 3; // ~29px
    const maxTailLen = 15;

    const tipX = cx + windProj.vx * maxTipLen;
    const tipY = cy - windProj.vy * maxTipLen;
    const tailX = cx - windProj.vx * maxTailLen;
    const tailY = cy + windProj.vy * maxTailLen;

    const dx = tipX - tailX;
    const dy = tipY - tailY;
    const totalLen = Math.hypot(dx, dy);

    ctx.save();
    const depthAlpha = 0.72 + 0.28 * ((windProj.vz + 1) * 0.5);
    ctx.globalAlpha = depthAlpha;

    // Glowing Cyan Wind Shaft
    ctx.shadowColor = '#06b6d4';
    ctx.shadowBlur = 9;
    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.lineTo(tipX, tipY);
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#22d3ee';
    ctx.stroke();

    // Animated flowing wind pulse dots moving from upwind tail -> downwind tip
    if (totalLen > 8) {
      const speedNorm = 0.6 + (windSpeed / 50) * 1.8; // Faster flow at higher wind km/h
      const pulseCount = 2;
      ctx.shadowBlur = 4;
      for (let i = 0; i < pulseCount; i++) {
        const phase = ((now * 0.001 * speedNorm) + i / pulseCount) % 1;
        const px = tailX + dx * phase;
        const py = tailY + dy * phase;
        ctx.beginPath();
        ctx.arc(px, py, 2.1, 0, Math.PI * 2);
        ctx.fillStyle = '#ecfeff';
        ctx.fill();
      }
    }

    // Directional Arrowhead at downwind tip
    if (totalLen > 5) {
      const ux = dx / totalLen;
      const uy = dy / totalLen;
      const px = -uy;
      const py = ux;

      const headLen = Math.min(9.5, totalLen * 0.42);
      const headHalfW = Math.min(5.8, totalLen * 0.28);

      const tipPeakX = tipX + ux * 2.5;
      const tipPeakY = tipY + uy * 2.5;
      const baseX = tipPeakX - ux * headLen;
      const baseY = tipPeakY - uy * headLen;

      ctx.shadowColor = '#22d3ee';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(tipPeakX, tipPeakY);
      ctx.lineTo(baseX + px * headHalfW, baseY + py * headHalfW);
      ctx.lineTo(baseX + ux * (headLen * 0.22), baseY + uy * (headLen * 0.22));
      ctx.lineTo(baseX - px * headHalfW, baseY - py * headHalfW);
      ctx.closePath();
      ctx.fillStyle = '#67e8f9';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#ecfeff';
      ctx.stroke();
    } else {
      // Foreshortened head-on / tail-on orb indicator
      const orbR = windProj.vz >= 0 ? 5.2 : 3.6;
      ctx.beginPath();
      ctx.arc(tipX, tipY, orbR, 0, Math.PI * 2);
      ctx.fillStyle = '#67e8f9';
      ctx.fill();
    }

    ctx.restore();
  }
}

export function initCompassGizmo(options) {
  return new CompassGizmo(options);
}
