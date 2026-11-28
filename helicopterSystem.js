/**
 * helicopterSystem.js - Wildland Firefighting Helicopter Physics, Triage AI & 3-Stage Bambi Bucket System
 *
 * Features:
 * - Animation-Ready 3D Rig per Helipad:
 *   rootGroup (world position) -> yawGroup (heading Y) -> tiltGroup (pitch X, roll Z)
 *   + bodyMesh, mainRotorAnchor, tailRotorAnchor, bucketAnchor exposed for future rotor/bucket animations
 * - Tilt-to-Move Aerodynamics:
 *   Tracks horizontal velocity (vx, vz) and acceleration (ax, az), pitching nose-down (~18°–21°) when
 *   accelerating/cruising, flaring nose-up (~10°–14°) when braking into hover, and banking/rolling
 *   (~20° max) into turns while clearing sculpted terrain smoothly at terrainY + 2.8.
 * - Real-World Safety & Dispatch Rules:
 *   Passive if no undried ponds exist; ignores isolated campfires; grounds/aborts at windSpeed >= 45 km/h.
 * - Realistic Pilot Target Triage & Multi-Helicopter Deconfliction:
 *   1) Burning or threatened Houses (>= 50% ignition threshold)
 *   2) Burning or threatened Propane Tanks (>= 50% ignition threshold)
 *   3) Downwind Fire Front (furthest burning fuel along active windDirection vector)
 * - 3-Stage Loop: FETCH_WATER -> 2.0s DIPPING (25% pond water) -> FLY_TO_TARGET (into wind) -> 0.6s DROP_WATER -> RTB
 */

import * as THREE from 'three';

const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
let GRID_DIVISIONS = 12;
let HALF_GRID = 6;

const MAX_CRUISE_SPEED = 3.8;      // Grid squares / sec (~1.6s across half the map)
const SLOWING_RADIUS = 2.05;       // Distance where pilot begins flaring/decelerating into hover
const VELOCITY_RESPONSE = 5.6;     // Horizontal thrust responsiveness
const FLIGHT_CLEARANCE_Y = 2.8;    // Cruise altitude above sculpted terrain
const POND_DIP_CLEARANCE_Y = 1.42; // Lower hover altitude while dipping Bambi Bucket into pond
const POND_HOLD_STANDOFF = 2.5;    // Safe standoff distance (grid units) when waiting for a busy pond
const DIP_DURATION = 2.0;          // Seconds hovering over pond to fill bucket (consumes 25% pond water)
const DROP_HOVER_DURATION = 0.6;   // Seconds hovering over target during water release
const HIGH_WIND_CUTOFF = 45;       // km/h safety grounding threshold
const ROTOR_SPIN_UP_DURATION = 1.05;   // Seconds spooling rotors on helipad before takeoff
const ROTOR_SPIN_DOWN_DURATION = 1.15; // Seconds winding rotors down after landing
const ROTOR_ANIM_TIME_SCALE = 3.6;     // Full-speed playback multiplier for exported glTF rotor loop

const MAX_PITCH_DOWN_RAD = THREE.MathUtils.degToRad(20.5);
const MAX_FLARE_UP_RAD = THREE.MathUtils.degToRad(13.5);
const MAX_BANK_ROLL_RAD = THREE.MathUtils.degToRad(20.0);
const PAD_SLERP_TRANSITION_DIST = 1.2; // Smoothly slerp pad tilt <-> airborne physics over lowest 1.2 units

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const IDENTITY_QUAT = new THREE.Quaternion();

const OBJECT_LABELS = {
  tree: 'Tree',
  brush: 'Brush',
  log: 'Log',
  rockwall: 'Rock Wall',
  wildflower: 'Wildflower',
  boulder: 'Boulder',
  tallgrass: 'Tall Grass',
  helipad: 'Helipad',
  house: 'House',
  cabin: 'Cabin',
  pond: 'Pond',
  propane: 'Propane Tank',
  campfire: 'Campfire',
  slashpile: 'Slash Pile',
  logpile: 'Log Pile'
};

function cellToCoord(cellX, cellZ) {
  if (cellX < 0 || cellX >= GRID_DIVISIONS || cellZ < 0 || cellZ >= GRID_DIVISIONS) {
    return '??';
  }
  const col = cellX < 26
    ? String.fromCharCode(65 + cellX)
    : `A${String.fromCharCode(65 + (cellX - 26))}`;
  return `${col}${cellZ + 1}`;
}

