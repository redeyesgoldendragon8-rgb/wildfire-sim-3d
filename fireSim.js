/**
 * fireSim.js - Modular Grid-Based Wildfire Simulation Engine & Playback HUD
 *
 * Specifications:
 * - Strictly operates ONLY on placed objects in the 12x12 grid; empty cells (null) have no stats,
 *   never ignite, and never conduct or accumulate heat.
 * - Reads live environmental variables from ControlMode:
 *   temperature (750–1472°F), humidity (0–100%), fuelMoisture (2–35%), windSpeed (2–50 km/h), windAngle (0–360°)
 * - Computes live Effective Ignition Threshold, Effective Heat Output, Effective Fuel Load,
 *   Directional Wind Multiplier (up to 3.0x downwind at 50 km/h, 0.3x upwind), diagonal 1/√2 scaling,
 *   sculpted terrain uphill/downhill slope modifier, and passive unburned heat cooling.
 * - Handles Propane Tank 2-cell radial blast heat bursts & chain detonations.
 * - Provides top-center Play / Pause / Reset HUD controls.
 */

import * as THREE from 'three';
import { SimTimer } from './simTimer.js';
import { initHelicopterSystem } from './helicopterSystem.js';

let GRID_DIVISIONS = 12;
let HALF_GRID = GRID_DIVISIONS / 2; // 6
const PASSIVE_COOLING_RATE = 22;      // °F/sec lost when an unburned object receives zero neighbor heat
const PROPANE_BLAST_RADIUS = 2.5;     // ~2-cell blast radius (covers orthogonal & diagonal 2-cell ring)
const PROPANE_BASE_BLAST_HEAT = 780;  // Instant °F spike at dist=1 (chains propane & ignites nearby fuels)
const POND_DAMPENING_MULTIPLIER = 1.25; // +25% ignition resistance on 8 neighbors of an undried pond
const WET_RETARDANT_DURATION = 12.0;    // 12-second helicopter water-drop retardant duration
const WET_TARGET_MULTIPLIER = 1.5;      // 1.5x ignition threshold on direct drop cell
const WET_MIST_MULTIPLIER = 1.2;        // 1.2x mist cooling threshold on 8 immediate neighbors

/**
 * Exact Base Object Stats calibrated to ControlMode defaults:
 * Temp = 1111°F, Humidity = 50%, Fuel Moisture = 18.5%, Wind Speed = 26 km/h, Wind Direction = 90° N
 */
export const BASE_OBJECT_STATS = {
  tallgrass: {
    ignitionThreshold: 400,
    fuelLoad: 5,
    heatOutput: 90,
    moistureSensitivity: 1.5,
    isFirebreak: false
  },
  wildflower: {
    ignitionThreshold: 420,
    fuelLoad: 4,
    heatOutput: 75,
    moistureSensitivity: 1.5,
    isFirebreak: false
  },
  slashpile: {
    ignitionThreshold: 480,
    fuelLoad: 14,
    heatOutput: 180,
    moistureSensitivity: 1.0,
    isFirebreak: false
  },
  brush: {
    ignitionThreshold: 500,
    fuelLoad: 12,
    heatOutput: 130,
    moistureSensitivity: 1.1,
    isFirebreak: false
  },
  tree: {
    ignitionThreshold: 580,
    fuelLoad: 35,
    heatOutput: 170,
    moistureSensitivity: 0.7,
    isFirebreak: false
  },
  log: {
    ignitionThreshold: 600,
    fuelLoad: 25,
    heatOutput: 140,
    moistureSensitivity: 1.0,
    isFirebreak: false
  },
  logpile: {
    ignitionThreshold: 620,
    fuelLoad: 45,
    heatOutput: 210,
    moistureSensitivity: 1.0,
    isFirebreak: false
  },
  house: {
    ignitionThreshold: 680,
    fuelLoad: 60,
    heatOutput: 240,
    moistureSensitivity: 0.5,
    isFirebreak: false
  },
  cabin: {
    ignitionThreshold: 580,
    fuelLoad: 55,
    heatOutput: 165,
    moistureSensitivity: 0.85,
    isFirebreak: false
  },
  pond: {
    ignitionThreshold: 900,
    fuelLoad: 20,
    heatOutput: 0,
    moistureSensitivity: 1.2,
    isFirebreak: false,
    isWaterBody: true
  },
  propane: {
    ignitionThreshold: 450,
    fuelLoad: 2,
    heatOutput: 550,
    moistureSensitivity: 0.0,
    isFirebreak: false,
    explosive: true
  },
  campfire: {
    ignitionThreshold: 0,
    fuelLoad: 300,
    heatOutput: 120,
    moistureSensitivity: 0.0,
    isFirebreak: false,
    autoIgnite: true
  },
  boulder: {
    ignitionThreshold: Infinity,
    fuelLoad: 0,
    heatOutput: 0,
    moistureSensitivity: 0.0,
    isFirebreak: true
  },
  rockwall: {
    ignitionThreshold: Infinity,
    fuelLoad: 0,
    heatOutput: 0,
    moistureSensitivity: 0.0,
    isFirebreak: true
  },
  helipad: {
    ignitionThreshold: Infinity,
    fuelLoad: 0,
    heatOutput: 0,
    moistureSensitivity: 0.0,
    isFirebreak: true
  }
};

