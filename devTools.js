/**
 * devTools.js - Developer Tools Overlay, Grid Coordinates, Variable Readout & Coordinate Object Registry
 *
 * Toggle Keybind: Backtick / Tilde (`)
 *
 * Features:
 * - Battleship-style 12x12 grid coordinate system:
 *   - Columns A–L (West to East, cellX = 0..11)
 *   - Rows 1–12 (North to South, cellZ = 0..11, with A1 at North-West)
 * - Plain grey constant-screen-size text for both outer headers (A–L, 1–12) and inner squares (A1–L12)
 * - Live plain grey Simulation Variables list on the left side below the compass
 * - Compact scrollable 144-square Coordinate Object List (A1..A12, B1..B12, ... L1..L12)
 *   detecting and tracking what object is on top of every coordinate in real time
 */

import * as THREE from 'three';

let GRID_DIVISIONS = 12;
let HALF_GRID = GRID_DIVISIONS / 2; // 6

function colIndexToLabel(colIdx) {
  if (colIdx < 0) return '?';
  if (colIdx < 26) return String.fromCharCode(65 + colIdx);
  return `A${String.fromCharCode(65 + (colIdx - 26))}`;
}

function colLabelToIndex(label) {
  const upper = (label || '').toUpperCase();
  if (upper.length === 1) {
    const code = upper.charCodeAt(0) - 65;
    return code >= 0 && code < 26 ? code : -1;
  }
  if (upper.length === 2 && upper[0] === 'A') {
    const code = upper.charCodeAt(1) - 65;
    return code >= 0 && code < 26 ? 26 + code : -1;
  }
  return -1;
}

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

export class DevTools {
  constructor(options = {}) {
    this.scene = options.scene;
    this.camera = options.camera;
    this.terrainMesh = options.terrainMesh;
    this.objectManager = options.objectManager || null;
    this.fireSim = options.fireSim || null;
    this.ui = options.ui || null;
    this.onToggle = options.onToggle || null;

    this.isEnabled = false;
    this.lastTerrainVersion = -1;
    this.lastVarsSignature = '';

    this.projVec = new THREE.Vector3();
    this.camSpaceVec = new THREE.Vector3();
    this.sampleScreenPt = { sx: 0, sy: 0, valid: false, camZ: 0 };
    this.tipScreenPt = { sx: 0, sy: 0, valid: false, camZ: 0 };
    this.neckScreenPt = { sx: 0, sy: 0, valid: false, camZ: 0 };
    this.tailScreenPt = { sx: 0, sy: 0, valid: false, camZ: 0 };

    // Preallocated buffers for zero-GC 3D wavy curve projection (25 samples per arrow)
    this.waveSteps = 24;
    this.waveSX = new Float64Array(this.waveSteps + 1);
    this.waveSY = new Float64Array(this.waveSteps + 1);
    this.waveValid = new Uint8Array(this.waveSteps + 1);

    this.canvasW = 0;
    this.canvasH = 0;
    this.dpr = 1;

    this.borderPoints = []; // { text, sampleX, sampleZ, worldX, worldZ, y, yOffset }
    this.cellPoints = [];   // { text, cellX, cellZ, worldX, worldZ, y, yOffset }
    this.windArrows = [];   // 3x3 grid of 9 wavy 3D floating wind arrows
    this.sortedWindArrows = [];

    // Structured registry of all 144 coordinates (sorted A1..A12, B1..B12, ... L1..L12) for DevTools & future simulation logic
    this.coordEntries = [];   // Ordered array of 144 entry objects
    this.coordMap = {};       // Keyed by coordinate string e.g. 'A1' -> entry

    this.initDOM();
    this.buildWindArrows();
    this.buildCoordinatePoints();
    this.buildCoordinateObjectList();
    this.bindEvents();
  }

  /**
   * Convert (cellX, cellZ) indices to Battleship coordinate string (e.g. 'A1'..'L12', 'A1'..'X24', 'A1'..'AF32')
   */
  static cellToCoord(cellX, cellZ) {
    if (cellX < 0 || cellX >= GRID_DIVISIONS || cellZ < 0 || cellZ >= GRID_DIVISIONS) {
      return null;
    }
    return `${colIndexToLabel(cellX)}${cellZ + 1}`;
  }