function shortestAngleDiff(fromRad, toRad) {
  let diff = (toRad - fromRad) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class HelicopterSystem {
  constructor(options = {}) {
    this.scene = options.scene;
    this.objectManager = options.objectManager;
    this.fireSim = options.fireSim;
    this.fireVFX = options.fireVFX;
    this.audio = options.audio || null;

    this.tmpDeckPos = new THREE.Vector3();
    this.tmpDeckQuat = new THREE.Quaternion();
    this.tmpPadSlopeQuat = new THREE.Quaternion();
    this.tmpInvYawQuat = new THREE.Quaternion();

    // Active helicopter units keyed by Helipad coordinate key "cellX,cellZ"
    this.units = new Map();

    // FIFO air-traffic turn queue of helicopter keys waiting for an occupied pond to open up
    this.waterWaitQueue = [];
  }

  /**
   * Read exact world-space roof top-center position, full roof quaternion, and pure slope quaternion for a Helipad
   */
  readHelipadRoofAnchor(padMesh, padYaw) {
    if (this.objectManager && typeof this.objectManager.getHelipadRoofTransform === 'function') {
      this.objectManager.getHelipadRoofTransform(padMesh, this.tmpDeckPos, this.tmpDeckQuat);
    } else {
      const deckH = (this.objectManager && this.objectManager.helipadDeckHeight) || 0.22;
      if (padMesh) {
        padMesh.updateMatrixWorld(true);
        this.tmpDeckPos.set(0, deckH, 0).applyMatrix4(padMesh.matrixWorld);
        padMesh.getWorldQuaternion(this.tmpDeckQuat);
      } else {
        this.tmpDeckPos.set(0, deckH, 0);
        this.tmpDeckQuat.identity();
      }
    }

    // Extract pure terrain slope quaternion: padMesh.quaternion = slopeQuat * rotY(padYaw)
    this.tmpInvYawQuat.setFromAxisAngle(WORLD_UP, -(padYaw || 0));
    this.tmpPadSlopeQuat.copy(this.tmpDeckQuat).multiply(this.tmpInvYawQuat).normalize();

    return {
      deckPos: this.tmpDeckPos,
      deckQuat: this.tmpDeckQuat,
      slopeQuat: this.tmpPadSlopeQuat
    };
  }

  /**
   * Seat a helicopter rig squarely and flush onto its Helipad's top-center roof anchor and slope tilt
   */
  snapUnitToHelipadRoof(unit) {
    const { deckPos, slopeQuat } = this.readHelipadRoofAnchor(unit.padMesh, unit.padYaw);
    unit.pos.copy(deckPos);
    unit.yaw = unit.padYaw || 0;
    unit.pitch = 0;
    unit.roll = 0;

    unit.rig.rootGroup.position.copy(deckPos);
    unit.rig.padAlignGroup.quaternion.copy(slopeQuat);
    unit.rig.yawGroup.rotation.y = unit.yaw;
    unit.rig.tiltGroup.rotation.set(0, 0, 0);
  }

  /**
   * Public accessor for attaching rotor/bucket animations to active helicopter rigs
   */
  getHelicopters() {
    return Array.from(this.units.values());
  }

  /**
   * True if at least one helicopter is currently airborne (not landed IDLE on its Helipad)
   */
  hasAirborneHelicopters() {
    for (const unit of this.units.values()) {
      if (unit.state !== 'IDLE') return true;
    }
    return false;
  }

  /**
   * Audio telemetry for dynamic helicopter rotor loop (active count, max rotor spool, max flight speed)
   */
  getAudioMetrics() {
    let activeHeliCount = 0;
    let maxRotorSpeed = 0;
    let maxHeliSpeed = 0;

    for (const unit of this.units.values()) {
      if (unit.state !== 'IDLE' || unit.rotorSpeed > 0.01) {
        activeHeliCount++;
        if (unit.rotorSpeed > maxRotorSpeed) maxRotorSpeed = unit.rotorSpeed;
        const spd = Math.hypot(unit.vx, unit.vy, unit.vz);
        if (spd > maxHeliSpeed) maxHeliSpeed = spd;
      }
    }

    return { activeHeliCount, maxRotorSpeed, maxHeliSpeed };
  }

  /**
   * Build an animation-ready hierarchical 3D Helicopter Rig decoupled from world position
   */
  createHelicopterRig(templateGroup, animationClips = []) {
    const rootGroup = new THREE.Group();
    rootGroup.name = 'HelicopterRoot';

    // Slerps smoothly between Helipad's sloped surface normal (when landed) and vertical (0,1,0) when airborne
    const padAlignGroup = new THREE.Group();
    padAlignGroup.name = 'HelicopterPadSlopeAlign';

    const yawGroup = new THREE.Group();
    yawGroup.name = 'HelicopterYaw';

    const tiltGroup = new THREE.Group();
    tiltGroup.name = 'HelicopterTilt';
    tiltGroup.rotation.order = 'YXZ';

    const bodyMesh = templateGroup.clone();
    bodyMesh.name = 'HelicopterBodyMesh';
    bodyMesh.traverse((child) => {
      if (child.isMesh && child.material) {
        child.castShadow = true;
        child.receiveShadow = true;
        child.material = Array.isArray(child.material)
          ? child.material.map((m) => m.clone())
          : child.material.clone();
      }
    });

    // Bind exported glTF rotor spin animations (main + tail rotor) via AnimationMixer
    const mixer = new THREE.AnimationMixer(bodyMesh);
    const rotorActions = [];
    if (Array.isArray(animationClips)) {
      for (let i = 0; i < animationClips.length; i++) {
        const clip = animationClips[i];
        if (!clip) continue;
        const action = mixer.clipAction(clip);
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.timeScale = 0;
        action.play();
        rotorActions.push(action);
      }
    }

    const mainRotorNode = bodyMesh.getObjectByName('FireHeli_MainRotor') || null;
    const tailRotorNode = bodyMesh.getObjectByName('FireHeli_TailRotor') || null;

    // Modular animation anchors aligned to skid-centered helicopter mesh
    const mainRotorAnchor = new THREE.Object3D();
    mainRotorAnchor.name = 'MainRotorAnchor';
    mainRotorAnchor.position.set(0, 0.60, -0.28);

    const tailRotorAnchor = new THREE.Object3D();
    tailRotorAnchor.name = 'TailRotorAnchor';
    tailRotorAnchor.position.set(0, 0.42, -1.42);

    const bucketAnchor = new THREE.Object3D();
    bucketAnchor.name = 'BambiBucketAnchor';
    bucketAnchor.position.set(0, -0.02, 0.0);

    tiltGroup.add(bodyMesh);
    tiltGroup.add(mainRotorAnchor);
    tiltGroup.add(tailRotorAnchor);
    tiltGroup.add(bucketAnchor);

    yawGroup.add(tiltGroup);
    padAlignGroup.add(yawGroup);
    rootGroup.add(padAlignGroup);

    if (this.scene) {
      this.scene.add(rootGroup);
    }

    return {
      rootGroup,
      padAlignGroup,
      yawGroup,
      tiltGroup,
      bodyMesh,
      mixer,
      rotorActions,
      mainRotorNode,
      tailRotorNode,
      mainRotorAnchor,
      tailRotorAnchor,
      bucketAnchor
    };
  }

  disposeUnit(unit) {
    if (!unit || !unit.rig) return;
    if (unit.rig.mixer) {
      unit.rig.mixer.stopAllAction();
      unit.rig.mixer.uncacheRoot(unit.rig.bodyMesh);
    }
    if (this.scene) {
      this.scene.remove(unit.rig.rootGroup);
    }
    unit.rig.bodyMesh.traverse((child) => {
      if (child.isMesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((m) => m && m.dispose());
      }
    });
  }

  /**
   * Drive main & tail rotor spin animations smoothly whenever the helicopter is
   * spinning up for takeoff, moving in any direction, hovering, or descending/winding down to land.
   */
  updateRotorAnimation(unit, dt) {
    if (!unit || !unit.rig || dt <= 0) return;

    const moveSpeed = Math.hypot(unit.vx, unit.vy, unit.vz);
    const isMoving = moveSpeed > 0.02;
    const isTakeoff = unit.state === 'SPIN_UP';
    const isAirborneOrLanding =
      unit.state === 'WAITING_FOR_WATER' ||
      unit.state === 'FETCH_WATER' ||
      unit.state === 'DIPPING' ||
      unit.state === 'FLY_TO_TARGET' ||
      unit.state === 'DROP_WATER' ||
      unit.state === 'RTB';

    if (isTakeoff) {
      unit.rotorSpeed = Math.min(1, unit.rotorSpeed + dt / ROTOR_SPIN_UP_DURATION);
    } else if (isAirborneOrLanding || isMoving) {
      unit.rotorSpeed = Math.min(1, unit.rotorSpeed + dt * 2.5);
    } else if (unit.state === 'SPIN_DOWN') {
      unit.rotorSpeed = Math.max(0, unit.rotorSpeed - dt / ROTOR_SPIN_DOWN_DURATION);
    } else {
      unit.rotorSpeed = 0;
    }

    if (unit.rotorSpeed > 0.001) {
      const actions = unit.rig.rotorActions;
      if (unit.rig.mixer && actions && actions.length > 0) {
        const ts = unit.rotorSpeed * ROTOR_ANIM_TIME_SCALE;
        for (let i = 0; i < actions.length; i++) {
          actions[i].timeScale = ts;
        }
        unit.rig.mixer.update(dt);
      } else {
        // Fallback direct rotation if GLB had no animation clips
        if (unit.rig.mainRotorNode) {
          unit.rig.mainRotorNode.rotation.y -= dt * unit.rotorSpeed * Math.PI * 2 * ROTOR_ANIM_TIME_SCALE;
        }
        if (unit.rig.tailRotorNode) {
          unit.rig.tailRotorNode.rotation.z += dt * unit.rotorSpeed * Math.PI * 4 * ROTOR_ANIM_TIME_SCALE;
        }
      }
    }
  }

  /**
   * Sync helicopter units with placed Helipads on the 12x12 grid.
   * Immediately removes a helicopter if its Helipad was deleted or undone.
   */
  syncWithHelipads() {
    if (!this.objectManager || !this.objectManager.grid) return;
    const heliTemplate = this.objectManager.rawLoadedModels && this.objectManager.rawLoadedModels['helicopter'];
    if (!heliTemplate) return;

    const objGrid = this.objectManager.grid;
    const validPadKeys = new Set();

    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = objGrid[x] && objGrid[x][z];
        if (!cell || !cell.hasObject || cell.type !== 'helipad' || !cell.mesh) continue;

        const key = `${x},${z}`;
        validPadKeys.add(key);

        // Hide the static baked helicopter child inside the placed Helipad composite
        cell.mesh.traverse((child) => {
          if (child.name === 'ParkedHelicopter') {
            child.visible = false;
          }
        });

        const existing = this.units.get(key);
        if (!existing || existing.padMesh !== cell.mesh) {
          if (existing) {
            this.disposeUnit(existing);
          }

          const heliAnims =
            (this.objectManager.rawLoadedAnimations && this.objectManager.rawLoadedAnimations['helicopter']) || [];
          const rig = this.createHelicopterRig(heliTemplate, heliAnims);
          const padYaw = cell.randomYRotation || 0;

          const newUnit = {
            key,
            padCellX: x,
            padCellZ: z,
            padCoord: cellToCoord(x, cell.cellZ),
            padWorldX: cell.worldX,
            padWorldZ: cell.worldZ,
            padMesh: cell.mesh,
            padYaw,
            rig,
            state: 'IDLE', // 'IDLE' | 'SPIN_UP' | 'WAITING_FOR_WATER' | 'FETCH_WATER' | 'DIPPING' | 'FLY_TO_TARGET' | 'DROP_WATER' | 'RTB' | 'SPIN_DOWN'
            abortReason: null,
            hasWater: false,
            pondKey: null,
            holdPondKey: null,
            targetKey: null,
            dipTimer: 0,
            dipRippleAccum: 0,
            dropHoverTimer: 0,
            hasReleasedDrop: false,
            rotorSpeed: 0,
            spinUpTimer: 0,
            spinDownTimer: 0,
            pos: new THREE.Vector3(),
            vx: 0,
            vz: 0,
            vy: 0,
            ax: 0,
            az: 0,
            yaw: padYaw,
            pitch: 0,
            roll: 0
          };

          this.snapUnitToHelipadRoof(newUnit);
          this.units.set(key, newUnit);
        } else {
          existing.padYaw = cell.randomYRotation || 0;
          // Keep parked helicopter flush & tilted with Helipad roof live when sculpting terrain
          if (existing.state === 'IDLE' || existing.state === 'SPIN_UP' || existing.state === 'SPIN_DOWN') {
            this.snapUnitToHelipadRoof(existing);
          }
        }
      }
    }

    // Remove helicopters whose Helipad was right-click deleted, undone, or cleared
    for (const [key, unit] of Array.from(this.units.entries())) {
      if (!validPadKeys.has(key)) {
        this.releasePondReservation(unit);
        this.disposeUnit(unit);
        this.units.delete(key);
      }
    }
  }

  /**
   * Release any pond reservation lock & remove helicopter from FIFO wait queue
   */
  releasePondReservation(unit) {
    if (!unit) return;

    const simGrid = this.fireSim && this.fireSim.simGrid;
    if (simGrid) {
      for (let x = 0; x < GRID_DIVISIONS; x++) {
        for (let z = 0; z < GRID_DIVISIONS; z++) {
          const c = simGrid[x][z];
          if (c && c.reservedByHelicopterId === unit.key) {
            c.reservedByHelicopterId = null;
          }
        }
      }
    }

    unit.pondKey = null;
    unit.holdPondKey = null;

    const qIdx = this.waterWaitQueue.indexOf(unit.key);
    if (qIdx !== -1) {
      this.waterWaitQueue.splice(qIdx, 1);
    }
  }

  /**
   * Reconcile pond reservation locks & FIFO wait queue against deleted/dried ponds or state changes
   */
  sanitizeLocksAndQueue() {
    const simGrid = this.fireSim && this.fireSim.simGrid;
    if (simGrid) {
      for (let x = 0; x < GRID_DIVISIONS; x++) {
        for (let z = 0; z < GRID_DIVISIONS; z++) {
          const c = simGrid[x][z];
          if (!c || !c.reservedByHelicopterId) continue;

          const holder = this.units.get(c.reservedByHelicopterId);
          const validHold = Boolean(
            c.baseStats.isWaterBody &&
            c.state !== 'BURNED' &&
            c.burnProgress < 0.999 &&
            holder &&
            (holder.state === 'FETCH_WATER' || holder.state === 'DIPPING') &&
            holder.pondKey === c.key
          );
          if (!validHold) {
            c.reservedByHelicopterId = null;
          }
        }
      }
    }

    for (let i = this.waterWaitQueue.length - 1; i >= 0; i--) {
      const u = this.units.get(this.waterWaitQueue[i]);
      if (!u || u.state !== 'WAITING_FOR_WATER') {
        this.waterWaitQueue.splice(i, 1);
      }
    }
  }

  /**
   * Resize helicopter airspace & clear active units when grid size changes
   */
  resizeGrid(newGridSize) {
    const size = Number(newGridSize) || 12;
    GRID_DIVISIONS = size;
    HALF_GRID = size / 2;
    this.waterWaitQueue.length = 0;
    for (const unit of Array.from(this.units.values())) {
      this.disposeUnit(unit);
    }
    this.units.clear();
  }

  /**
   * Snap all helicopters back onto their Helipads (IDLE, 0° pitch/roll, empty bucket) & clear all locks/queues on Reset
   */
  reset() {
    this.waterWaitQueue.length = 0;

    const simGrid = this.fireSim && this.fireSim.simGrid;
    if (simGrid) {
      for (let x = 0; x < GRID_DIVISIONS; x++) {
        for (let z = 0; z < GRID_DIVISIONS; z++) {
          const c = simGrid[x][z];
          if (c) c.reservedByHelicopterId = null;
        }
      }
    }

    this.syncWithHelipads();

    for (const unit of this.units.values()) {
      unit.state = 'IDLE';
      unit.abortReason = null;
      unit.hasWater = false;
      unit.pondKey = null;
      unit.holdPondKey = null;
      unit.targetKey = null;
      unit.dipTimer = 0;
      unit.dipRippleAccum = 0;
      unit.dropHoverTimer = 0;
      unit.hasReleasedDrop = false;
      unit.rotorSpeed = 0;
      unit.spinUpTimer = 0;
      unit.spinDownTimer = 0;
      unit.vx = 0;
      unit.vz = 0;
      unit.vy = 0;
      unit.ax = 0;
      unit.az = 0;
      if (unit.rig && unit.rig.mixer) {
        if (unit.rig.rotorActions) {
          unit.rig.rotorActions.forEach((a) => { a.timeScale = 0; });
        }
        unit.rig.mixer.setTime(0);
      }
      this.snapUnitToHelipadRoof(unit);
    }
  }

  /**
   * Inspect grid pond availability: { totalPonds, availablePonds: CellState[] }
   */
  getPondInventory() {
    const simGrid = this.fireSim && this.fireSim.simGrid;
    const availablePonds = [];
    let totalPonds = 0;

    if (!simGrid) return { totalPonds: 0, availablePonds };

    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = simGrid[x][z];
        if (!cell || !cell.baseStats.isWaterBody) continue;
        totalPonds++;
        if (cell.state !== 'BURNED' && cell.burnProgress < 0.999) {
          availablePonds.push(cell);
        }
      }
    }

    return { totalPonds, availablePonds };
  }

  /**
   * Containment Check: Do NOT scramble for an isolated campfire alone.
   * Scramble when >=1 non-campfire fuel is BURNING, OR a house/propane reaches >60% ignition threshold.
   */
  hasScrambleEmergency() {
    const simGrid = this.fireSim && this.fireSim.simGrid;
    if (!simGrid) return false;

    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = simGrid[x][z];
        if (!cell || cell.baseStats.isFirebreak || cell.baseStats.isWaterBody) continue;

        if (cell.state === 'BURNING' && cell.type !== 'campfire') {
          return true;
        }

        if (
          cell.state === 'UNBURNED' &&
          (cell.type === 'house' || cell.type === 'cabin' || cell.type === 'propane') &&
          Number.isFinite(cell.effectiveIgnition) &&
          cell.effectiveIgnition > 0 &&
          cell.accumulatedHeat >= 0.6 * cell.effectiveIgnition
        ) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Count burning cells immediately surrounding (cx, cz) to evaluate pond dip safety
   */
  countSurroundingFire(cx, cz) {
    const simGrid = this.fireSim.simGrid;
    let count = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (dx === 0 && dz === 0) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nx >= GRID_DIVISIONS || nz < 0 || nz >= GRID_DIVISIONS) continue;
        const c = simGrid[nx][nz];
        if (c && c.state === 'BURNING' && !c.baseStats.isWaterBody) {
          count++;
        }
      }
    }
    return count;
  }

  /**
   * Count how many 25% Bambi Bucket dips remain in a single Pond before it dries out
   */
  countPondRemainingDips(pond) {
    if (!pond || !pond.baseStats.isWaterBody || pond.state === 'BURNED' || pond.burnProgress >= 0.999) {
      return 0;
    }
    const remFraction = Math.max(0, 1 - (pond.burnProgress || 0));
    return Math.max(1, Math.ceil((remFraction - 1e-4) / 0.25));
  }

  /**
   * Smart-count remaining 25% dips across all ponds vs already reserved + earlier-queued helicopters
   */
  hasUnclaimedWaterCapacityFor(unit, availablePonds) {
    if (!availablePonds || availablePonds.length === 0) return false;

    let totalDipsLeft = 0;
    for (let i = 0; i < availablePonds.length; i++) {
      totalDipsLeft += this.countPondRemainingDips(availablePonds[i]);
    }

    let activeDippers = 0;
    for (const other of this.units.values()) {
      if (other !== unit && (other.state === 'FETCH_WATER' || other.state === 'DIPPING')) {
        activeDippers++;
      }
    }

    const myQueueIndex = this.waterWaitQueue.indexOf(unit.key);
    const aheadInQueue = myQueueIndex !== -1 ? myQueueIndex : this.waterWaitQueue.length;

    return totalDipsLeft > (activeDippers + aheadInQueue);
  }

  /**
   * Randomly select and exclusively lock an unreserved Pond (preferring safe cool UNBURNED ponds over BOILING ponds)
   */
  tryClaimUnreservedPond(unit, availablePonds) {
    if (!availablePonds || availablePonds.length === 0) return null;

    const unreserved = availablePonds.filter(
      (p) => !p.reservedByHelicopterId || p.reservedByHelicopterId === unit.key
    );
    if (unreserved.length === 0) return null;

    const coolPonds = unreserved.filter((p) => p.state === 'UNBURNED');
    const candidateTier = coolPonds.length > 0 ? coolPonds : unreserved;

    // Filter out ponds completely ringed by heavy fire if safer unreserved ponds exist in the same tier
    let minDanger = Infinity;
    const dangers = candidateTier.map((p) => {
      const d = this.countSurroundingFire(p.cellX, p.cellZ);
      if (d < minDanger) minDanger = d;
      return d;
    });

    const safePool = candidateTier.filter((_, idx) => dangers[idx] <= minDanger + 1);
    const chosen = safePool[Math.floor(Math.random() * safePool.length)];

    this.releasePondReservation(unit);
    chosen.reservedByHelicopterId = unit.key;
    unit.pondKey = chosen.key;
    return chosen;
  }

  /**
   * Request water for a helicopter: either lock an unreserved pond immediately (FETCH_WATER)
   * or enqueue into FIFO WAITING_FOR_WATER standoff hover if unclaimed water capacity still exists.
   */
  requestWaterAssignment(unit, availablePonds) {
    const claimed = this.tryClaimUnreservedPond(unit, availablePonds);
    if (claimed) {
      unit.state = 'FETCH_WATER';
      unit.dipTimer = 0;
      return true;
    }

    if (!this.hasUnclaimedWaterCapacityFor(unit, availablePonds)) {
      return false;
    }

    if (!this.waterWaitQueue.includes(unit.key)) {
      this.waterWaitQueue.push(unit.key);
    }

    // Pick nearest usable pond as standoff reference anchor
    let nearestPond = availablePonds[0];
    let bestDist = Infinity;
    for (let i = 0; i < availablePonds.length; i++) {
      const p = availablePonds[i];
      const d = horizDistHelper(unit.pos.x, unit.pos.z, p.worldX, p.worldZ);
      if (d < bestDist) {
        bestDist = d;
        nearestPond = p;
      }
    }

    unit.pondKey = null;
    unit.holdPondKey = nearestPond ? nearestPond.key : null;
    unit.state = 'WAITING_FOR_WATER';
    return true;
  }

  /**
   * Advance FIFO turn queue whenever a pond lock releases or pond inventory changes
   */
  processWaterWaitQueue(env) {
    const { availablePonds } = this.getPondInventory();

    // If all ponds dried out, send all waiting helicopters back to base immediately
    if (availablePonds.length === 0) {
      while (this.waterWaitQueue.length > 0) {
        const key = this.waterWaitQueue.shift();
        const waiter = this.units.get(key);
        if (waiter && waiter.state === 'WAITING_FOR_WATER') {
          waiter.holdPondKey = null;
          waiter.state = 'RTB';
        }
      }
      return;
    }

    // Prune any queued helicopters whose fire target disappeared or whose pond water was used up ahead of them
    for (let i = this.waterWaitQueue.length - 1; i >= 0; i--) {
      const waiter = this.units.get(this.waterWaitQueue[i]);
      if (!waiter || waiter.state !== 'WAITING_FOR_WATER') {
        this.waterWaitQueue.splice(i, 1);
        continue;
      }
      if (
        !this.selectBestTarget(waiter, env) ||
        !this.hasUnclaimedWaterCapacityFor(waiter, availablePonds)
      ) {
        this.waterWaitQueue.splice(i, 1);
        waiter.holdPondKey = null;
        waiter.state = 'RTB';
      }
    }

    // Promote waiting helicopters in strict FIFO order whenever an unreserved pond is free
    while (this.waterWaitQueue.length > 0) {
      const nextKey = this.waterWaitQueue[0];
      const nextUnit = this.units.get(nextKey);
      if (!nextUnit || nextUnit.state !== 'WAITING_FOR_WATER') {
        this.waterWaitQueue.shift();
        continue;
      }

      const claimed = this.tryClaimUnreservedPond(nextUnit, availablePonds);
      if (!claimed) {
        break;
      }

      this.waterWaitQueue.shift();
      nextUnit.holdPondKey = null;
      nextUnit.state = 'FETCH_WATER';
      nextUnit.dipTimer = 0;
    }
  }

  /**
   * Compute a collision-free standoff hover point ~2.5 grid units from the busy pond
   */
  computeHoldingStandoffPoint(unit, availablePonds) {
    let pond = this.getCellByKey(unit.holdPondKey);
    if (!pond || !pond.baseStats.isWaterBody || pond.state === 'BURNED') {
      pond = availablePonds[0] || null;
      unit.holdPondKey = pond ? pond.key : null;
    }
    if (!pond) {
      return { x: unit.padWorldX, z: unit.padWorldZ, lookX: unit.padWorldX, lookZ: unit.padWorldZ + 1 };
    }

    // Gather all helicopters holding around this same pond in FIFO order so each gets its own angular slot
    const coHolders = [];
    for (let i = 0; i < this.waterWaitQueue.length; i++) {
      const u = this.units.get(this.waterWaitQueue[i]);
      if (u && u.state === 'WAITING_FOR_WATER' && (u.holdPondKey === pond.key || availablePonds.length === 1)) {
        coHolders.push(u.key);
      }
    }
    const slotIdx = Math.max(0, coHolders.indexOf(unit.key));
    const slotCount = Math.max(1, coHolders.length);

    // Anchor angle toward map center / Helipad so edge ponds naturally place standoff points inside [-5.2, 5.2]
    const toPadOrCenterX = (unit.padWorldX - pond.worldX) * 0.65 + (0 - pond.worldX) * 0.35;
    const toPadOrCenterZ = (unit.padWorldZ - pond.worldZ) * 0.65 + (0 - pond.worldZ) * 0.35;
    const baseAngle = Math.atan2(toPadOrCenterZ, toPadOrCenterX);

    const spreadStep = slotCount > 1 ? Math.min(Math.PI * 0.48, (Math.PI * 2) / slotCount) : 0;
    const centeredOffset = (slotIdx - (slotCount - 1) * 0.5) * spreadStep;
    const angle = baseAngle + centeredOffset;

    const holdLimit = Math.max(2.3, HALF_GRID - 0.7);
    const holdX = THREE.MathUtils.clamp(pond.worldX + Math.cos(angle) * POND_HOLD_STANDOFF, -holdLimit, holdLimit);
    const holdZ = THREE.MathUtils.clamp(pond.worldZ + Math.sin(angle) * POND_HOLD_STANDOFF, -holdLimit, holdLimit);

    return {
      x: holdX,
      z: holdZ,
      lookX: pond.worldX,
      lookZ: pond.worldZ
    };
  }

  /**
   * Realistic Pilot Target Triage (with multi-helicopter target deconfliction):
   * Priority 1: Burning or threatened Houses (accumulatedHeat >= 0.5 * effectiveIgnition)
   * Priority 2: Burning or threatened Propane Tanks (accumulatedHeat >= 0.5 * effectiveIgnition)
   * Priority 3: Downwind Fire Front (BURNING non-campfire fuel furthest along windDirection vector)
   */
  selectBestTarget(unit, env) {
    const simGrid = this.fireSim && this.fireSim.simGrid;
    if (!simGrid) return null;

    // Collect targets currently claimed by other helicopters
    const claimedKeys = new Set();
    for (const other of this.units.values()) {
      if (other !== unit && other.targetKey && (other.state === 'FLY_TO_TARGET' || other.state === 'DROP_WATER')) {
        claimedKeys.add(other.targetKey);
      }
    }

    const windRad = (env.windDirection * Math.PI) / 180;
    const windDirX = Math.cos(windRad);
    const windDirZ = -Math.sin(windRad);

    const candidates = [];

    for (let x = 0; x < GRID_DIVISIONS; x++) {
      for (let z = 0; z < GRID_DIVISIONS; z++) {
        const cell = simGrid[x][z];
        if (!cell || cell.baseStats.isFirebreak || cell.baseStats.isWaterBody) continue;
        if (cell.state === 'BURNED') continue;

        const heatRatio = Number.isFinite(cell.effectiveIgnition) && cell.effectiveIgnition > 0
          ? cell.accumulatedHeat / cell.effectiveIgnition
          : 0;

        const dist = Math.hypot(cell.worldX - unit.pos.x, cell.worldZ - unit.pos.z);

        // Tier 1: Structure Protection — House & Cabin (BURNING or UNBURNED with >= 50% ignition heat)
        if (cell.type === 'house' || cell.type === 'cabin') {
          if (cell.state === 'BURNING' || (cell.state === 'UNBURNED' && heatRatio >= 0.5)) {
            const urgency = (cell.state === 'BURNING' ? 100 : 50 * heatRatio) - dist * 0.25;
            candidates.push({ cell, tier: 1, score: urgency });
            continue;
          }
        }

        // Tier 2: Propane Tank (BURNING or UNBURNED with >= 50% ignition heat)
        if (cell.type === 'propane') {
          if (cell.state === 'BURNING' || (cell.state === 'UNBURNED' && heatRatio >= 0.5)) {
            const urgency = (cell.state === 'BURNING' ? 100 : 50 * heatRatio) - dist * 0.25;
            candidates.push({ cell, tier: 2, score: urgency });
            continue;
          }
        }

        // Tier 3: Downwind Fire Front (remaining BURNING vegetation/timber/slash/logs, excluding campfires)
        if (cell.state === 'BURNING' && cell.type !== 'campfire') {
          const downwindProj = cell.worldX * windDirX + cell.worldZ * windDirZ;
          candidates.push({ cell, tier: 3, score: downwindProj - dist * 0.04 });
        }
      }
    }

    if (candidates.length === 0) return null;

    // Sort by lowest tier number first (Tier 1 > Tier 2 > Tier 3), then highest score within tier
    candidates.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      return b.score - a.score;
    });

    // Prefer unclaimed target if another valid target exists; otherwise assist on the sole target
    const unclaimed = candidates.find((c) => !claimedKeys.has(c.cell.key));
    return (unclaimed || candidates[0]).cell;
  }

  isValidTargetCell(cell) {
    if (!cell || cell.baseStats.isFirebreak || cell.baseStats.isWaterBody) return false;
    if (cell.state === 'BURNED') return false;
    if (cell.state === 'BURNING' && cell.type !== 'campfire') return true;
    if (
      cell.state === 'UNBURNED' &&
      (cell.type === 'house' || cell.type === 'cabin' || cell.type === 'propane') &&
      Number.isFinite(cell.effectiveIgnition) &&
      cell.effectiveIgnition > 0 &&
      cell.accumulatedHeat >= 0.5 * cell.effectiveIgnition
    ) {
      return true;
    }
    return false;
  }

  getCellByKey(key) {
    if (!key || !this.fireSim || !this.fireSim.simGrid) return null;
    const parts = key.split(',');
    const x = parseInt(parts[0], 10);
    const z = parseInt(parts[1], 10);
    if (isNaN(x) || isNaN(z) || x < 0 || x >= GRID_DIVISIONS || z < 0 || z >= GRID_DIVISIONS) {
      return null;
    }
    return this.fireSim.simGrid[x][z];
  }

  /**
   * Integrate 3D flight physics, velocity/acceleration tracking, nose pitch, turn banking, & smooth terrain clearance
   */
  stepFlightPhysics(unit, dt, goalX, goalZ, desiredClearanceY, options = {}) {
    const dx = goalX - unit.pos.x;
    const dz = goalZ - unit.pos.z;
    const horizDist = Math.hypot(dx, dz);

    // 1. Desired horizontal velocity with smooth arrival deceleration inside SLOWING_RADIUS
    let desiredVx = 0;
    let desiredVz = 0;
    if (horizDist > 0.015 && !options.holdPosition) {
      const rampedSpeed = horizDist < SLOWING_RADIUS
        ? MAX_CRUISE_SPEED * (horizDist / SLOWING_RADIUS)
        : MAX_CRUISE_SPEED;
      const targetSpeed = Math.min(MAX_CRUISE_SPEED, Math.max(0.08, rampedSpeed));
      desiredVx = (dx / horizDist) * targetSpeed;
      desiredVz = (dz / horizDist) * targetSpeed;
    }

    const prevVx = unit.vx;
    const prevVz = unit.vz;
    const velAlpha = 1 - Math.exp(-VELOCITY_RESPONSE * dt);

    unit.vx = THREE.MathUtils.lerp(prevVx, desiredVx, velAlpha);
    unit.vz = THREE.MathUtils.lerp(prevVz, desiredVz, velAlpha);

    // True horizontal acceleration vector (ax, az)
    unit.ax = dt > 1e-4 ? (unit.vx - prevVx) / dt : 0;
    unit.az = dt > 1e-4 ? (unit.vz - prevVz) / dt : 0;

    const bound = HALF_GRID + 0.5;
    unit.pos.x = THREE.MathUtils.clamp(unit.pos.x + unit.vx * dt, -bound, bound);
    unit.pos.z = THREE.MathUtils.clamp(unit.pos.z + unit.vz * dt, -bound, bound);

    const speed = Math.hypot(unit.vx, unit.vz);

    // 2. Smooth Yaw (faces flight path while cruising; faces into wind on final drop approach; aligns to pad on landing)
    let targetYaw = unit.yaw;
    if (typeof options.overrideYaw === 'number') {
      targetYaw = options.overrideYaw;
    } else if (speed > 0.18) {
      targetYaw = Math.atan2(unit.vx, unit.vz);
    } else if (horizDist > 0.25) {
      targetYaw = Math.atan2(dx, dz);
    }

    const yawDiff = shortestAngleDiff(unit.yaw, targetYaw);
    const yawStepAlpha = 1 - Math.exp(-5.8 * dt);
    const prevYaw = unit.yaw;
    unit.yaw += yawDiff * yawStepAlpha;
    const yawRate = dt > 1e-4 ? shortestAngleDiff(prevYaw, unit.yaw) / dt : 0;

    // 3. Tilt-to-Move Aerodynamics (Body-Frame Pitch & Roll)
    // Helicopter nose points along local +Z, pilot's right skid is local -X
    const fwdX = Math.sin(unit.yaw);
    const fwdZ = Math.cos(unit.yaw);
    const rightX = -Math.cos(unit.yaw);
    const rightZ = Math.sin(unit.yaw);

    const fwdSpeed = unit.vx * fwdX + unit.vz * fwdZ;
    const fwdAccel = unit.ax * fwdX + unit.az * fwdZ;
    const rightSpeed = unit.vx * rightX + unit.vz * rightZ;
    const rightAccel = unit.ax * rightX + unit.az * rightZ;

    let targetPitch = 0;
    let targetRoll = 0;

    if (!options.levelAttitude) {
      // Forward cruise + forward thrust pitches nose down (+X); braking (fwdAccel < 0) flares nose up (-X)
      const speedPitch = (fwdSpeed / MAX_CRUISE_SPEED) * THREE.MathUtils.degToRad(15.5);
      const accelPitch = (fwdAccel / 8.5) * THREE.MathUtils.degToRad(9.5);
      targetPitch = THREE.MathUtils.clamp(
        speedPitch + accelPitch,
        -MAX_FLARE_UP_RAD,
        MAX_PITCH_DOWN_RAD
      );

      // Lateral acceleration + coordinated turn rate banks helicopter into turns
      const accelBank = (rightAccel / 7.5) * THREE.MathUtils.degToRad(14.0);
      const turnBank = (-yawRate * Math.max(0, fwdSpeed) / MAX_CRUISE_SPEED) * THREE.MathUtils.degToRad(13.0);
      const driftBank = (rightSpeed / MAX_CRUISE_SPEED) * THREE.MathUtils.degToRad(6.0);
      targetRoll = THREE.MathUtils.clamp(
        accelBank + turnBank + driftBank,
        -MAX_BANK_ROLL_RAD,
        MAX_BANK_ROLL_RAD
      );
    }

    const tiltAlpha = 1 - Math.exp(-7.5 * dt);
    unit.pitch = THREE.MathUtils.lerp(unit.pitch, targetPitch, tiltAlpha);
    unit.roll = THREE.MathUtils.lerp(unit.roll, targetRoll, tiltAlpha);

    // 4. Smooth Terrain-Clearing Altitude (samples current & lookahead sculpted terrain Y)
    let targetY = options.exactWorldY;
    if (typeof targetY !== 'number') {
      const sampleH = (wx, wz) =>
        this.objectManager && typeof this.objectManager.sampleTerrainHeight === 'function'
          ? this.objectManager.sampleTerrainHeight(
              THREE.MathUtils.clamp(wx, -HALF_GRID, HALF_GRID),
              THREE.MathUtils.clamp(wz, -HALF_GRID, HALF_GRID)
            )
          : 0;

      const groundNow = sampleH(unit.pos.x, unit.pos.z);
      const groundAhead = sampleH(unit.pos.x + unit.vx * 0.35, unit.pos.z + unit.vz * 0.35);
      targetY = Math.max(groundNow, groundAhead) + desiredClearanceY;
    }

    const prevY = unit.pos.y;
    const altAlpha = 1 - Math.exp(-5.2 * dt);
    unit.pos.y = THREE.MathUtils.lerp(prevY, targetY, altAlpha);
    unit.vy = dt > 1e-4 ? (unit.pos.y - prevY) / dt : 0;

    // 5. Smoothly slerp between Helipad's sloped roof orientation and airborne physics over lowest 1.2 units
    const { deckPos, slopeQuat } = this.readHelipadRoofAnchor(unit.padMesh, unit.padYaw);
    const dist3DFromDeck = unit.pos.distanceTo(deckPos);
    const airborneBlend = THREE.MathUtils.smoothstep(dist3DFromDeck, 0.0, PAD_SLERP_TRANSITION_DIST);

    unit.rig.padAlignGroup.quaternion.copy(IDENTITY_QUAT).slerp(slopeQuat, 1 - airborneBlend);
    unit.rig.rootGroup.position.copy(unit.pos);
    unit.rig.yawGroup.rotation.y = unit.yaw;
    unit.rig.tiltGroup.rotation.x = unit.pitch * airborneBlend;
    unit.rig.tiltGroup.rotation.z = unit.roll * airborneBlend;

    return horizDist;
  }

  /**
   * Per-frame update called from FireSimulation.update()
   */
  update(dt, isSimRunning, env) {
    this.syncWithHelipads();
    this.sanitizeLocksAndQueue();

    // Freeze airborne helicopters in place at exact tilt/velocity when Paused
    if (!isSimRunning || dt <= 0) {
      return;
    }

    const isHighWind = env.windSpeed >= HIGH_WIND_CUTOFF;
    const hasEmergency = this.hasScrambleEmergency();

    if (!isHighWind) {
      this.processWaterWaitQueue(env);
    }

    const windRad = (env.windDirection * Math.PI) / 180;
    const windDirX = Math.cos(windRad);
    const windDirZ = -Math.sin(windRad);
    // Heading directly INTO the oncoming wind for final drop stability
    const intoWindYaw = Math.atan2(-windDirX, -windDirZ);

    for (const unit of this.units.values()) {
      // Safety Cutoff: Abort mission, release pond lock & return to Helipad immediately if windSpeed >= 45 km/h
      if (isHighWind && unit.state !== 'IDLE' && unit.state !== 'RTB' && unit.state !== 'SPIN_DOWN') {
        this.releasePondReservation(unit);
        if (unit.state === 'SPIN_UP') {
          unit.state = 'SPIN_DOWN';
          unit.spinDownTimer = 0;
        } else {
          unit.state = 'RTB';
        }
        unit.abortReason = 'HIGH_WIND';
        unit.targetKey = null;
      }

      const { availablePonds } = this.getPondInventory();

      switch (unit.state) {
        case 'IDLE': {
          unit.abortReason = null;
          if (!isHighWind && availablePonds.length > 0 && hasEmergency) {
            const prospectiveTarget = this.selectBestTarget(unit, env);
            if (prospectiveTarget) {
              unit.state = 'SPIN_UP';
              unit.spinUpTimer = 0;
            }
          }
          break;
        }

        case 'SPIN_UP': {
          // Stay seated on helipad while rotors spool up before takeoff
          this.snapUnitToHelipadRoof(unit);
          unit.spinUpTimer += dt;
          if (isHighWind || availablePonds.length === 0 || !hasEmergency || !this.selectBestTarget(unit, env)) {
            unit.state = 'SPIN_DOWN';
            unit.spinDownTimer = 0;
            break;
          }
          if (unit.spinUpTimer >= ROTOR_SPIN_UP_DURATION || unit.rotorSpeed >= 0.99) {
            if (!this.requestWaterAssignment(unit, availablePonds)) {
              unit.state = 'SPIN_DOWN';
              unit.spinDownTimer = 0;
            }
          }
          break;
        }

        case 'SPIN_DOWN': {
          // Stay seated on helipad while rotors wind down smoothly after landing
          this.snapUnitToHelipadRoof(unit);
          unit.spinDownTimer += dt;
          if (!isHighWind && availablePonds.length > 0 && hasEmergency && this.selectBestTarget(unit, env)) {
            unit.state = 'SPIN_UP';
            unit.spinUpTimer = unit.rotorSpeed * ROTOR_SPIN_UP_DURATION;
            break;
          }
          if (unit.rotorSpeed <= 0.01 || unit.spinDownTimer >= ROTOR_SPIN_DOWN_DURATION) {
            unit.state = 'IDLE';
            unit.rotorSpeed = 0;
            unit.abortReason = null;
          }
          break;
        }

        case 'WAITING_FOR_WATER': {
          // Re-check capacity & active fire targets while holding; promote immediately if a pond freed up
          if (
            availablePonds.length === 0 ||
            !this.selectBestTarget(unit, env) ||
            !this.hasUnclaimedWaterCapacityFor(unit, availablePonds)
          ) {
            this.releasePondReservation(unit);
            unit.state = 'RTB';
            break;
          }

          if (this.waterWaitQueue[0] === unit.key) {
            const promotedPond = this.tryClaimUnreservedPond(unit, availablePonds);
            if (promotedPond) {
              unit.state = 'FETCH_WATER';
              unit.dipTimer = 0;
              break;
            }
          }

          const holdPt = this.computeHoldingStandoffPoint(unit, availablePonds);
          const distToHold = horizDistHelper(unit.pos.x, unit.pos.z, holdPt.x, holdPt.z);
          const facePondYaw = Math.atan2(holdPt.lookX - unit.pos.x, holdPt.lookZ - unit.pos.z);

          this.stepFlightPhysics(unit, dt, holdPt.x, holdPt.z, FLIGHT_CLEARANCE_Y, {
            overrideYaw: distToHold < 0.8 ? facePondYaw : undefined,
            levelAttitude: distToHold < 0.28,
            holdPosition: distToHold < 0.08
          });
          break;
        }

        case 'FETCH_WATER': {
          let pond = this.getCellByKey(unit.pondKey);
          const lockLost =
            !pond ||
            !pond.baseStats.isWaterBody ||
            pond.state === 'BURNED' ||
            pond.burnProgress >= 0.999 ||
            (pond.reservedByHelicopterId && pond.reservedByHelicopterId !== unit.key);

          if (lockLost) {
            this.releasePondReservation(unit);
            if (!this.selectBestTarget(unit, env) || !this.requestWaterAssignment(unit, availablePonds)) {
              unit.state = 'RTB';
              break;
            }
            if (unit.state !== 'FETCH_WATER') break;
            pond = this.getCellByKey(unit.pondKey);
          }

          // Abort & release lock to RTB if all emergencies resolved before dipping
          if (!pond || !this.selectBestTarget(unit, env)) {
            this.releasePondReservation(unit);
            this.processWaterWaitQueue(env);
            unit.state = 'RTB';
            break;
          }

          pond.reservedByHelicopterId = unit.key;
          const dist = this.stepFlightPhysics(unit, dt, pond.worldX, pond.worldZ, FLIGHT_CLEARANCE_Y);
          if (dist < 0.22) {
            unit.state = 'DIPPING';
            unit.dipTimer = 0;
            unit.dipRippleAccum = 0;
            if (this.audio) {
              this.audio.playWaterScoop();
            }
          }
          break;
        }

        case 'DIPPING': {
          const pond = this.getCellByKey(unit.pondKey);
          if (!pond || pond.state === 'BURNED' || pond.burnProgress >= 0.999) {
            this.releasePondReservation(unit);
            if (!this.selectBestTarget(unit, env) || !this.requestWaterAssignment(unit, availablePonds)) {
              unit.state = 'RTB';
            }
            break;
          }

          pond.reservedByHelicopterId = unit.key;

          // Level out & hover low over the pond for 2.0s while filling Bambi Bucket
          this.stepFlightPhysics(unit, dt, pond.worldX, pond.worldZ, POND_DIP_CLEARANCE_Y, {
            holdPosition: horizDistHelper(unit.pos.x, unit.pos.z, pond.worldX, pond.worldZ) < 0.08,
            levelAttitude: true
          });

          // Subtle rotor-wash spray mist while dipping
          unit.dipRippleAccum += dt * 7.0;
          while (unit.dipRippleAccum >= 1) {
            unit.dipRippleAccum -= 1;
            if (this.fireVFX && typeof this.fireVFX.spawnPondDipSpray === 'function') {
              const pondY = pond.mesh ? pond.mesh.position.y : pond.terrainY;
              this.fireVFX.spawnPondDipSpray(pond.worldX, pondY, pond.worldZ);
            }
          }

          unit.dipTimer += dt;
          if (unit.dipTimer >= DIP_DURATION) {
            // Consume 25% of the pond's water, immediately release lock, & promote FIFO waiting helicopter!
            this.fireSim.consumePondWater(pond, 0.25);
            this.releasePondReservation(unit);
            unit.hasWater = true;

            this.processWaterWaitQueue(env);

            const nextTarget = this.selectBestTarget(unit, env);
            if (nextTarget) {
              unit.targetKey = nextTarget.key;
              unit.state = 'FLY_TO_TARGET';
            } else {
              unit.targetKey = null;
              unit.state = 'RTB';
            }
          }
          break;
        }

        case 'FLY_TO_TARGET': {
          let target = this.getCellByKey(unit.targetKey);
          if (!this.isValidTargetCell(target)) {
            target = this.selectBestTarget(unit, env);
            unit.targetKey = target ? target.key : null;
          }

          if (!target) {
            unit.targetKey = null;
            unit.state = 'RTB';
            break;
          }

          const distToTarget = horizDistHelper(unit.pos.x, unit.pos.z, target.worldX, target.worldZ);
          // Turn smoothly into the oncoming wind on final approach (< 1.45 grid squares)
          const finalApproachOpts = distToTarget < 1.45
            ? { overrideYaw: intoWindYaw }
            : {};

          const distAfter = this.stepFlightPhysics(
            unit,
            dt,
            target.worldX,
            target.worldZ,
            FLIGHT_CLEARANCE_Y,
            finalApproachOpts
          );

          if (distAfter < 0.26) {
            unit.state = 'DROP_WATER';
            unit.dropHoverTimer = 0;
            unit.hasReleasedDrop = false;
          }
          break;
        }

        case 'DROP_WATER': {
          const target = this.getCellByKey(unit.targetKey);
          const dropX = target ? target.worldX : unit.pos.x;
          const dropZ = target ? target.worldZ : unit.pos.z;
          const dropTerrainY = target
            ? (target.mesh ? target.mesh.position.y : target.terrainY)
            : 0;

          this.stepFlightPhysics(unit, dt, dropX, dropZ, FLIGHT_CLEARANCE_Y, {
            overrideYaw: intoWindYaw,
            levelAttitude: true,
            holdPosition: horizDistHelper(unit.pos.x, unit.pos.z, dropX, dropZ) < 0.1
          });

          if (!unit.hasReleasedDrop) {
            unit.hasReleasedDrop = true;
            unit.hasWater = false;

            if (this.audio) {
              this.audio.playWaterDropHiss();
            }

            if (this.fireVFX && typeof this.fireVFX.triggerWaterDrop === 'function') {
              this.fireVFX.triggerWaterDrop(
                unit.pos.x,
                unit.pos.y - 0.1,
                unit.pos.z,
                dropX,
                dropTerrainY,
                dropZ,
                windDirX,
                windDirZ,
                env.windSpeed
              );
            }

            if (target) {
              this.fireSim.applyWaterDrop(target);
            }
          }

          unit.dropHoverTimer += dt;
          if (unit.dropHoverTimer >= DROP_HOVER_DURATION) {
            unit.targetKey = null;
            const refreshedPonds = this.getPondInventory().availablePonds;
            const nextTarget = !isHighWind ? this.selectBestTarget(unit, env) : null;

            if (!isHighWind && refreshedPonds.length > 0 && nextTarget) {
              if (this.requestWaterAssignment(unit, refreshedPonds)) {
                break;
              }
            }
            unit.state = 'RTB';
          }
          break;
        }

        case 'RTB': {
          // If safe wind returns mid-RTB and an emergency is active, allow immediate re-tasking
          if (!isHighWind) {
            unit.abortReason = null;
            if (unit.hasWater) {
              const urgentTarget = this.selectBestTarget(unit, env);
              if (urgentTarget) {
                unit.targetKey = urgentTarget.key;
                unit.state = 'FLY_TO_TARGET';
                break;
              }
            } else if (availablePonds.length > 0 && hasEmergency) {
              const nextTarget = this.selectBestTarget(unit, env);
              if (nextTarget && this.requestWaterAssignment(unit, availablePonds)) {
                break;
              }
            }
          }

          const { deckPos } = this.readHelipadRoofAnchor(unit.padMesh, unit.padYaw);
          const padRoofX = deckPos.x;
          const padRoofY = deckPos.y;
          const padRoofZ = deckPos.z;
          const distToPad = horizDistHelper(unit.pos.x, unit.pos.z, padRoofX, padRoofZ);

          // Cruise back at clearance altitude, then descend smoothly onto the exact Helipad roof anchor & tilt
          const rtbOpts = distToPad < 0.75
            ? {
                overrideYaw: unit.padYaw,
                levelAttitude: distToPad < 0.35,
                exactWorldY: THREE.MathUtils.lerp(
                  padRoofY,
                  padRoofY + (FLIGHT_CLEARANCE_Y - 0.6),
                  distToPad / 0.75
                )
              }
            : {};

          const afterDist = this.stepFlightPhysics(
            unit,
            dt,
            padRoofX,
            padRoofZ,
            FLIGHT_CLEARANCE_Y,
            rtbOpts
          );

          const vertDist = Math.abs(unit.pos.y - padRoofY);
          if (afterDist < 0.06 && vertDist < 0.06) {
            unit.state = 'SPIN_DOWN';
            unit.spinDownTimer = 0;
            unit.abortReason = null;
            unit.vx = 0;
            unit.vz = 0;
            unit.vy = 0;
            unit.ax = 0;
            unit.az = 0;
            this.snapUnitToHelipadRoof(unit);
          }
          break;
        }
      }

      // Advance main & tail rotor spin animations
      this.updateRotorAnimation(unit, dt);
    }
  }

  /**
   * Live pilot status tag for DevTools Helipad entries (e.g. [FLYING -> E6 House], [DIPPING WATER @ D4])
   */
  getHelipadStatusTag(cellX, cellZ, env) {
    const key = `${cellX},${cellZ}`;
    const unit = this.units.get(key);
    const { totalPonds, availablePonds } = this.getPondInventory();
    const isHighWind = env && env.windSpeed >= HIGH_WIND_CUTOFF;

    if (!unit || unit.state === 'IDLE') {
      if (isHighWind) return '[GROUNDED - HIGH WIND]';
      if (totalPonds === 0 || availablePonds.length === 0) return '[GROUNDED - NO WATER]';
      return '[STANDBY]';
    }

    switch (unit.state) {
      case 'SPIN_UP': {
        return '[SPOOLING UP]';
      }
      case 'SPIN_DOWN': {
        return '[LANDED - SPINNING DOWN]';
      }
      case 'WAITING_FOR_WATER': {
        return '[HOLDING - POND BUSY]';
      }
      case 'FETCH_WATER': {
        const pond = this.getCellByKey(unit.pondKey);
        const coord = pond ? cellToCoord(pond.cellX, pond.cellZ) : '??';
        return `[FLYING TO WATER @ ${coord}]`;
      }
      case 'DIPPING': {
        const pond = this.getCellByKey(unit.pondKey);
        const coord = pond ? cellToCoord(pond.cellX, pond.cellZ) : '??';
        return `[DIPPING WATER @ ${coord}]`;
      }
      case 'FLY_TO_TARGET': {
        const target = this.getCellByKey(unit.targetKey);
        const coord = target ? cellToCoord(target.cellX, target.cellZ) : '??';
        const label = target ? (OBJECT_LABELS[target.type] || target.type) : 'Target';
        return `[FLYING -> ${coord} ${label}]`;
      }
      case 'DROP_WATER': {
        const target = this.getCellByKey(unit.targetKey);
        const coord = target ? cellToCoord(target.cellX, target.cellZ) : '??';
        return `[DROPPING WATER @ ${coord}]`;
      }
      case 'RTB': {
        if (unit.abortReason === 'HIGH_WIND' || isHighWind) {
          return '[RTB - HIGH WIND]';
        }
        return `[RTB -> ${unit.padCoord}]`;
      }
      default:
        return '[STANDBY]';
    }
  }
}

function horizDistHelper(x1, z1, x2, z2) {
  return Math.hypot(x2 - x1, z2 - z1);
}

export function initHelicopterSystem(options) {
  return new HelicopterSystem(options);
}