// 8-directional neighbor offsets (orthogonal + diagonal)
const NEIGHBOR_OFFSETS = [
  [-1, -1], [0, -1], [1, -1],
  [-1,  0],          [1,  0],
  [-1,  1], [0,  1], [1,  1]
];

export class FireSimulation {
  constructor(options = {}) {
    this.objectManager = options.objectManager;
    this.ui = options.ui;
    this.fireVFX = options.fireVFX;
    this.audio = options.audio || null;

    if (this.fireVFX && typeof this.fireVFX.setObjectManager === 'function') {
      this.fireVFX.setObjectManager(this.objectManager);
    }

    this.isRunning = false;
    this.isBurnoutCooldown = false;
    this.speedMultiplier = 1.0;
    this.vfxClockMs = 0;
    this.timer = new SimTimer();

    // 12x12 simulation state grid: strictly `null` for empty grid cells!
    this.simGrid = Array.from({ length: GRID_DIVISIONS }, () =>
      Array(GRID_DIVISIONS).fill(null)
    );

    // Reusable scratch buffer for incoming neighbor heat per tick (zero GC allocations)
    this.pendingHeat = Array.from({ length: GRID_DIVISIONS }, () =>
      new Float64Array(GRID_DIVISIONS)
    );

    // Wildland Firefighting Helicopter System (tied to Helipads & Ponds)
    this.helicopterSystem = initHelicopterSystem({
      scene: this.fireVFX ? this.fireVFX.scene : null,
      objectManager: this.objectManager,
      fireSim: this,
      fireVFX: this.fireVFX,
      audio: this.audio
    });

    this.initHUD();
  }