  /**
   * Convert Battleship coordinate string (e.g. 'C5', 'AA14') to { cellX, cellZ }
   */
  static coordToCell(coord) {
    if (typeof coord !== 'string' || coord.length < 2) return null;
    const match = /^([A-Za-z]+)(\d+)$/.exec(coord.trim());
    if (!match) return null;
    const cellX = colLabelToIndex(match[1]);
    const cellZ = parseInt(match[2], 10) - 1;
    if (cellX === -1 || cellX >= GRID_DIVISIONS || isNaN(cellZ) || cellZ < 0 || cellZ >= GRID_DIVISIONS) {
      return null;
    }
    return { cellX, cellZ };
  }

  /**
   * Format an object type ID (e.g. 'slashpile') into human-readable text ('Slash Pile')
   */
  static formatObjectType(type) {
    if (!type) return 'Empty';
    if (OBJECT_LABELS[type]) return OBJECT_LABELS[type];
    return type.charAt(0).toUpperCase() + type.slice(1);
  }

  /**
   * Attach or update FireSimulation reference for live cell fire/heat/fuel readouts
   */
  setFireSim(fireSim) {
    this.fireSim = fireSim || null;
    if (this.isEnabled) {
      this.syncCoordinateObjects(true);
    }
  }

  /**
   * Public helper for future features: get current object info at a coordinate (e.g. 'B4')
   */
  getObjectAtCoord(coord) {
    if (!coord) return null;
    this.syncCoordinateObjects();
    return this.coordMap[coord.toUpperCase()] || null;
  }

  /**
   * Public helper for future features: get ordered array of all 144 coordinate states
   */
  getAllCoordinateObjects() {
    this.syncCoordinateObjects();
    return this.coordEntries;
  }

  initDOM() {
    // 1. Full-viewport 2D canvas for crisp, constant-pixel-size plain grey grid coordinates
    this.gridCanvas = document.createElement('canvas');
    this.gridCanvas.id = 'devtools-grid-canvas';
    this.gridCanvas.style.display = 'none';
    this.ctx = this.gridCanvas.getContext('2d');
    document.body.appendChild(this.gridCanvas);

    // 2. Left-side HUD column directly below the top-left compass
    this.leftPanel = document.createElement('div');
    this.leftPanel.id = 'devtools-left-panel';
    this.leftPanel.style.display = 'none';

    // 2a. Simulation Variables readout
    this.varsHud = document.createElement('div');
    this.varsHud.id = 'devtools-vars-hud';

    // 2b. Coordinate Objects section (header + compact scrollable A1–L12 list)
    this.objectsSection = document.createElement('div');
    this.objectsSection.id = 'devtools-objects-section';

    this.objectsHeader = document.createElement('div');
    this.objectsHeader.id = 'devtools-objects-header';
    this.objectsHeader.textContent = 'Grid Squares (0/144 occupied):';

    this.objectsListEl = document.createElement('div');
    this.objectsListEl.id = 'devtools-objects-list';

    this.objectsSection.appendChild(this.objectsHeader);
    this.objectsSection.appendChild(this.objectsListEl);

    this.leftPanel.appendChild(this.varsHud);
    this.leftPanel.appendChild(this.objectsSection);
    document.body.appendChild(this.leftPanel);

    this.syncCanvasSize();
  }

  /**
   * Resize coordinate overlay, wind arrows, and square registry dynamically (6x6, 12x12, 24x24, 32x32)
   */
  resizeGrid(newGridSize) {
    const size = Number(newGridSize) || 12;
    GRID_DIVISIONS = size;
    HALF_GRID = size / 2;
    this.lastTerrainVersion = -1;

    this.buildWindArrows();
    this.buildCoordinatePoints();
    this.buildCoordinateObjectList();

    if (this.isEnabled) {
      this.syncTerrainHeights(true);
      this.syncCoordinateObjects(true);
      this.renderGridCoordinates();
    }
  }

  /**
   * Pre-build all coordinate rows sorted by column then row.
   * Updating rows in-place preserves scroll position when objects are added or deleted.
   */
  buildCoordinateObjectList() {
    this.coordEntries = [];
    this.coordMap = {};
    if (this.objectsListEl) {
      this.objectsListEl.innerHTML = '';
    }
    const frag = document.createDocumentFragment();

    for (let cellX = 0; cellX < GRID_DIVISIONS; cellX++) {
      for (let cellZ = 0; cellZ < GRID_DIVISIONS; cellZ++) {
        const coord = DevTools.cellToCoord(cellX, cellZ);
        const rowEl = document.createElement('div');
        rowEl.className = 'devtools-coord-row';
        rowEl.dataset.coord = coord;
        rowEl.dataset.type = '';
        const initialText = `${coord}: Empty`;
        rowEl.textContent = initialText;

        const entry = {
          coord,
          cellX,
          cellZ,
          hasObject: false,
          type: null,
          label: 'Empty',
          fireState: null,
          displayText: initialText,
          mesh: null,
          rowEl
        };

        this.coordEntries.push(entry);
        this.coordMap[coord] = entry;
        frag.appendChild(rowEl);
      }
    }

    this.objectsListEl.appendChild(frag);
    this.occupiedCount = 0;
    if (this.objectsHeader) {
      const totalSquares = GRID_DIVISIONS * GRID_DIVISIONS;
      this.objectsHeader.textContent = `Grid Squares (0/${totalSquares}):`;
    }
  }

