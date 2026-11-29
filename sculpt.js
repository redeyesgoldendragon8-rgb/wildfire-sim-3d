/**
 * sculpt.js - Real-time 3D Terrain Sculpting Engine
 * 
 * Features:
 * - Raycasting grid intersection detection
 * - Linear falloff math: 1 - (distance / radius)
 * - Real-time vertex position mutation & computeVertexNormals() updates
 * - 12x12 grid lines update synchronization (curving smoothly over hills)
 * - Glowing cyan brush ring indicator following mouse
 * - Bi-directional binding with UI Sculpt Mode controls (Green +, Red -, Strength 1-100%, Radius 1-5)
 */

import * as THREE from 'three';

/**
 * Creates 12x12 grid line geometry (13x13 lines sampled smoothly along terrain vertices)
 */
export function create12x12GridLines(terrainGeometry, gridDivisions = 12) {
  const GRID_DIVISIONS = gridDivisions || 12;
  const posAttr = terrainGeometry.attributes.position;
  const numVertsPerRow = Math.round(Math.sqrt(posAttr.count));
  const SEGMENTS = numVertsPerRow - 1;
  const STRIDE = Math.max(1, Math.round(SEGMENTS / GRID_DIVISIONS));

  const lineCount = (GRID_DIVISIONS + 1) * SEGMENTS * 2;
  const linePositions = new Float32Array(lineCount * 2 * 3);
  let ptr = 0;

  // 1. Horizontal lines (along X axis)
  for (let m = 0; m <= GRID_DIVISIONS; m++) {
    const row = Math.min(SEGMENTS, m * STRIDE);
    for (let s = 0; s < SEGMENTS; s++) {
      const idx1 = row * numVertsPerRow + s;
      const idx2 = row * numVertsPerRow + (s + 1);

      linePositions[ptr++] = posAttr.getX(idx1);
      linePositions[ptr++] = posAttr.getY(idx1);
      linePositions[ptr++] = posAttr.getZ(idx1);

      linePositions[ptr++] = posAttr.getX(idx2);
      linePositions[ptr++] = posAttr.getY(idx2);
      linePositions[ptr++] = posAttr.getZ(idx2);
    }
  }

  // 2. Vertical lines (along Z axis)
  for (let k = 0; k <= GRID_DIVISIONS; k++) {
    const col = Math.min(SEGMENTS, k * STRIDE);
    for (let s = 0; s < SEGMENTS; s++) {
      const idx1 = s * numVertsPerRow + col;
      const idx2 = (s + 1) * numVertsPerRow + col;

      linePositions[ptr++] = posAttr.getX(idx1);
      linePositions[ptr++] = posAttr.getY(idx1);
      linePositions[ptr++] = posAttr.getZ(idx1);

      linePositions[ptr++] = posAttr.getX(idx2);
      linePositions[ptr++] = posAttr.getY(idx2);
      linePositions[ptr++] = posAttr.getZ(idx2);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Updates grid line vertex positions from mutated terrain geometry
 */
export function update12x12GridLines(gridGeometry, terrainGeometry, gridDivisions = 12) {
  const GRID_DIVISIONS = gridDivisions || 12;
  const posAttr = terrainGeometry.attributes.position;
  const linePosAttr = gridGeometry.attributes.position;
  const numVertsPerRow = Math.round(Math.sqrt(posAttr.count));
  const SEGMENTS = numVertsPerRow - 1;
  const STRIDE = Math.max(1, Math.round(SEGMENTS / GRID_DIVISIONS));
  let ptr = 0;

  // 1. Horizontal lines
  for (let m = 0; m <= GRID_DIVISIONS; m++) {
    const row = Math.min(SEGMENTS, m * STRIDE);
    for (let s = 0; s < SEGMENTS; s++) {
      const idx1 = row * numVertsPerRow + s;
      const idx2 = row * numVertsPerRow + (s + 1);

      linePosAttr.setXYZ(ptr++, posAttr.getX(idx1), posAttr.getY(idx1), posAttr.getZ(idx1));
      linePosAttr.setXYZ(ptr++, posAttr.getX(idx2), posAttr.getY(idx2), posAttr.getZ(idx2));
    }
  }

  // 2. Vertical lines
  for (let k = 0; k <= GRID_DIVISIONS; k++) {
    const col = Math.min(SEGMENTS, k * STRIDE);
    for (let s = 0; s < SEGMENTS; s++) {
      const idx1 = s * numVertsPerRow + col;
      const idx2 = (s + 1) * numVertsPerRow + col;

      linePosAttr.setXYZ(ptr++, posAttr.getX(idx1), posAttr.getY(idx1), posAttr.getZ(idx1));
      linePosAttr.setXYZ(ptr++, posAttr.getX(idx2), posAttr.getY(idx2), posAttr.getZ(idx2));
    }
  }

  linePosAttr.needsUpdate = true;
  gridGeometry.computeBoundingSphere();
}

export class Sculpter {
  constructor(options = {}) {
    this.scene = options.scene;
    this.camera = options.camera;
    this.renderer = options.renderer;
    this.terrainMesh = options.terrainMesh;
    this.gridLinesMesh = options.gridLinesMesh;
    this.controls = options.controls;
    this.ui = options.ui;
    this.historyManager = options.historyManager || null;
    this.audio = options.audio || null;
    this.gridDivisions = options.gridDivisions || 12;

    // Brush state
    this.radius = 3;       // 1 to 5 scale
    this.strength = 50;    // 1% to 100%
    this.mode = null;      // 'raise', 'lower', or null
    this.isSculpting = false;
    this.strokeBeforeHeights = null;

    // Raycasting tools
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2(-999, -999);
    this.currentIntersection = null;

    this.initBrushRing();
    this.bindEvents();
    this.bindUI();
  }

  /**
   * Set object manager reference for terrain hugging updates & tool state coordination
   */
  setObjectManager(objectManager) {
    this.objectManager = objectManager;
  }

  /**
   * Set history manager reference for stroke-level Ctrl+Z undo/redo
   */
  setHistoryManager(historyManager) {
    this.historyManager = historyManager || null;
  }

  /**
   * Snapshot current terrain vertex Y elevations into a compact Float32Array
   */
  captureHeights() {
    if (!this.terrainMesh || !this.terrainMesh.geometry) {
      return new Float32Array(0);
    }
    const posAttr = this.terrainMesh.geometry.attributes.position;
    const heights = new Float32Array(posAttr.count);
    for (let i = 0; i < posAttr.count; i++) {
      heights[i] = posAttr.getY(i);
    }
    return heights;
  }

  /**
   * Restore terrain vertex Y elevations from a Float32Array snapshot and sync grid/objects
   */
  applyHeights(heights) {
    if (!this.terrainMesh || !this.terrainMesh.geometry || !heights) return;

    const geo = this.terrainMesh.geometry;
    const posAttr = geo.attributes.position;
    const len = Math.min(posAttr.count, heights.length);

    for (let i = 0; i < len; i++) {
      posAttr.setY(i, heights[i]);
    }

    posAttr.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    if (this.gridLinesMesh) {
      update12x12GridLines(this.gridLinesMesh.geometry, geo, this.gridDivisions);
    }

    if (this.mode !== null && this.mouse.x > -10) {
      this.raycaster.setFromCamera(this.mouse, this.camera);
      const newIntersects = this.raycaster.intersectObject(this.terrainMesh);
      if (newIntersects.length > 0) {
        this.currentIntersection = newIntersects[0];
        const hp = this.currentIntersection.point;
        this.brushRing.position.set(hp.x, hp.y + 0.05, hp.z);
      }
    }

    if (this.objectManager) {
      this.objectManager.updatePlacedObjectsPositionAndOrientation();
      if (typeof this.objectManager.refreshCurrentCellHeight === 'function') {
        this.objectManager.refreshCurrentCellHeight();
      }
    }
  }

  /**
   * Rebuild the 3D terrain mesh & green grid overlay cleanly to a new Grid Size (6, 12, 24, 32)
   */
  setGridSize(newGridSize) {
    const size = Number(newGridSize) || 12;
    this.finishActiveStroke();
    this.gridDivisions = size;
    this.currentIntersection = null;
    if (this.brushRing) {
      this.brushRing.visible = false;
    }

    const stride = size <= 24 ? 3 : 2;
    const segments = size * stride;

    const newTerrainGeo = new THREE.PlaneGeometry(size, size, segments, segments);
    newTerrainGeo.rotateX(-Math.PI / 2);
    newTerrainGeo.computeVertexNormals();
    newTerrainGeo.computeBoundingBox();
    newTerrainGeo.computeBoundingSphere();

    if (this.terrainMesh) {
      if (this.terrainMesh.geometry) this.terrainMesh.geometry.dispose();
      this.terrainMesh.geometry = newTerrainGeo;
    }

    if (this.gridLinesMesh) {
      const newGridGeo = create12x12GridLines(newTerrainGeo, size);
      if (this.gridLinesMesh.geometry) this.gridLinesMesh.geometry.dispose();
      this.gridLinesMesh.geometry = newGridGeo;
    }
  }

  /**
   * Finalize an in-progress sculpt drag stroke and record to undo history if terrain changed
   */
  finishActiveStroke() {
    if (!this.isSculpting) return;

    this.isSculpting = false;
    if (this.controls && !document.body.classList.contains('menu-open')) {
      this.controls.enabled = true;
    }

    if (this.strokeBeforeHeights && this.historyManager) {
      const afterHeights = this.captureHeights();
      let changed = false;
      for (let i = 0; i < afterHeights.length; i++) {
        if (Math.abs(afterHeights[i] - this.strokeBeforeHeights[i]) > 1e-5) {
          changed = true;
          break;
        }
      }
      if (changed) {
        this.historyManager.record({
          kind: 'sculpt',
          beforeHeights: this.strokeBeforeHeights,
          afterHeights
        });
      }
    }

    this.strokeBeforeHeights = null;
  }

  /**
   * Create visual glowing cyan ring showing brush radius on the terrain surface
   */
  initBrushRing() {
    const ringGeo = new THREE.RingGeometry(0.95, 1.0, 32);
    ringGeo.rotateX(-Math.PI / 2); // Lay flat

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthTest: false
    });

    this.brushRing = new THREE.Mesh(ringGeo, ringMat);
    this.brushRing.renderOrder = 999;
    this.brushRing.visible = false;
    this.scene.add(this.brushRing);
  }

  /**
   * Update cyan brush ring size and scale based on radius setting
   */
  updateBrushRingScale() {
    const worldRadius = this.radius * 0.7; // Intuitive 3D world scaling
    this.brushRing.scale.set(worldRadius, 1, worldRadius);
  }

  /**
   * Bind raycasting and pointer drag event listeners
   */
  bindEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointermove', (e) => this.onPointerMove(e));
    dom.addEventListener('pointerdown', (e) => this.onPointerDown(e), true);
    window.addEventListener('pointerup', () => this.onPointerUp());
  }

  /**
   * Connect UI SculptMode controls (Green +, Red -, Strength, Radius)
   */
  bindUI() {
    if (!this.ui || !this.ui.buildMode || !this.ui.buildMode.sculptMode) return;

    const sculptUI = this.ui.buildMode.sculptMode;

    // Set initial values
    this.radius = sculptUI.radius || 3;
    this.strength = sculptUI.strength || 50;
    this.mode = sculptUI.selectedTool || null;
    this.updateBrushRingScale();

    // Listen to sculpt tool selection (+ / - buttons)
    const origSelectTool = sculptUI.onToolSelect;
    sculptUI.onToolSelect = (toolId) => {
      this.mode = toolId; // 'raise', 'lower', or null
      this.brushRing.visible = (this.mode !== null && this.currentIntersection !== null);
      if (this.mode !== null && this.objectManager) {
        this.objectManager.cancelActiveTool(false);
      }
      if (typeof origSelectTool === 'function') origSelectTool(toolId);
    };

    // Listen to Strength & Radius slider changes
    const origChangeParams = sculptUI.onChangeParams;
    sculptUI.onChangeParams = (params) => {
      this.strength = params.strength;
      this.radius = params.radius;
      this.updateBrushRingScale();
      if (typeof origChangeParams === 'function') origChangeParams(params);
    };
  }

  onPointerMove(e) {
    if (document.body.classList.contains('menu-open')) {
      this.currentIntersection = null;
      this.brushRing.visible = false;
      return;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster.intersectObject(this.terrainMesh);

    if (intersects.length > 0) {
      this.currentIntersection = intersects[0];
      const hitPoint = this.currentIntersection.point;

      // Position cyan brush ring slightly above terrain at hit location
      this.brushRing.position.set(hitPoint.x, hitPoint.y + 0.05, hitPoint.z);
      this.brushRing.visible = (this.mode !== null);

      // Perform sculpting if currently dragging mouse
      if (this.isSculpting && (this.mode === 'raise' || this.mode === 'lower')) {
        this.sculptAtPoint(hitPoint);
      }
    } else {
      this.currentIntersection = null;
      this.brushRing.visible = false;
    }
  }

  onPointerDown(e) {
    if (document.body.classList.contains('menu-open')) return;
    // Only sculpt if primary mouse button (Left Click) is pressed & sculpt tool is active
    if (e.button !== 0 || !this.mode) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster.intersectObject(this.terrainMesh);

    if (intersects.length > 0) {
      this.currentIntersection = intersects[0];
      this.strokeBeforeHeights = this.captureHeights();
      this.isSculpting = true;

      // Temporarily disable OrbitControls camera rotation while sculpting
      if (this.controls) {
        this.controls.enabled = false;
      }

      this.sculptAtPoint(this.currentIntersection.point);
    }
  }

  onPointerUp() {
    this.finishActiveStroke();
  }

  /**
   * Primary Sculpt Logic: Loop through terrain vertices & apply linear falloff
   * Math: 1 - (distance / radius)
   */
  sculptAtPoint(hitPoint) {
    if (!this.terrainMesh || !this.mode) return;

    const geo = this.terrainMesh.geometry;
    const posAttr = geo.attributes.position;
    const count = posAttr.count;

    const brushWorldRadius = this.radius * 0.7; // Scaling to world space
    const speedFactor = (this.strength / 100) * 0.12; // Sculpt intensity speed
    const direction = (this.mode === 'raise') ? 1 : -1;

    // Convert hit point to terrain local space
    const localHit = hitPoint.clone();
    this.terrainMesh.worldToLocal(localHit);

    let modified = false;

    for (let i = 0; i < count; i++) {
      const vx = posAttr.getX(i);
      const vy = posAttr.getY(i);
      const vz = posAttr.getZ(i);

      // Calculate 2D XZ distance from vertex to hit point
      const dist = Math.hypot(vx - localHit.x, vz - localHit.z);

      if (dist < brushWorldRadius) {
        // Smooth linear falloff formula: 1 - (distance / radius)
        const falloff = 1.0 - (dist / brushWorldRadius);
        const deltaY = falloff * speedFactor * direction;

        posAttr.setY(i, vy + deltaY);
        modified = true;
      }
    }

    // Three.js geometry & shading updates
    if (modified) {
      if (this.audio) {
        this.audio.playTerrainSculpt(this.mode === 'raise');
      }
      posAttr.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();

      // Synchronize green grid line positions
      if (this.gridLinesMesh) {
        update12x12GridLines(this.gridLinesMesh.geometry, geo, this.gridDivisions);
      }

      // Refresh cyan brush ring position over deformed terrain
      this.raycaster.setFromCamera(this.mouse, this.camera);
      const newIntersects = this.raycaster.intersectObject(this.terrainMesh);
      if (newIntersects.length > 0) {
        this.currentIntersection = newIntersects[0];
        const hp = this.currentIntersection.point;
        this.brushRing.position.set(hp.x, hp.y + 0.05, hp.z);
      }

      // Dynamic Terrain Hugging: Update placed object Y elevations & surface normal orientations
      if (this.objectManager) {
        this.objectManager.updatePlacedObjectsPositionAndOrientation();
      }
    }
  }
}

/**
 * Helper initialization function
 */
export function initSculpt(options) {
  return new Sculpter(options);
}