  /**
   * Build floating top-center Play / Pause / Reset HUD bar
   */
  initHUD() {
    this.hudEl = document.createElement('div');
    this.hudEl.id = 'sim-playback-hud';

    // Status pill (dot + label)
    const statusBadge = document.createElement('div');
    statusBadge.className = 'sim-status-badge';

    this.statusDotEl = document.createElement('span');
    this.statusDotEl.className = 'sim-status-dot paused';

    this.statusTextEl = document.createElement('span');
    this.statusTextEl.className = 'sim-status-text';
    this.statusTextEl.textContent = 'PAUSED';

    statusBadge.appendChild(this.statusDotEl);
    statusBadge.appendChild(this.statusTextEl);

    // Play / Pause button
    this.playPauseBtn = document.createElement('button');
    this.playPauseBtn.type = 'button';
    this.playPauseBtn.className = 'sim-hud-btn play-btn';
    this.playPauseBtn.innerHTML = '<span class="sim-btn-icon">▶</span><span class="sim-btn-label">Play</span>';
    this.playPauseBtn.title = 'Start or pause fire spread simulation';

    // Reset button
    this.resetBtn = document.createElement('button');
    this.resetBtn.type = 'button';
    this.resetBtn.className = 'sim-hud-btn reset-btn';
    this.resetBtn.innerHTML = '<span class="sim-btn-icon">↺</span><span class="sim-btn-label">Reset</span>';
    this.resetBtn.title = 'Reset fire, heat, and charred objects without deleting placements';

    // Simulation Speed Multiplier controls (1x, 1.5x, 2x)
    const speedGroup = document.createElement('div');
    speedGroup.className = 'sim-speed-group';
    speedGroup.setAttribute('role', 'group');
    speedGroup.setAttribute('aria-label', 'Simulation Speed');

    this.speedButtons = [];
    const speedSteps = [
      { value: 1.0, label: '1x' },
      { value: 1.5, label: '1.5x' },
      { value: 2.0, label: '2x' }
    ];
    speedSteps.forEach(({ value, label }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sim-hud-btn sim-speed-btn${value === this.speedMultiplier ? ' active' : ''}`;
      btn.textContent = label;
      btn.dataset.speed = String(value);
      btn.title = `Set simulation speed to ${label}`;
      btn.addEventListener('click', () => {
        this.setSpeedMultiplier(value);
      });
      speedGroup.appendChild(btn);
      this.speedButtons.push(btn);
    });

    // Publish Preset button (pauses simulation & opens Cloud Publish modal)
    this.publishBtn = document.createElement('button');
    this.publishBtn.type = 'button';
    this.publishBtn.className = 'sim-hud-btn publish-btn';
    this.publishBtn.innerHTML = '<span class="sim-btn-icon">☁️</span><span class="sim-btn-label">Publish</span>';
    this.publishBtn.title = 'Save and publish current map to the Cloud Preset Library';
    this.publishBtn.addEventListener('click', () => {
      this.setRunning(false, 'manual');
      if (typeof this.onOpenPublish === 'function') {
        this.onOpenPublish();
      }
    });

    // Menu button (pauses simulation & opens Main Menu overlay)
    this.menuBtn = document.createElement('button');
    this.menuBtn.type = 'button';
    this.menuBtn.className = 'sim-hud-btn menu-btn';
    this.menuBtn.innerHTML = '<span class="sim-btn-icon">☰</span><span class="sim-btn-label">Menu</span>';
    this.menuBtn.title = 'Pause simulation and return to Main Menu';
    this.menuBtn.addEventListener('click', () => {
      this.setRunning(false, 'manual');
      if (typeof this.onOpenMenu === 'function') {
        this.onOpenMenu();
      }
    });

    this.hudEl.appendChild(statusBadge);
    this.hudEl.appendChild(this.timer.getElement());
    this.hudEl.appendChild(this.playPauseBtn);
    this.hudEl.appendChild(this.resetBtn);
    this.hudEl.appendChild(speedGroup);
    this.hudEl.appendChild(this.publishBtn);
    this.hudEl.appendChild(this.menuBtn);
    document.body.appendChild(this.hudEl);

    // Isolate HUD pointer events from 3D canvas / OrbitControls / sculpting / build placement
    const stopProp = (e) => e.stopPropagation();
    this.hudEl.addEventListener('pointerdown', stopProp);
    this.hudEl.addEventListener('mousedown', stopProp);
    this.hudEl.addEventListener('touchstart', stopProp, { passive: true });
    this.hudEl.addEventListener('wheel', stopProp, { passive: true });
    this.hudEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    this.playPauseBtn.addEventListener('click', () => {
      this.setRunning(!this.isRunning);
    });

    this.resetBtn.addEventListener('click', () => {
      this.reset();
    });
  }

  setOnOpenMenu(callback) {
    this.onOpenMenu = callback;
  }

  setOnOpenPublish(callback) {
    this.onOpenPublish = callback;
  }

  /**
   * Set active simulation playback speed multiplier (1.0, 1.5, or 2.0)
   */
  setSpeedMultiplier(mult) {
    const valid = [1.0, 1.5, 2.0].includes(mult) ? mult : 1.0;
    this.speedMultiplier = valid;
    if (this.speedButtons) {
      this.speedButtons.forEach((btn) => {
        btn.classList.toggle('active', parseFloat(btn.dataset.speed) === valid);
      });
    }
  }

  /**
   * Count how many placed objects are actively burning with real flames (excludes boiling/steaming ponds)
   */
  countActiveFlameCells() {
    let count = 0;
    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = this.simGrid[x][z];
        if (cell && cell.state === 'BURNING' && !cell.baseStats.isWaterBody) {
          count++;
        }
      }
    }
    return count;
  }

  /**
   * Resize simulation grid & helicopter airspace cleanly (6x6, 12x12, 24x24, 32x32)
   */
  resizeGrid(newGridSize) {
    const size = Number(newGridSize) || 12;
    this.resetTimer();
    if (this.fireVFX) this.fireVFX.clearAllEffects();
    if (this.audio) this.audio.stopAll();

    GRID_DIVISIONS = size;
    HALF_GRID = size / 2;

    this.simGrid = Array.from({ length: GRID_DIVISIONS }, () =>
      Array(GRID_DIVISIONS).fill(null)
    );
    this.pendingHeat = Array.from({ length: GRID_DIVISIONS }, () =>
      new Float64Array(GRID_DIVISIONS)
    );

    if (this.helicopterSystem && typeof this.helicopterSystem.resizeGrid === 'function') {
      this.helicopterSystem.resizeGrid(size);
    }
  }

  /**
   * Toggle simulation running/paused state and refresh HUD visuals
   * @param {boolean} running
   * @param {'manual'|'burnout'|'reset'} reason
   */
  setRunning(running, reason = 'manual') {
    this.isRunning = Boolean(running);
    this.isBurnoutCooldown = false;

    if (this.isRunning) {
      this.timer.isBurnoutComplete = false;
      const burningNow = this.countActiveFlameCells();
      this.timer.hasHadActiveFire = burningNow > 0;

      this.playPauseBtn.classList.add('active');
      this.playPauseBtn.innerHTML = '<span class="sim-btn-icon">⏸</span><span class="sim-btn-label">Pause</span>';

      if (burningNow > 0) {
        this.statusDotEl.className = 'sim-status-dot running';
        this.statusTextEl.textContent = 'RUNNING';
        this.timer.setVisualState('running');
      } else {
        this.statusDotEl.className = 'sim-status-dot waiting';
        this.statusTextEl.textContent = 'WAITING';
        this.timer.setVisualState('waiting');
      }
    } else {
      this.playPauseBtn.classList.remove('active');
      this.playPauseBtn.innerHTML = '<span class="sim-btn-icon">▶</span><span class="sim-btn-label">Play</span>';
      this.timer.hasHadActiveFire = false;

      if (reason === 'burnout') {
        this.timer.isBurnoutComplete = true;
        this.statusDotEl.className = 'sim-status-dot burnout';
        this.statusTextEl.textContent = 'BURNOUT';
        this.timer.setVisualState('burnout');
      } else {
        if (reason === 'reset') {
          this.timer.isBurnoutComplete = false;
        }
        this.statusDotEl.className = 'sim-status-dot paused';
        this.statusTextEl.textContent = 'PAUSED';
        this.timer.setVisualState('paused');
      }
    }
  }

  /**
   * Public timer accessors for DevTools & Clean Slate History
   */
  getElapsedTime() {
    return this.timer.elapsedTime;
  }

  getFormattedTime() {
    return this.timer.getFormatted();
  }

  setElapsedTime(seconds) {
    this.timer.setElapsedTime(seconds);
  }

  resetTimer() {
    this.setRunning(false, 'reset');
    this.setSpeedMultiplier(1.0);
    this.vfxClockMs = 0;
    this.timer.reset();
    if (this.helicopterSystem) {
      this.helicopterSystem.waterWaitQueue.length = 0;
    }
  }

  /**
   * Reset all placed objects to unburned (campfires back to full-fuel burning), reset timer to 0.0s, and restore 3D visuals
   */
  reset() {
    this.resetTimer();

    if (this.fireVFX) {
      this.fireVFX.clearAllEffects();
    }
    if (this.audio) {
      this.audio.stopAll();
    }

    const env = this.readEnvironment();

    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = this.simGrid[x][z];
        if (!cell) continue;

        const stats = cell.baseStats;
        cell.state = stats.autoIgnite ? 'BURNING' : 'UNBURNED';
        cell.accumulatedHeat = 0;
        cell.burnProgress = 0;
        cell.hasExploded = false;
        cell.reservedByHelicopterId = null;
        cell.wetRetardantTimer = 0;
        cell.wetMistTimer = 0;
        cell.ignitedAt = stats.autoIgnite ? 0 : null;
        cell.burnedAt = null;
        this.refreshEffectiveStats(cell, env);
      }
    }

    this.applyPondDampeningAura();

    if (this.helicopterSystem) {
      this.helicopterSystem.reset();
    }

    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = this.simGrid[x][z];
        if (!cell) continue;
        if (
          cell.type === 'propane' &&
          this.objectManager &&
          typeof this.objectManager.setCellMeshVariant === 'function'
        ) {
          const restoredMesh = this.objectManager.setCellMeshVariant(cell.cellX, cell.cellZ, 'propane');
          if (restoredMesh) {
            cell.mesh = restoredMesh;
            if (this.fireVFX) {
              this.fireVFX.ensureMeshPrepared(cell.mesh);
            }
          }
        }
        if (this.fireVFX && cell.mesh) {
          this.fireVFX.restoreMeshAppearance(cell.mesh);
          this.fireVFX.updateMeshAppearance(cell);
        }
      }
    }
  }

  /**
   * Read live environmental parameters from ControlMode
   */
  readEnvironment() {
    const cm = this.ui && this.ui.controlMode;
    const vals = (cm && cm.values) || {};
    const windDirection = cm && typeof cm.windAngle === 'number' ? cm.windAngle : 90;

    return {
      temperature: typeof vals.temperature === 'number' ? vals.temperature : 1111,
      humidity: typeof vals.humidity === 'number' ? vals.humidity : 50,
      fuelMoisture: typeof vals.fuelMoisture === 'number' ? vals.fuelMoisture : 18.5,
      windSpeed: typeof vals.windSpeed === 'number' ? vals.windSpeed : 26,
      windDirection
    };
  }

  /**
   * Compute live Effective Ignition Threshold, Effective Heat Output, Effective Fuel Load, & Remaining Fuel
   */
  refreshEffectiveStats(cell, env) {
    const base = cell.baseStats;

    if (base.isFirebreak || !Number.isFinite(base.ignitionThreshold)) {
      cell.rawEffectiveIgnition = Infinity;
      cell.effectiveIgnition = Infinity;
      cell.isDampenedByPond = false;
      cell.effectiveHeatOutput = 0;
      cell.effectiveFuelLoad = 0;
      cell.remainingFuel = 0;
      return;
    }

    const moistureFactor = 1 + ((env.fuelMoisture - 18.5) / 35) * base.moistureSensitivity;
    const humidityIgnFactor = 1 + (env.humidity - 50) / 200;
    cell.rawEffectiveIgnition = Math.max(0, base.ignitionThreshold * moistureFactor * humidityIgnFactor);
    cell.effectiveIgnition = cell.isDampenedByPond
      ? cell.rawEffectiveIgnition * POND_DAMPENING_MULTIPLIER
      : cell.rawEffectiveIgnition;

    const tempFactor = env.temperature / 1111;
    const humidityHeatFactor = 1 - (env.humidity - 50) / 250;
    cell.effectiveHeatOutput = Math.max(0, base.heatOutput * tempFactor * humidityHeatFactor);

    const fuelMoistureDurationFactor = 1 + (env.fuelMoisture - 18.5) / 80;
    const waterTempDurationFactor = base.isWaterBody ? (1111 / Math.max(1, env.temperature)) : 1;
    cell.effectiveFuelLoad = Math.max(
      0.05,
      base.fuelLoad * fuelMoistureDurationFactor * waterTempDurationFactor
    );

    if (cell.state === 'BURNED') {
      cell.remainingFuel = 0;
    } else {
      cell.remainingFuel = Math.max(0, (1 - cell.burnProgress) * cell.effectiveFuelLoad);
    }
  }

  /**
   * Apply flat +25% (1.25x) Effective Ignition Threshold bonus to all 8 neighbors of any undried Pond
   * (active while Pond is UNBURNED or BOILING/BURNING; removed once Pond transitions to BURNED/DRIED OUT)
   */
  applyPondDampeningAura() {
    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = this.simGrid[x][z];
        if (!cell || cell.baseStats.isFirebreak || !Number.isFinite(cell.rawEffectiveIgnition)) {
          continue;
        }

        let hasActiveAdjacentPond = false;
        for (let n = 0; n < NEIGHBOR_OFFSETS.length; n++) {
          const nx = x + NEIGHBOR_OFFSETS[n][0];
          const nz = z + NEIGHBOR_OFFSETS[n][1];
          if (nx < 0 || nx >= GRID_DIVISIONS || nz < 0 || nz >= GRID_DIVISIONS) continue;

          const neighbor = this.simGrid[nx][nz];
          if (neighbor && neighbor.baseStats.isWaterBody && neighbor.state !== 'BURNED') {
            hasActiveAdjacentPond = true;
            break;
          }
        }

        cell.isDampenedByPond = hasActiveAdjacentPond;
        const pondMult = hasActiveAdjacentPond ? POND_DAMPENING_MULTIPLIER : 1.0;
        const wetMult = (cell.wetRetardantTimer || 0) > 0
          ? WET_TARGET_MULTIPLIER
          : ((cell.wetMistTimer || 0) > 0 ? WET_MIST_MULTIPLIER : 1.0);

        cell.effectiveIgnition = cell.rawEffectiveIgnition * pondMult * wetMult;
      }
    }
  }

  /**
   * Consume a fraction of a Pond's water when a Helicopter fills its Bambi Bucket (25% per dip = 4 drops per pond)
   */
  consumePondWater(pondCell, fraction = 0.25) {
    if (!pondCell || !pondCell.baseStats.isWaterBody || pondCell.state === 'BURNED') return;

    pondCell.burnProgress = Math.min(1, (pondCell.burnProgress || 0) + fraction);
    if (pondCell.burnProgress >= 0.999) {
      pondCell.burnProgress = 1;
      pondCell.remainingFuel = 0;
      pondCell.state = 'BURNED';
      pondCell.reservedByHelicopterId = null;
      if (pondCell.ignitedAt === null) {
        pondCell.ignitedAt = this.timer.elapsedTime;
      }
      pondCell.burnedAt = this.timer.elapsedTime;
    } else {
      pondCell.remainingFuel = Math.max(0, (1 - pondCell.burnProgress) * pondCell.effectiveFuelLoad);
    }

    this.applyPondDampeningAura();
  }

  /**
   * Apply Helicopter Bambi Bucket water drop onto target cell:
   * - Extinguishes BURNING -> UNBURNED (preserving remaining fuel / burnProgress)
   * - Resets accumulatedHeat to 0
   * - Applies 12-second Wet Retardant Buff (1.5x on target, 1.2x mist cooling on 8 neighbors)
   */
  applyWaterDrop(targetCell) {
    if (!targetCell || targetCell.baseStats.isFirebreak || targetCell.baseStats.isWaterBody) return;

    if (targetCell.state === 'BURNING') {
      targetCell.state = 'UNBURNED';
      targetCell.IgnitedThisTick = false;
      if (this.fireVFX) {
        this.fireVFX.removePlume(targetCell.key);
      }
    }

    if (targetCell.state === 'UNBURNED') {
      targetCell.accumulatedHeat = 0;
      targetCell.wetRetardantTimer = WET_RETARDANT_DURATION;
    }

    // Apply 12s 1.2x mist cooling buff & partial heat knockdown to 8 immediate neighbors
    for (let n = 0; n < NEIGHBOR_OFFSETS.length; n++) {
      const nx = targetCell.cellX + NEIGHBOR_OFFSETS[n][0];
      const nz = targetCell.cellZ + NEIGHBOR_OFFSETS[n][1];
      if (nx < 0 || nx >= GRID_DIVISIONS || nz < 0 || nz >= GRID_DIVISIONS) continue;

      const neighbor = this.simGrid[nx][nz];
      if (!neighbor || neighbor.baseStats.isFirebreak || neighbor.baseStats.isWaterBody) continue;
      if (neighbor.state === 'UNBURNED') {
        neighbor.wetMistTimer = Math.max(neighbor.wetMistTimer || 0, WET_RETARDANT_DURATION);
        neighbor.accumulatedHeat *= 0.65;
      }
    }

    this.applyPondDampeningAura();
  }

  /**
   * Sync simulation grid strictly with placed objects in objectManager.grid.
   * Empty grid cells remain strictly `null`.
   */
  syncGridWithObjects(env) {
    if (!this.objectManager || !this.objectManager.grid) return;
    const objGrid = this.objectManager.grid;

    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const placed = objGrid[x] && objGrid[x][z];
        const hasValidObject = Boolean(
          placed &&
          placed.hasObject &&
          placed.type &&
          placed.mesh &&
          BASE_OBJECT_STATS[placed.type]
        );

        if (!hasValidObject) {
          // Empty grid cell: remove any prior state/VFX and keep strictly null
          if (this.simGrid[x][z]) {
            if (this.fireVFX) {
              this.fireVFX.removePlume(this.simGrid[x][z].key);
              this.fireVFX.removeCellEmberCarpet(this.simGrid[x][z].key);
            }
            this.simGrid[x][z] = null;
          }
          continue;
        }

        const existing = this.simGrid[x][z];
        if (!existing || existing.mesh !== placed.mesh || existing.type !== placed.type) {
          if (existing && this.fireVFX) {
            this.fireVFX.removePlume(existing.key);
            this.fireVFX.removeCellEmberCarpet(existing.key);
          }

          const baseStats = BASE_OBJECT_STATS[placed.type];
          const worldX = x - HALF_GRID + 0.5;
          const worldZ = z - HALF_GRID + 0.5;

          const newCell = {
            key: `${x},${z}`,
            cellX: x,
            cellZ: z,
            worldX,
            worldZ,
            terrainY: placed.mesh.position.y,
            type: placed.type,
            mesh: placed.mesh,
            baseStats,
            state: baseStats.autoIgnite ? 'BURNING' : 'UNBURNED',
            accumulatedHeat: 0,
            burnProgress: 0,
            remainingFuel: baseStats.fuelLoad,
            effectiveIgnition: baseStats.ignitionThreshold,
            effectiveHeatOutput: baseStats.heatOutput,
            effectiveFuelLoad: baseStats.fuelLoad,
            hasExploded: false,
            reservedByHelicopterId: null,
            wetRetardantTimer: 0,
            wetMistTimer: 0,
            ignitedAt: baseStats.autoIgnite ? this.timer.elapsedTime : null,
            burnedAt: null,
            seed: Math.random() * 100
          };

          this.refreshEffectiveStats(newCell, env);
          if (this.fireVFX) {
            this.fireVFX.ensureMeshPrepared(newCell.mesh);
          }
          this.simGrid[x][z] = newCell;
        } else {
          existing.terrainY = placed.mesh.position.y;
          this.refreshEffectiveStats(existing, env);
        }
      }
    }

    this.applyPondDampeningAura();
  }

  /**
   * Ignite an unburned cell and queue explosive detonation if applicable (propane)
   */
  igniteCell(cell, explosionQueue, eventTimestamp) {
    if (!cell || cell.state !== 'UNBURNED' || cell.baseStats.isFirebreak) return;
    cell.state = 'BURNING';
    cell.burnProgress = 0;
    cell.IgnitedThisTick = true;
    cell.ignitedAt = eventTimestamp;
    cell.burnedAt = null;

    if (cell.baseStats.explosive && !cell.hasExploded) {
      cell.hasExploded = true;
      explosionQueue.push(cell);
    } else if (this.audio && !cell.baseStats.isWaterBody) {
      this.audio.playIgnition(cell.type);
    }
  }

  /**
   * Process Propane Tank radial heat burst & chain explosions across a 2-cell blast radius
   */
  processExplosionQueue(explosionQueue, env, windDirX, windDirZ, eventTimestamp) {
    while (explosionQueue.length > 0) {
      const source = explosionQueue.shift();
      const terrainY = source.mesh ? source.mesh.position.y : source.terrainY;

      // Swap intact propane tank mesh to the charcoaled exploded gasoline mesh on detonation
      if (
        source.type === 'propane' &&
        this.objectManager &&
        typeof this.objectManager.setCellMeshVariant === 'function'
      ) {
        const explodedMesh = this.objectManager.setCellMeshVariant(source.cellX, source.cellZ, 'explodedGasoline');
        if (explodedMesh) {
          source.mesh = explodedMesh;
          if (this.fireVFX) {
            this.fireVFX.ensureMeshPrepared(explodedMesh);
          }
        }
      }

      if (this.audio) {
        this.audio.playPropaneExplosion();
      }
      if (this.fireVFX) {
        this.fireVFX.triggerExplosion(
          source.worldX,
          terrainY,
          source.worldZ,
          windDirX,
          windDirZ,
          env.windSpeed
        );
      }

      const tempScale = env.temperature / 1111;

      for (let nx = 0; nx < GRID_DIVISIONS; nx++) {
        for (let nz = 0; nz < GRID_DIVISIONS; nz++) {
          if (nx === source.cellX && nz === source.cellZ) continue;
          const target = this.simGrid[nx][nz];
          if (!target || target.state !== 'UNBURNED' || target.baseStats.isFirebreak) continue;

          const dx = nx - source.cellX;
          const dz = nz - source.cellZ;
          const dist = Math.hypot(dx, dz);
          if (dist > PROPANE_BLAST_RADIUS) continue;

          // Radial falloff across the 2-cell blast radius + mild downwind boost
          const falloff = Math.max(0.25, 1 - (dist - 1) * 0.28);
          const align = (dx / dist) * windDirX + (dz / dist) * windDirZ;
          const windBlastFactor = Math.max(0.75, 1 + align * (env.windSpeed / 100));

          const blastHeat = PROPANE_BASE_BLAST_HEAT * falloff * tempScale * windBlastFactor;
          target.accumulatedHeat += blastHeat;

          if (target.accumulatedHeat >= target.effectiveIgnition) {
            this.igniteCell(target, explosionQueue, eventTimestamp);
          }
        }
      }
    }
  }

  /**
   * Advance one simulation step when Play is active and at least 1 fire is burning.
   * Returns the latest sub-frame burnout timestamp if any cell burned out on this tick (else null).
   */
  stepSimulation(dt, env) {
    const startElapsed = this.timer.elapsedTime;
    this.timer.addDelta(dt);
    const tickEndElapsed = this.timer.elapsedTime;

    const windRad = (env.windDirection * Math.PI) / 180;
    // 90° = North (-Z), 0° = East (+X)
    const windDirX = Math.cos(windRad);
    const windDirZ = -Math.sin(windRad);

    // Clear incoming heat accumulator & tick down active Wet Retardant / Mist timers
    for (let x = 0; x < GRID_DIVISIONS; x++) {
      this.pendingHeat[x].fill(0);
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const c = this.simGrid[x][z];
        if (!c) continue;
        if (c.wetRetardantTimer > 0) c.wetRetardantTimer = Math.max(0, c.wetRetardantTimer - dt);
        if (c.wetMistTimer > 0) c.wetMistTimer = Math.max(0, c.wetMistTimer - dt);
      }
    }

    // 1. Directional Heat Transfer from every currently BURNING object to its 8 neighbors
    for (let sx = 0; sx < GRID_DIVISIONS; sx++) {
      for (let sz = 0; sz < GRID_DIVISIONS; sz++) {
        const source = this.simGrid[sx][sz];
        if (!source || source.state !== 'BURNING') continue;
        source.IgnitedThisTick = false;

        const heatRate = source.effectiveHeatOutput;
        if (heatRate <= 0) continue;

        const sourceY = source.mesh ? source.mesh.position.y : source.terrainY;

        for (let n = 0; n < NEIGHBOR_OFFSETS.length; n++) {
          const dx = NEIGHBOR_OFFSETS[n][0];
          const dz = NEIGHBOR_OFFSETS[n][1];
          const nx = sx + dx;
          const nz = sz + dz;

          if (nx < 0 || nx >= GRID_DIVISIONS || nz < 0 || nz >= GRID_DIVISIONS) continue;

          const neighbor = this.simGrid[nx][nz];
          // Ignore empty cells, firebreaks, and already burning/burned cells
          if (!neighbor || neighbor.baseStats.isFirebreak || neighbor.state !== 'UNBURNED') {
            continue;
          }

          const dist = Math.hypot(dx, dz); // 1.0 orthogonal, Math.SQRT2 diagonal
          const dirToNeighborX = dx / dist;
          const dirToNeighborZ = dz / dist;

          // Exact Wind Alignment Multiplier: up to 3.0x downwind at 50 km/h, 0.3x upwind
          const alignment = windDirX * dirToNeighborX + windDirZ * dirToNeighborZ;
          const windMult = Math.max(0.3, 1 + alignment * (env.windSpeed / 25));

          // Diagonal distance scaling (1 / √2 for diagonal neighbors)
          const distMult = 1 / dist;

          // Sculpted terrain uphill/downhill slope modifier (faster uphill, slower downhill)
          const neighborY = neighbor.mesh ? neighbor.mesh.position.y : neighbor.terrainY;
          const slope = (neighborY - sourceY) / dist;
          const slopeMult = THREE.MathUtils.clamp(1 + slope * 0.5, 0.5, 2.2);

          this.pendingHeat[nx][nz] += heatRate * windMult * distMult * slopeMult * dt;
        }
      }
    }

    // 2. Apply accumulated heat, passive cooling, & check ignitions
    const explosionQueue = [];

    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = this.simGrid[x][z];
        if (!cell || cell.state !== 'UNBURNED' || cell.baseStats.isFirebreak) continue;

        const incoming = this.pendingHeat[x][z];
        if (incoming > 0) {
          cell.accumulatedHeat += incoming;
          if (cell.accumulatedHeat >= cell.effectiveIgnition) {
            this.igniteCell(cell, explosionQueue, tickEndElapsed);
          }
        } else if (cell.accumulatedHeat > 0) {
          // Slowly cool back toward 0 when no burning neighbors are heating this object
          cell.accumulatedHeat = Math.max(0, cell.accumulatedHeat - PASSIVE_COOLING_RATE * dt);
        }
      }
    }

    // 3. Resolve Propane Tank radial blast bursts (including any chain-detonated propane tanks)
    if (explosionQueue.length > 0) {
      this.processExplosionQueue(explosionQueue, env, windDirX, windDirZ, tickEndElapsed);
    }

    // 4. Consume fuel (subtract deltaTime from Effective Fuel Load) on BURNING objects
    let latestBurnoutTime = null;

    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = this.simGrid[x][z];
        if (!cell || cell.state !== 'BURNING') continue;

        // Newly ignited cells begin consuming fuel on the next tick so full fuel duration is preserved
        if (cell.IgnitedThisTick) {
          cell.IgnitedThisTick = false;
          cell.remainingFuel = cell.effectiveFuelLoad;
          continue;
        }

        const prevProgress = cell.burnProgress;
        if (cell.effectiveFuelLoad > 0) {
          cell.burnProgress += dt / cell.effectiveFuelLoad;
        } else {
          cell.burnProgress = 1;
        }

        if (cell.burnProgress >= 1) {
          // Sub-frame interpolation for exact tenth-of-a-second burnout duration
          const timeUsedThisFrame = cell.effectiveFuelLoad > 0
            ? Math.min(dt, Math.max(0, (1 - prevProgress) * cell.effectiveFuelLoad))
            : 0;
          const exactBurnoutTime = startElapsed + timeUsedThisFrame;

          cell.burnProgress = 1;
          cell.remainingFuel = 0;
          cell.state = 'BURNED';
          cell.reservedByHelicopterId = null;
          cell.burnedAt = exactBurnoutTime;

          // Only track real flame burnouts for Smart Auto-Stop (ignore lingering pond steam)
          if (!cell.baseStats.isWaterBody) {
            if (latestBurnoutTime === null || exactBurnoutTime > latestBurnoutTime) {
              latestBurnoutTime = exactBurnoutTime;
            }
            if (this.audio && (cell.type === 'house' || cell.type === 'cabin' || cell.type === 'tree')) {
              this.audio.playStructureCollapse(cell.type);
            }
          }

          if (this.fireVFX) {
            const meshRef = cell.mesh;
            const fallbackY = cell.terrainY;
            this.fireVFX.addPostBurnSmolder(
              cell.worldX,
              cell.worldZ,
              () => (meshRef ? meshRef.position.y : fallbackY),
              Boolean(cell.baseStats.isWaterBody)
            );
          }
        } else {
          cell.remainingFuel = Math.max(0, (1 - cell.burnProgress) * cell.effectiveFuelLoad);
        }
      }
    }

    this.applyPondDampeningAura();
    return latestBurnoutTime;
  }

  /**
   * Public read-only query for DevTools coordinate list integration
   */
  getCellFireInfo(cellX, cellZ) {
    if (cellX < 0 || cellX >= GRID_DIVISIONS || cellZ < 0 || cellZ >= GRID_DIVISIONS) {
      return null;
    }
    return this.simGrid[cellX][cellZ];
  }

  /**
   * Public read-only query for DevTools Helipad pilot status
   */
  getHelipadStatusTag(cellX, cellZ) {
    if (!this.helicopterSystem) return '[FIREBREAK]';
    return this.helicopterSystem.getHelipadStatusTag(cellX, cellZ, this.readEnvironment());
  }

  /**
   * Per-frame update called from main render loop
   */
  update(dt, now) {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const scaledDt = this.isRunning ? safeDt * this.speedMultiplier : 0;
    const env = this.readEnvironment();

    // 1. Keep simulation cells synced with placed/deleted 3D objects
    this.syncGridWithObjects(env);

    // 2. Step fire spread, helicopter operations, timer & Smart Auto-Stop when Playing
    if (this.isRunning && scaledDt > 0) {
      this.vfxClockMs += scaledDt * 1000;

      if (this.isBurnoutCooldown) {
        // Fire has already extinguished & timer is frozen; let airborne helicopters finish smooth RTB landing
        if (this.countActiveFlameCells() > 0) {
          this.isBurnoutCooldown = false;
        } else {
          if (this.helicopterSystem) {
            this.helicopterSystem.update(scaledDt, true, env);
          }
          if (!this.helicopterSystem || !this.helicopterSystem.hasAirborneHelicopters()) {
            this.setRunning(false, 'burnout');
          }
        }
      }

      if (this.isRunning && !this.isBurnoutCooldown) {
        const preBurning = this.countActiveFlameCells();

        if (preBurning > 0) {
          if (!this.timer.hasHadActiveFire || this.statusTextEl.textContent !== 'RUNNING') {
            this.timer.hasHadActiveFire = true;
            this.statusDotEl.className = 'sim-status-dot running';
            this.statusTextEl.textContent = 'RUNNING';
            this.timer.setVisualState('running');
          }

          const tickEndBeforeDrop = this.timer.elapsedTime + scaledDt;
          const latestBurnoutTime = this.stepSimulation(scaledDt, env);

          if (this.helicopterSystem) {
            this.helicopterSystem.update(scaledDt, true, env);
          }

          const postBurning = this.countActiveFlameCells();

          // Smart Auto-Stop: freeze exact burnout/extinguishment timestamp once all real flames die
          if (postBurning === 0) {
            if (latestBurnoutTime !== null) {
              this.timer.setElapsedTime(latestBurnoutTime);
            } else {
              this.timer.setElapsedTime(tickEndBeforeDrop);
            }

            if (this.helicopterSystem && this.helicopterSystem.hasAirborneHelicopters()) {
              this.isBurnoutCooldown = true;
              this.statusDotEl.className = 'sim-status-dot burnout';
              this.statusTextEl.textContent = 'BURNOUT';
              this.timer.setVisualState('burnout');
            } else {
              this.setRunning(false, 'burnout');
            }
          }
        } else if (this.timer.hasHadActiveFire) {
          if (this.helicopterSystem && this.helicopterSystem.hasAirborneHelicopters()) {
            this.isBurnoutCooldown = true;
          } else {
            this.setRunning(false, 'burnout');
          }
        } else {
          // Play was clicked before placing any fire -> hold timer frozen until a fire is placed
          if (this.statusTextEl.textContent !== 'WAITING') {
            this.statusDotEl.className = 'sim-status-dot waiting';
            this.statusTextEl.textContent = 'WAITING';
            this.timer.setVisualState('waiting');
          }
          if (this.helicopterSystem) {
            this.helicopterSystem.update(scaledDt, false, env);
          }
        }
      }
    } else if (this.helicopterSystem) {
      // While Paused: freeze airborne helicopters & rotors in place, while keeping Helipad placements/deletions synced
      this.helicopterSystem.update(0, false, env);
    }

    // 3. Collect burning cells & update 3D mesh charring/glow (frozen clock when Paused)
    const burningCells = [];
    let activeFlameCount = 0;
    let boilingPondCount = 0;
    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = this.simGrid[x][z];
        if (!cell) continue;

        if (this.fireVFX) {
          this.fireVFX.updateMeshAppearance(cell);
        }
        if (cell.state === 'BURNING') {
          burningCells.push(cell);
          if (cell.baseStats.isWaterBody) {
            boilingPondCount++;
          } else {
            activeFlameCount++;
          }
        }
      }
    }

    // 4. Drive dynamic audio loops (suspends all simulation loops & one-shots when Paused)
    if (this.audio) {
      const heliMetrics = this.helicopterSystem
        ? this.helicopterSystem.getAudioMetrics()
        : { activeHeliCount: 0, maxRotorSpeed: 0, maxHeliSpeed: 0 };
      this.audio.update(this.isRunning, {
        burningCount: activeFlameCount,
        boilingPondCount,
        windSpeed: env.windSpeed,
        ...heliMetrics
      });
    }

    // 5. Update 3D VFX at scaled speed when PLAYING, or hold a complete 100% freeze-frame when PAUSED
    if (this.fireVFX) {
      this.fireVFX.update(scaledDt, this.vfxClockMs, burningCells, env, !this.isRunning);
    }
  }
}

export function initFireSim(options) {
  return new FireSimulation(options);
}