  /**
   * Detect what object sits on each coordinate (A1–L12) from objectManager.grid and update changed rows
   */
  syncCoordinateObjects(force = false) {
    if (!this.objectManager || !this.objectManager.grid) return;

    const grid = this.objectManager.grid;
    let occupied = 0;
    let countChanged = force;

    for (let i = 0; i < this.coordEntries.length; i++) {
      const entry = this.coordEntries[i];
      const cellData = grid[entry.cellX] && grid[entry.cellX][entry.cellZ];

      const hasObj = Boolean(cellData && cellData.hasObject && cellData.type);
      const nextType = hasObj ? cellData.type : null;
      const nextMesh = hasObj ? cellData.mesh : null;

      if (hasObj) occupied++;

      const nextLabel = DevTools.formatObjectType(nextType);
      let nextFireTag = '';
      let nextFireStateAttr = '';

      if (hasObj && this.fireSim) {
        const fireCell = this.fireSim.getCellFireInfo(entry.cellX, entry.cellZ);
        if (fireCell && fireCell.baseStats) {
          const isWaterBody = Boolean(fireCell.baseStats.isWaterBody);
          if (entry.type === 'helipad' && typeof this.fireSim.getHelipadStatusTag === 'function') {
            nextFireTag = ` ${this.fireSim.getHelipadStatusTag(entry.cellX, entry.cellZ)}`;
            nextFireStateAttr = 'HELIPAD';
          } else if (fireCell.baseStats.isFirebreak) {
            nextFireTag = ' [FIREBREAK]';
            nextFireStateAttr = 'FIREBREAK';
          } else if (fireCell.state === 'BURNING') {
            const ignStr = typeof fireCell.ignitedAt === 'number'
              ? ` @${fireCell.ignitedAt.toFixed(1)}s`
              : '';
            const activeWord = isWaterBody ? 'BOILING' : 'BURNING';
            nextFireTag = ` [${activeWord} ${fireCell.remainingFuel.toFixed(1)}s${ignStr}]`;
            nextFireStateAttr = activeWord;
          } else if (fireCell.state === 'BURNED') {
            const doneWord = isWaterBody ? 'DRIED OUT' : 'BURNED';
            if (typeof fireCell.ignitedAt === 'number' && typeof fireCell.burnedAt === 'number') {
              nextFireTag = ` [${doneWord} @${fireCell.ignitedAt.toFixed(1)}s–${fireCell.burnedAt.toFixed(1)}s]`;
            } else if (typeof fireCell.burnedAt === 'number') {
              nextFireTag = ` [${doneWord} @${fireCell.burnedAt.toFixed(1)}s]`;
            } else {
              nextFireTag = ` [${doneWord}]`;
            }
            nextFireStateAttr = doneWord;
          } else if (fireCell.accumulatedHeat >= 0.5) {
            nextFireTag = ` [${Math.round(fireCell.accumulatedHeat)}/${Math.round(fireCell.effectiveIgnition)}°F]`;
            nextFireStateAttr = 'HEATING';
          } else {
            nextFireTag = ' [UNBURNED]';
            nextFireStateAttr = 'UNBURNED';
          }
        }
      }

      const nextText = hasObj ? `${entry.coord}: ${nextLabel}${nextFireTag}` : `${entry.coord}: Empty`;

      if (
        force ||
        entry.type !== nextType ||
        entry.hasObject !== hasObj ||
        entry.displayText !== nextText
      ) {
        if (entry.hasObject !== hasObj || entry.type !== nextType) {
          countChanged = true;
        }
        entry.hasObject = hasObj;
        entry.type = nextType;
        entry.mesh = nextMesh;
        entry.label = nextLabel;
        entry.fireState = nextFireStateAttr || null;
        entry.displayText = nextText;

        entry.rowEl.dataset.type = nextType || '';
        entry.rowEl.dataset.fire = nextFireStateAttr;
        entry.rowEl.textContent = nextText;
      } else {
        entry.mesh = nextMesh;
      }
    }

    if (countChanged || this.occupiedCount !== occupied) {
      this.occupiedCount = occupied;
      if (this.objectsHeader) {
        const totalSquares = GRID_DIVISIONS * GRID_DIVISIONS;
        this.objectsHeader.textContent = `Grid Squares (${occupied}/${totalSquares}):`;
      }
    }
  }

  syncCanvasSize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    if (this.canvasW !== w || this.canvasH !== h || this.dpr !== dpr) {
      this.canvasW = w;
      this.canvasH = h;
      this.dpr = dpr;
      this.gridCanvas.width = Math.round(w * dpr);
      this.gridCanvas.height = Math.round(h * dpr);
      this.gridCanvas.style.width = `${w}px`;
      this.gridCanvas.style.height = `${h}px`;
    }
  }

  /**
   * Build 3x3 grid of 9 medium wavy 3D wind arrows spread evenly across the active terrain grid
   */
  buildWindArrows() {
    this.windArrows = [];
    this.sortedWindArrows = [];
    const span = HALF_GRID * (2 / 3);
    const anchors = [-span, 0, span];
    for (let r = 0; r < anchors.length; r++) {
      for (let c = 0; c < anchors.length; c++) {
        const arrow = {
          anchorX: anchors[c],
          anchorZ: anchors[r],
          hoverY: 2.0,
          // Stagger wave & pulse phases organically so neighboring streams don't move in robotic lockstep
          phaseOffset: r * 1.45 + c * 2.25,
          pulseOffset: ((r * 3 + c) * 0.27) % 1,
          camDepth: 0
        };
        this.windArrows.push(arrow);
        this.sortedWindArrows.push(arrow);
      }
    }
  }

  /**
   * Build 3D anchor points for outer column/row headers and all inner cells
   */
  buildCoordinatePoints() {
    this.borderPoints = [];
    this.cellPoints = [];
    const borderOffset = HALF_GRID + 0.6;

    // 1. Column Headers along North edge (Z = -borderOffset, West -X to East +X)
    for (let cellX = 0; cellX < GRID_DIVISIONS; cellX++) {
      const worldX = cellX - HALF_GRID + 0.5;
      const worldZ = -borderOffset;
      this.borderPoints.push({
        text: colIndexToLabel(cellX),
        sampleX: worldX,
        sampleZ: -HALF_GRID,
        worldX,
        worldZ,
        y: 0,
        yOffset: 0.12
      });
    }

    // 2. Row Headers 1–12 along West edge (X = -6.6, North -Z to South +Z)
    for (let cellZ = 0; cellZ < GRID_DIVISIONS; cellZ++) {
      const worldX = -borderOffset;
      const worldZ = cellZ - HALF_GRID + 0.5;
      this.borderPoints.push({
        text: `${cellZ + 1}`,
        sampleX: -HALF_GRID,
        sampleZ: worldZ,
        worldX,
        worldZ,
        y: 0,
        yOffset: 0.12
      });
    }

    // 3. Inner Square Coordinate Labels (A1–L12) centered in every cell
    for (let cellZ = 0; cellZ < GRID_DIVISIONS; cellZ++) {
      for (let cellX = 0; cellX < GRID_DIVISIONS; cellX++) {
        const worldX = cellX - HALF_GRID + 0.5;
        const worldZ = cellZ - HALF_GRID + 0.5;
        this.cellPoints.push({
          text: DevTools.cellToCoord(cellX, cellZ),
          cellX,
          cellZ,
          worldX,
          worldZ,
          y: 0,
          yOffset: 0.06
        });
      }
    }

    this.syncTerrainHeights(true);
  }

  /**
   * Bilinearly sample exact terrain Y height at (x, z) across the active terrain mesh
   */
  sampleTerrainY(x, z) {
    if (!this.terrainMesh || !this.terrainMesh.geometry) return 0;
    const posAttr = this.terrainMesh.geometry.attributes.position;
    const vertsPerRow = Math.round(Math.sqrt(posAttr.count));
    const segments = Math.max(1, vertsPerRow - 1);

    const fx = THREE.MathUtils.clamp(((x + HALF_GRID) / GRID_DIVISIONS) * segments, 0, segments);
    const fz = THREE.MathUtils.clamp(((z + HALF_GRID) / GRID_DIVISIONS) * segments, 0, segments);

    const ix0 = Math.floor(fx);
    const iz0 = Math.floor(fz);
    const ix1 = Math.min(ix0 + 1, segments);
    const iz1 = Math.min(iz0 + 1, segments);

    const tx = fx - ix0;
    const tz = fz - iz0;

    const y00 = posAttr.getY(iz0 * vertsPerRow + ix0);
    const y10 = posAttr.getY(iz0 * vertsPerRow + ix1);
    const y01 = posAttr.getY(iz1 * vertsPerRow + ix0);
    const y11 = posAttr.getY(iz1 * vertsPerRow + ix1);

    const y0 = y00 * (1 - tx) + y10 * tx;
    const y1 = y01 * (1 - tx) + y11 * tx;
    return y0 * (1 - tz) + y1 * tz;
  }

  /**
   * Update cached 3D anchor Y elevations when terrain is sculpted
   */
  syncTerrainHeights(force = false) {
    if (!this.terrainMesh || !this.terrainMesh.geometry) return;
    const posAttr = this.terrainMesh.geometry.attributes.position;

    if (!force && posAttr.version === this.lastTerrainVersion) {
      return;
    }
    this.lastTerrainVersion = posAttr.version;

    for (let i = 0; i < this.borderPoints.length; i++) {
      const item = this.borderPoints[i];
      item.y = this.sampleTerrainY(item.sampleX, item.sampleZ) + item.yOffset;
    }

    for (let i = 0; i < this.cellPoints.length; i++) {
      const item = this.cellPoints[i];
      item.y = this.sampleTerrainY(item.worldX, item.worldZ) + item.yOffset;
    }

    // Float each of the 9 wavy wind arrows cleanly above local trees and sculpted hills
    for (let a = 0; a < this.windArrows.length; a++) {
      const arrow = this.windArrows[a];
      let localMaxY = 0;
      for (let i = 0; i < this.cellPoints.length; i++) {
        const cell = this.cellPoints[i];
        if (
          Math.abs(cell.worldX - arrow.anchorX) <= 2.0 &&
          Math.abs(cell.worldZ - arrow.anchorZ) <= 2.0
        ) {
          const groundY = cell.y - cell.yOffset;
          if (groundY > localMaxY) localMaxY = groundY;
        }
      }
      arrow.hoverY = Math.max(0, localMaxY) + 2.0;
    }
  }

  /**
   * Evaluate 3D world position along a wavy wind arrow at normalized s in [0..1]
   * and project into screen space (writing into outPt to avoid allocations)
   */
  evalWavyArrowPoint(
    arrow,
    s,
    halfLen,
    dirX,
    dirZ,
    perpX,
    perpZ,
    waveCycles,
    waveTimePhase,
    waveAmp,
    nearZ,
    w,
    h,
    outPt
  ) {
    const along = (s * 2 - 1) * halfLen;
    // Smoothly taper wave amplitude to 0 into the stationary arrowhead (s = 0.87..1.0)
    const shaftEndS = 0.87;
    let taper = 0;
    if (waveAmp > 0 && s < shaftEndS) {
      const u = s / shaftEndS;
      const t = Math.max(0, (u - 0.55) / 0.45);
      taper = Math.cos(t * Math.PI * 0.5);
    }
    const lateral = taper > 0
      ? Math.sin(s * waveCycles - waveTimePhase + arrow.phaseOffset) * waveAmp * taper
      : 0;

    const wx = arrow.anchorX + dirX * along + perpX * lateral;
    const wy = arrow.hoverY;
    const wz = arrow.anchorZ + dirZ * along + perpZ * lateral;

    this.camSpaceVec.set(wx, wy, wz).applyMatrix4(this.camera.matrixWorldInverse);
    outPt.camZ = this.camSpaceVec.z;

    if (this.camSpaceVec.z > nearZ) {
      outPt.valid = false;
      return outPt;
    }

    this.projVec.copy(this.camSpaceVec).applyMatrix4(this.camera.projectionMatrix);
    outPt.sx = (this.projVec.x * 0.5 + 0.5) * w;
    outPt.sy = (-this.projVec.y * 0.5 + 0.5) * h;
    outPt.valid = true;
    return outPt;
  }

  /**
   * Render 3x3 grid of 9 animated wavy 3D wind arrows (~3 squares long each)
   * with notched arrowheads and glowing pulse dots riding along each sine-wave curve
   */
  renderFloatingWindArrow(ctx, w, h, now) {
    const cm = this.ui && this.ui.controlMode;
    const windAngle = cm && typeof cm.windAngle === 'number' ? cm.windAngle : 90;
    const windSpeed = cm && cm.values && typeof cm.values.windSpeed === 'number' ? cm.values.windSpeed : 26;

    const rad = (windAngle * Math.PI) / 180;
    const dirX = Math.cos(rad);
    const dirZ = -Math.sin(rad);
    // Horizontal side-to-side unit vector perpendicular to wind direction on XZ plane
    const perpX = Math.sin(rad);
    const perpZ = Math.cos(rad);

    const halfLen = Math.max(1.0, HALF_GRID * 0.25); // Proportional ~3 squares on 12x12, scales smoothly to 6x6/24x24/32x32
    const waveCycles = 1.65 * Math.PI * 2; // Smooth ~1.65 sine waves per arrow
    const waveAmp = 0.24; // Side-to-side slither amplitude in grid units
    const nowSec = now * 0.001;
    // Traveling wave speed & pulse flow speed both scale with Wind Speed (2–50 km/h)
    const waveTimePhase = nowSec * (2.0 + (windSpeed / 50) * 4.6);
    const pulseSpeedNorm = 0.55 + (windSpeed / 50) * 1.75;

    const invWorld = this.camera.matrixWorldInverse;
    const nearZ = -(this.camera.near + 0.05);

    // Sort 9 arrows back-to-front by camera-space Z depth
    for (let i = 0; i < this.sortedWindArrows.length; i++) {
      const arrow = this.sortedWindArrows[i];
      this.camSpaceVec.set(arrow.anchorX, arrow.hoverY, arrow.anchorZ).applyMatrix4(invWorld);
      arrow.camDepth = this.camSpaceVec.z; // More negative = further away in Three.js camera space
    }
    this.sortedWindArrows.sort((a, b) => a.camDepth - b.camDepth);

    const steps = this.waveSteps;
    const shaftEndS = 0.87; // Leave room at tip (0.87..1.0) for the notched arrowhead

    ctx.save();

    for (let a = 0; a < this.sortedWindArrows.length; a++) {
      const arrow = this.sortedWindArrows[a];

      // Evaluate straight centerline tail (s=0), neck (s=0.87), and tip (s=1.0) with waveAmp=0
      // so arrowhead position, angle, and size remain completely stationary along the wind direction
      this.evalWavyArrowPoint(
        arrow, 0, halfLen, dirX, dirZ, perpX, perpZ,
        waveCycles, waveTimePhase, 0, nearZ, w, h, this.tailScreenPt
      );
      this.evalWavyArrowPoint(
        arrow, shaftEndS, halfLen, dirX, dirZ, perpX, perpZ,
        waveCycles, waveTimePhase, 0, nearZ, w, h, this.neckScreenPt
      );
      this.evalWavyArrowPoint(
        arrow, 1.0, halfLen, dirX, dirZ, perpX, perpZ,
        waveCycles, waveTimePhase, 0, nearZ, w, h, this.tipScreenPt
      );

      // Sample smooth wavy polyline along s in [0 .. shaftEndS]
      let validCount = 0;
      for (let i = 0; i <= steps; i++) {
        const s = (i / steps) * shaftEndS;
        const pt = this.evalWavyArrowPoint(
          arrow, s, halfLen, dirX, dirZ, perpX, perpZ,
          waveCycles, waveTimePhase, waveAmp, nearZ, w, h, this.sampleScreenPt
        );
        if (pt.valid) {
          this.waveSX[i] = pt.sx;
          this.waveSY[i] = pt.sy;
          this.waveValid[i] = 1;
          validCount++;
        } else {
          this.waveValid[i] = 0;
        }
      }

      if (validCount < 2 && !this.tipScreenPt.valid) continue;

      const approxSpan = (this.tailScreenPt.valid && this.tipScreenPt.valid)
        ? Math.hypot(this.tipScreenPt.sx - this.tailScreenPt.sx, this.tipScreenPt.sy - this.tailScreenPt.sy)
        : 90;

      const shaftWidth = THREE.MathUtils.clamp(approxSpan * 0.038, 3.2, 6.2);
      const headLen = THREE.MathUtils.clamp(approxSpan * 0.20, 11, 22);
      const headHalfW = headLen * 0.62;

      // Helper to trace the sampled wavy path into current canvas path
      const traceWavePath = () => {
        ctx.beginPath();
        let started = false;
        for (let i = 0; i <= steps; i++) {
          if (!this.waveValid[i]) {
            started = false;
            continue;
          }
          if (!started) {
            ctx.moveTo(this.waveSX[i], this.waveSY[i]);
            started = true;
          } else {
            ctx.lineTo(this.waveSX[i], this.waveSY[i]);
          }
        }
      };

      // 1. Subtle dark contrast under-stroke for clean readability over green grid lines
      ctx.shadowBlur = 0;
      traceWavePath();
      ctx.lineWidth = shaftWidth + 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(10, 15, 28, 0.34)';
      ctx.stroke();

      // 2. Semi-transparent Grey/Cyan Wavy Shaft with soft cyan glow
      ctx.shadowColor = 'rgba(34, 211, 238, 0.42)';
      ctx.shadowBlur = 9;
      traceWavePath();
      ctx.lineWidth = shaftWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(142, 198, 218, 0.56)';
      ctx.stroke();

      // 3. Glowing Pulse Dots riding directly along the wavy 3D sine curve
      const pulseCount = 2;
      const pulseRadius = THREE.MathUtils.clamp(shaftWidth * 0.54, 2.1, 3.6);
      ctx.shadowColor = 'rgba(103, 232, 249, 0.65)';
      ctx.shadowBlur = 7;

      for (let p = 0; p < pulseCount; p++) {
        const phase = (nowSec * pulseSpeedNorm + p / pulseCount + arrow.pulseOffset) % 1;
        const sPulse = phase * shaftEndS;
        const pulsePt = this.evalWavyArrowPoint(
          arrow, sPulse, halfLen, dirX, dirZ, perpX, perpZ,
          waveCycles, waveTimePhase, waveAmp, nearZ, w, h, this.sampleScreenPt
        );
        if (!pulsePt.valid) continue;

        const fade = Math.min(phase / 0.15, (1 - phase) / 0.15, 1);
        ctx.beginPath();
        ctx.arc(pulsePt.sx, pulsePt.sy, pulseRadius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(224, 242, 254, ${(0.8 * fade).toFixed(3)})`;
        ctx.fill();
      }

      // 4. Notched Directional Arrowhead steering smoothly with the waving tip tangent
      if (this.tipScreenPt.valid && this.neckScreenPt.valid) {
        const tdx = this.tipScreenPt.sx - this.neckScreenPt.sx;
        const tdy = this.tipScreenPt.sy - this.neckScreenPt.sy;
        const tLen = Math.hypot(tdx, tdy);

        if (tLen > 1.5) {
          const ux = tdx / tLen;
          const uy = tdy / tLen;
          const px = -uy;
          const py = ux;

          const tipPeakX = this.tipScreenPt.sx + ux * 2.5;
          const tipPeakY = this.tipScreenPt.sy + uy * 2.5;
          const baseX = tipPeakX - ux * headLen;
          const baseY = tipPeakY - uy * headLen;

          ctx.shadowColor = 'rgba(34, 211, 238, 0.48)';
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.moveTo(tipPeakX, tipPeakY);
          ctx.lineTo(baseX + px * headHalfW, baseY + py * headHalfW);
          ctx.lineTo(baseX + ux * (headLen * 0.24), baseY + uy * (headLen * 0.24));
          ctx.lineTo(baseX - px * headHalfW, baseY - py * headHalfW);
          ctx.closePath();
          ctx.fillStyle = 'rgba(138, 208, 230, 0.62)';
          ctx.fill();
          ctx.lineWidth = 1.3;
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
          ctx.stroke();
        } else {
          // Foreshortened head-on orb fallback
          ctx.beginPath();
          ctx.arc(this.tipScreenPt.sx, this.tipScreenPt.sy, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(138, 208, 230, 0.62)';
          ctx.fill();
        }
      }
    }

    ctx.restore();
  }

  /**
   * Render constant-screen-size plain grey coordinate labels & floating 3D wind arrow
   */
  renderGridCoordinates(now = performance.now()) {
    if (!this.camera || !this.ctx) return;

    this.syncCanvasSize();
    this.camera.updateMatrixWorld();

    const ctx = this.ctx;
    const w = this.canvasW;
    const h = this.canvasH;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, w, h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    // 1. Inner Square Coordinates — plain grey, crisp & readable across 6x6 through 32x32
    const innerFontPx = GRID_DIVISIONS >= 24 ? 11 : 15;
    ctx.font = `700 ${innerFontPx}px ui-monospace, SFMono-Regular, Consolas, "Segoe UI", monospace`;
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
    ctx.fillStyle = '#9ca3af';

    for (let i = 0; i < this.cellPoints.length; i++) {
      const item = this.cellPoints[i];
      this.projVec.set(item.worldX, item.y, item.worldZ).project(this.camera);

      if (this.projVec.z < -1 || this.projVec.z > 1) continue;

      const sx = (this.projVec.x * 0.5 + 0.5) * w;
      const sy = (-this.projVec.y * 0.5 + 0.5) * h;

      if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;

      ctx.strokeText(item.text, sx, sy);
      ctx.fillText(item.text, sx, sy);
    }

    // 2. Outer Border Headers (A–L, 1–12) — slightly larger/bolder plain grey text
    ctx.font = '800 20px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
    ctx.fillStyle = '#b8bfc9';

    for (let i = 0; i < this.borderPoints.length; i++) {
      const item = this.borderPoints[i];
      this.projVec.set(item.worldX, item.y, item.worldZ).project(this.camera);

      if (this.projVec.z < -1 || this.projVec.z > 1) continue;

      const sx = (this.projVec.x * 0.5 + 0.5) * w;
      const sy = (-this.projVec.y * 0.5 + 0.5) * h;

      if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;

      ctx.strokeText(item.text, sx, sy);
      ctx.fillText(item.text, sx, sy);
    }

    // 3. Floating 3D Wind Arrow (~4 grid squares long) centered above the terrain grid
    this.renderFloatingWindArrow(ctx, w, h, now);

    ctx.restore();
  }

  /**
   * Update plain grey Simulation Variables readout below the top-left compass
   */
  updateVariablesHUD() {
    if (!this.varsHud) return;

    const cm = this.ui && this.ui.controlMode;
    const windAngle = cm && typeof cm.windAngle === 'number' ? cm.windAngle : 90;
    const cardinal = cm && typeof cm.getCardinal === 'function' ? cm.getCardinal(windAngle) : 'N';
    const vals = (cm && cm.values) || {
      temperature: 1111,
      humidity: 50,
      windSpeed: 26,
      fuelMoisture: 18.5
    };

    const elapsedStr = this.fireSim && typeof this.fireSim.getFormattedTime === 'function'
      ? this.fireSim.getFormattedTime()
      : '00:00.0s';

    const sig = `${vals.temperature}|${vals.humidity}|${windAngle}|${cardinal}|${vals.windSpeed}|${vals.fuelMoisture}|${elapsedStr}`;
    if (sig === this.lastVarsSignature) return;
    this.lastVarsSignature = sig;

    this.varsHud.textContent =
      `Temperature: ${vals.temperature}°F\n` +
      `Humidity: ${vals.humidity}%\n` +
      `Wind Direction: ${windAngle}° (${cardinal})\n` +
      `Wind Speed: ${vals.windSpeed} km/h\n` +
      `Fuel Moisture: ${vals.fuelMoisture}%\n` +
      `Elapsed Time: ${elapsedStr}`;
  }

  bindEvents() {
    // Isolate scrolling & mouse interaction on the scrollable coordinate list from 3D camera/terrain
    const stopPropagation = (e) => e.stopPropagation();
    this.objectsListEl.addEventListener('wheel', stopPropagation, { passive: true });
    this.objectsListEl.addEventListener('pointerdown', stopPropagation);
    this.objectsListEl.addEventListener('mousedown', stopPropagation);
    this.objectsListEl.addEventListener('touchstart', stopPropagation, { passive: true });
    this.objectsListEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;

      // Ignore keybind while typing in numeric/text inputs
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Backquote' || e.key === '`' || e.key === '~') {
        e.preventDefault();
        this.toggle();
      }
    });

    window.addEventListener('resize', () => {
      if (this.isEnabled) {
        this.syncCanvasSize();
      }
    });
  }

  toggle() {
    this.setEnabled(!this.isEnabled);
  }

  setEnabled(enabled) {
    this.isEnabled = Boolean(enabled);
    this.gridCanvas.style.display = this.isEnabled ? 'block' : 'none';
    this.leftPanel.style.display = this.isEnabled ? 'flex' : 'none';

    if (this.isEnabled) {
      this.lastVarsSignature = '';
      this.syncTerrainHeights(true);
      this.updateVariablesHUD();
      this.syncCoordinateObjects(true);
      this.renderGridCoordinates();
    }

    if (typeof this.onToggle === 'function') {
      this.onToggle(this.isEnabled);
    }
  }

  /**
   * Per-frame update when DevTools is enabled
   */
  update(now = performance.now()) {
    if (!this.isEnabled) return;
    this.syncTerrainHeights(false);
    this.updateVariablesHUD();
    this.syncCoordinateObjects(false);
    this.renderGridCoordinates(now);
  }
}

export function initDevTools(options) {
  return new DevTools(options);
}
