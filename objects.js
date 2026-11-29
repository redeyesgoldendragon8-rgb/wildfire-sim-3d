/**
 * objects.js - 3D Object Placement, Grid Data & Terrain Hugging Manager
 * 
 * Features:
 * - Unified Active Tool State (mutually exclusive with Sculpt Mode)
 * - Dynamic Terrain Hugging: Placed objects update Y elevation as terrain is sculpted
 * - Surface Normal Slope Alignment: Surface-hugging items tilt flat on hills; Upright structures & trees stay vertical (UP)
 * - Targeted Randomization: Trees get Y height scaling (0.75x - 1.35x); Bushes & Logs get 360° Y rotation
 * - Red Hover Cursor on occupied cells (grid[x][z].hasObject === true)
 * - Right-Click Deletion of objects without cancelling active build tool
 * - Dynamic Grid Size Support (6x6, 12x12, 24x24, 32x32)
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const WORLD_UP = new THREE.Vector3(0, 1, 0);

// Surface-hugging objects align with the sculpted terrain surface normal
const SURFACE_HUGGING_TYPES = new Set(['rockwall', 'pond', 'log', 'logpile', 'campfire']);

// Footprint radius, slope-seating blend, & max sink cap for strictly vertical upright objects
const UPRIGHT_SLOPE_SEATING = {
  house:      { radius: 0.37, sinkBlend: 0.35, maxSink: 0.14 },
  cabin:      { radius: 0.35, sinkBlend: 0.35, maxSink: 0.14 },
  helipad:    { radius: 0.39, sinkBlend: 0.35, maxSink: 0.14 },
  boulder:    { radius: 0.30, sinkBlend: 0.35, maxSink: 0.14 },
  propane:    { radius: 0.28, sinkBlend: 0.35, maxSink: 0.14 },
  slashpile:  { radius: 0.32, sinkBlend: 0.35, maxSink: 0.14 },
  tree:       { radius: 0.14, sinkBlend: 0.15, maxSink: 0.06 },
  brush:      { radius: 0.22, sinkBlend: 0.15, maxSink: 0.06 },
  tallgrass:  { radius: 0.16, sinkBlend: 0.05, maxSink: 0.02 },
  wildflower: { radius: 0.16, sinkBlend: 0.05, maxSink: 0.02 }
};

export class ObjectManager {
  constructor(options = {}) {
    this.scene = options.scene;
    this.camera = options.camera;
    this.renderer = options.renderer;
    this.terrainMesh = options.terrainMesh;
    this.controls = options.controls;
    this.ui = options.ui;
    this.sculpter = options.sculpter || null;
    this.historyManager = options.historyManager || null;
    this.audio = options.audio || null;

    // Grid Dimensions: centered at (0,0), cell size 1 unit (dynamically resized for 6x6, 12x12, 24x24, 32x32)
    this.GRID_DIVISIONS = 12;
    this.CELL_SIZE = 1;
    this.HALF_GRID = this.GRID_DIVISIONS / 2;

    // 2D Grid Data Array
    this.grid = Array(this.GRID_DIVISIONS).fill(null).map(() =>
      Array(this.GRID_DIVISIONS).fill(null).map(() => ({ hasObject: false, mesh: null, type: null }))
    );

    // Active Build State
    this.activeToolId = null;
    this.placementRotationY = 0;
    this.isShiftPressed = false;
    this.isMouseDown = false;
    this.isRightMouseDown = false;
    this.currentCell = null; // { cellX, cellZ, worldX, worldZ, terrainY }

    // Loaded GLB Model Templates & Fallbacks
    this.modelTemplates = {};
    this.houseVariants = [];
    this.rawLoadedModels = {};
    this.helipadDeckHeight = 0.22;
    this.gltfLoader = new GLTFLoader();
    this.fallbackModels = new Set(['tree', 'brush', 'log']);
    this.loadedRealModels = new Set();
    this.loadingPromises = new Map();
    this.modelPaths = {
      tree: './Models/tree.glb',
      brush: './Models/brush.glb',
      log: './Models/log.glb',
      rockwall: './Models/rockwall.glb',
      wildflower: './Models/wildflower.glb',
      boulder: './Models/boulder.glb',
      tallgrass: './Models/tallgrass.glb',
      helipad: './Models/helipad.glb',
      helicopter: './Models/helicopter.glb',
      house1: './Models/house1.glb',
      house2: './Models/house2.glb',
      house3: './Models/house3.glb',
      cabin: './Models/cabin.glb',
      pond: './Models/pond.glb',
      propane: './Models/propane.glb',
      explodedGasoline: './Models/exploded gasoline.glb',
      campfire: './Models/campfire.glb',
      slashpile: './Models/slashpile.glb',
      logpile: './Models/logpile.glb'
    };

    // Raycaster & Mouse Tracking
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2(-999, -999);

    this.initFallbacks();
    this.loadGLTFModels();
    this.initPreviews();
    this.bindEvents();
    this.bindUI();
  }

  /**
   * Set sculpter reference for unified tool state coordination
   */
  setSculpter(sculpter) {
    this.sculpter = sculpter;
  }

  /**
   * Set history manager reference for per-object Ctrl+Z undo/redo
   */
  setHistoryManager(historyManager) {
    this.historyManager = historyManager || null;
  }

  /**
   * Refresh hover preview elevation when terrain is restored via Undo/Redo/Clean Slate
   */
  refreshCurrentCellHeight() {
    if (!this.currentCell) return;
    this.currentCell.terrainY = this.sampleTerrainHeight(
      this.currentCell.worldX,
      this.currentCell.worldZ
    );
    this.updatePreviewVisuals();
  }

  /**
   * Create procedural 3D fallbacks (Tree, Brush, Log) in case .glb files are missing
   */
  initFallbacks() {
    // 1. Procedural Tree (Trunk + Foliage Cone)
    const treeGroup = new THREE.Group();
    const trunkGeo = new THREE.CylinderGeometry(0.08, 0.12, 0.5, 8);
    const trunkMat = new THREE.MeshPhongMaterial({ color: 0x5a3d28 });
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = 0.25;

    const foliageGeo = new THREE.ConeGeometry(0.45, 1.0, 8);
    const foliageMat = new THREE.MeshPhongMaterial({ color: 0x15803d, shininess: 20 });
    const foliage = new THREE.Mesh(foliageGeo, foliageMat);
    foliage.position.y = 0.85;

    treeGroup.add(trunk);
    treeGroup.add(foliage);
    this.modelTemplates['tree'] = treeGroup;

    // 2. Procedural Brush (Low-poly Bush Cluster)
    const brushGroup = new THREE.Group();
    const bushMat = new THREE.MeshPhongMaterial({ color: 0x22c55e, shininess: 15 });
    const bushGeo1 = new THREE.SphereGeometry(0.3, 8, 8);
    const bush1 = new THREE.Mesh(bushGeo1, bushMat);
    bush1.position.set(0, 0.2, 0);

    const bushGeo2 = new THREE.SphereGeometry(0.22, 8, 8);
    const bush2 = new THREE.Mesh(bushGeo2, bushMat);
    bush2.position.set(0.18, 0.15, 0.1);

    brushGroup.add(bush1);
    brushGroup.add(bush2);
    this.modelTemplates['brush'] = brushGroup;

    // 3. Procedural Log (Horizontal Wood Cylinder)
    const logGroup = new THREE.Group();
    const logGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.7, 8);
    const logMat = new THREE.MeshPhongMaterial({ color: 0x78350f });
    const logMesh = new THREE.Mesh(logGeo, logMat);
    logMesh.rotation.z = Math.PI / 2;
    logMesh.position.y = 0.12;

    logGroup.add(logMesh);
    this.modelTemplates['log'] = logGroup;
  }

  /**
   * Process a parsed GLTF scene: auto-center, ground-align, configure DoubleSide materials,
   * register template, and auto-upgrade any fallback placeholders already placed on the grid.
   */
  processLoadedGLTF(key, gltf) {
    const model = gltf.scene;
    model.updateMatrixWorld(true);

    // Compute bounding box for auto-centering and ground alignment
    const box = new THREE.Box3().setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());

    let anchorX = center.x;
    let anchorZ = center.z;

    // For helicopter.glb, center horizontally on the landing skids midpoint (excluding long tail boom skew)
    if (key === 'helicopter') {
      let skidMinX = Infinity;
      let skidMaxX = -Infinity;
      let skidMinZ = Infinity;
      let skidMaxZ = -Infinity;
      const vTmp = new THREE.Vector3();
      const skidCeilingY = box.min.y + 0.05;

      model.traverse((child) => {
        if (child.isMesh && child.geometry && child.geometry.attributes.position) {
          const posAttr = child.geometry.attributes.position;
          for (let i = 0; i < posAttr.count; i++) {
            vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(child.matrixWorld);
            if (vTmp.y <= skidCeilingY) {
              if (vTmp.x < skidMinX) skidMinX = vTmp.x;
              if (vTmp.x > skidMaxX) skidMaxX = vTmp.x;
              if (vTmp.z < skidMinZ) skidMinZ = vTmp.z;
              if (vTmp.z > skidMaxZ) skidMaxZ = vTmp.z;
            }
          }
        }
      });

      if (Number.isFinite(skidMinX) && Number.isFinite(skidMaxX)) {
        anchorX = (skidMinX + skidMaxX) * 0.5;
        anchorZ = (skidMinZ + skidMaxZ) * 0.5;
      }
    }

    // Center X and Z at anchor (0, 0), align minimum Y to ground base (Y=0)
    model.position.x -= anchorX;
    model.position.z -= anchorZ;
    model.position.y -= box.min.y;

    // Wrap in a parent group so position offset is preserved when cloning
    const wrapperGroup = new THREE.Group();
    wrapperGroup.add(model);

    wrapperGroup.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((mat) => {
          if (mat) {
            mat.side = THREE.DoubleSide;
            mat.needsUpdate = true;
          }
        });
      }
    });

    this.loadedRealModels.add(key);

    // Handle special cases: House variants (with hillside stone foundation plinth) & Composite Helipad
    if (key === 'house1' || key === 'house2' || key === 'house3') {
      const subChild = model.children && model.children[0];
      const houseScale = subChild && subChild.scale ? subChild.scale.x : 0.375;
      const plinthSpan = Math.max(0.5, houseScale * 2.0 - 0.014);

      const plinthGeo = new THREE.BoxGeometry(plinthSpan, 1.0, plinthSpan);
      plinthGeo.translate(0, -0.5, 0); // Top flush at Y=0, extends downward to Y=-1 * scale.y
      const plinthMat = new THREE.MeshStandardMaterial({
        color: 0x3b3f46,
        roughness: 0.9,
        metalness: 0.05,
        side: THREE.DoubleSide
      });
      const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
      plinthMesh.name = 'HouseFoundationSkirt';
      plinthMesh.castShadow = true;
      plinthMesh.receiveShadow = true;
      plinthMesh.visible = false;
      wrapperGroup.add(plinthMesh);

      if (key === 'house1') this.houseVariants[0] = wrapperGroup;
      if (key === 'house2') this.houseVariants[1] = wrapperGroup;
      if (key === 'house3') this.houseVariants[2] = wrapperGroup;

      if (!this.modelTemplates['house']) {
        this.modelTemplates['house'] = wrapperGroup;
      }
      if (this.activeToolId === 'house') {
        this.updateGhostMesh();
      }
    } else if (key === 'helipad' || key === 'helicopter') {
      this.rawLoadedModels[key] = wrapperGroup;
      if (!this.rawLoadedAnimations) this.rawLoadedAnimations = {};
      this.rawLoadedAnimations[key] = gltf.animations || [];
      this.buildHelipadComposite();
      if (this.activeToolId === 'helipad') {
        this.updateGhostMesh();
      }
    } else {
      if (key === 'cabin') {
        const cabinPlinthGeo = new THREE.BoxGeometry(0.658, 1.0, 0.658);
        cabinPlinthGeo.translate(0, -0.5, 0);
        const cabinPlinthMat = new THREE.MeshStandardMaterial({
          color: 0x3b3f46,
          roughness: 0.9,
          metalness: 0.05,
          side: THREE.DoubleSide
        });
        const cabinPlinthMesh = new THREE.Mesh(cabinPlinthGeo, cabinPlinthMat);
        cabinPlinthMesh.name = 'CabinFoundationSkirt';
        cabinPlinthMesh.castShadow = true;
        cabinPlinthMesh.receiveShadow = true;
        cabinPlinthMesh.visible = false;
        wrapperGroup.add(cabinPlinthMesh);
      }

      const wasFallback = this.fallbackModels.has(key);
      this.fallbackModels.delete(key);
      this.modelTemplates[key] = wrapperGroup;

      if (wasFallback) {
        this.upgradeFallbackObjects(key);
      }
      if (this.activeToolId === key) {
        this.updateGhostMesh();
      }
    }
  }

  /**
   * Fetch and parse a single GLB with an isolated GLTFLoader instance and automatic retries.
   */
  loadSingleModel(key, maxAttempts = 4) {
    if (this.loadedRealModels.has(key)) {
      return Promise.resolve(true);
    }
    if (this.loadingPromises.has(key)) {
      return this.loadingPromises.get(key);
    }

    const path = this.modelPaths[key];
    if (!path) return Promise.resolve(false);

    const url = encodeURI(path);
    const task = (async () => {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const res = await fetch(url);
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} fetching ${path}`);
          }
          const buffer = await res.arrayBuffer();
          const loader = new GLTFLoader();
          const gltf = await new Promise((resolve, reject) => {
            loader.parse(buffer, './Models/', resolve, reject);
          });
          this.processLoadedGLTF(key, gltf);
          return true;
        } catch (err) {
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 350 * attempt));
          } else {
            console.warn(`[ObjectManager] Failed to load model "${key}" after ${maxAttempts} attempts:`, err);
          }
        }
      }
      return false;
    })().finally(() => {
      this.loadingPromises.delete(key);
    });

    this.loadingPromises.set(key, task);
    return task;
  }

  /**
   * Ensure all GLB assets required by a selected build tool are loaded (high-priority on-demand retry).
   */
  ensureToolModelsLoaded(toolId) {
    if (!toolId) return;
    let keys;
    if (toolId === 'house') {
      keys = ['house1', 'house2', 'house3'];
    } else if (toolId === 'helipad') {
      keys = ['helipad', 'helicopter'];
    } else if (toolId === 'propane') {
      keys = ['propane', 'explodedGasoline'];
    } else {
      keys = [toolId];
    }

    keys.forEach((k) => {
      if (!this.loadedRealModels.has(k)) {
        this.loadSingleModel(k);
      }
    });
  }

  /**
   * Swap any already-placed procedural fallback meshes of `type` to the newly loaded real GLB model.
   */
  upgradeFallbackObjects(type) {
    const template = this.modelTemplates[type];
    if (!template) return;

    for (let x = 0; x < this.grid.length; x++) {
      for (let z = 0; z < this.grid[x].length; z++) {
        const cell = this.grid[x][z];
        if (!cell || !cell.hasObject || cell.type !== type || !cell.isFallbackMesh) continue;

        if (cell.mesh && this.scene) {
          this.scene.remove(cell.mesh);
        }

        const newMesh = template.clone();
        if (type === 'tree' && cell.randomYScale !== undefined) {
          newMesh.scale.set(1.0, cell.randomYScale, 1.0);
        }
        this.applyObjectTransform(newMesh, type, cell.worldX, cell.worldZ, cell.randomYRotation || 0);
        newMesh.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });

        if (this.scene) {
          this.scene.add(newMesh);
        }
        cell.mesh = newMesh;
        cell.isFallbackMesh = false;
      }
    }
  }

  /**
   * Load all GLTF models from ./Models/ with controlled concurrency, caching, and automatic retries.
   */
  loadGLTFModels() {
    const queue = Object.keys(this.modelPaths);
    const CONCURRENCY = 4;

    const runWorker = async () => {
      while (queue.length > 0) {
        const key = queue.shift();
        if (!key || this.loadedRealModels.has(key)) continue;
        await this.loadSingleModel(key);
      }
    };

    for (let i = 0; i < CONCURRENCY; i++) {
      runWorker();
    }
  }

  /**
   * Combine helipad and helicopter into a single composite model template
   */
  buildHelipadComposite() {
    if (this.rawLoadedModels['helipad'] && this.rawLoadedModels['helicopter']) {
      const helipadGroup = this.rawLoadedModels['helipad'];
      const helicopterGroup = this.rawLoadedModels['helicopter'];

      // Measure height of helipad
      const helipadBox = new THREE.Box3().setFromObject(helipadGroup);
      const padHeight = helipadBox.max.y - helipadBox.min.y;
      this.helipadDeckHeight = padHeight;

      const compositeGroup = new THREE.Group();

      const padClone = helipadGroup.clone();
      padClone.name = 'HelipadBase';

      // Hillside stone foundation plinth tucked right beneath the Helipad building walls (hidden on flat ground)
      const padPlinthGeo = new THREE.BoxGeometry(0.752, 1.0, 0.839);
      padPlinthGeo.translate(0, -0.5, 0);
      const padPlinthMat = new THREE.MeshStandardMaterial({
        color: 0x3b3f46,
        roughness: 0.9,
        metalness: 0.05,
        side: THREE.DoubleSide
      });
      const padPlinthMesh = new THREE.Mesh(padPlinthGeo, padPlinthMat);
      padPlinthMesh.name = 'HelipadFoundationSkirt';
      padPlinthMesh.castShadow = true;
      padPlinthMesh.receiveShadow = true;
      padPlinthMesh.visible = false;

      // Explicit local anchor at the exact top-surface center of the Helipad roof
      const topAnchor = new THREE.Object3D();
      topAnchor.name = 'HelipadTopAnchor';
      topAnchor.position.set(0, padHeight, 0);

      const heliClone = helicopterGroup.clone();
      heliClone.name = 'ParkedHelicopter';
      heliClone.position.set(0, padHeight, 0); // Skids flush & centered on top of helipad roof

      compositeGroup.add(padPlinthMesh);
      compositeGroup.add(padClone);
      compositeGroup.add(topAnchor);
      compositeGroup.add(heliClone);

      this.modelTemplates['helipad'] = compositeGroup;
    }
  }

  /**
   * Compute exact world-space position and quaternion of a placed Helipad's top roof center
   */
  getHelipadRoofTransform(padMesh, outPos = new THREE.Vector3(), outQuat = new THREE.Quaternion()) {
    if (!padMesh) {
      outPos.set(0, this.helipadDeckHeight || 0.22, 0);
      outQuat.identity();
      return { position: outPos, quaternion: outQuat };
    }

    padMesh.updateMatrixWorld(true);
    const topAnchor = padMesh.getObjectByName('HelipadTopAnchor');
    if (topAnchor) {
      topAnchor.getWorldPosition(outPos);
    } else {
      outPos.set(0, this.helipadDeckHeight || 0.22, 0).applyMatrix4(padMesh.matrixWorld);
    }
    padMesh.getWorldQuaternion(outQuat);
    return { position: outPos, quaternion: outQuat };
  }

  /**
   * Check whether an object type hugs terrain slope normals vs standing strictly vertical
   */
  isSurfaceHuggingType(type) {
    return SURFACE_HUGGING_TYPES.has(type);
  }

  /**
   * Compute slope-seated Y height (and lowest footprint corner Y) for upright & surface-hugging objects
   */
  computeSlopePlacementMetrics(type, worldX, worldZ) {
    const centerY = this.sampleTerrainHeight(worldX, worldZ);

    if (this.isSurfaceHuggingType(type)) {
      if (type === 'pond' || type === 'rockwall' || type === 'campfire') {
        const normal = this.sampleTerrainNormal(worldX, worldZ);
        const ny = Math.max(0.35, normal.y);
        const r = type === 'campfire' ? 0.26 : 0.30;
        const offsets = [[-r, -r], [r, -r], [-r, r], [r, r]];
        let maxCrestGap = 0;

        for (let i = 0; i < offsets.length; i++) {
          const dx = offsets[i][0];
          const dz = offsets[i][1];
          const planeY = centerY - (normal.x * dx + normal.z * dz) / ny;
          const groundY = this.sampleTerrainHeight(worldX + dx, worldZ + dz);
          if (planeY - groundY > maxCrestGap) {
            maxCrestGap = planeY - groundY;
          }
        }
        const seated = centerY - maxCrestGap * 0.65;
        return { seatedY: seated, minFootprintY: seated };
      }
      return { seatedY: centerY, minFootprintY: centerY };
    }

    const cfg = UPRIGHT_SLOPE_SEATING[type] || { radius: 0.22, sinkBlend: 0.35, maxSink: 0.14 };
    const r = cfg.radius;
    const sampleOffsets = [
      [-r, -r], [r, -r], [-r, r], [r, r],
      [-r, 0], [r, 0], [0, -r], [0, r]
    ];

    let minFootprintY = centerY;
    for (let i = 0; i < sampleOffsets.length; i++) {
      const sx = THREE.MathUtils.clamp(worldX + sampleOffsets[i][0], -this.HALF_GRID, this.HALF_GRID);
      const sz = THREE.MathUtils.clamp(worldZ + sampleOffsets[i][1], -this.HALF_GRID, this.HALF_GRID);
      const h = this.sampleTerrainHeight(sx, sz);
      if (h < minFootprintY) minFootprintY = h;
    }

    const rawDrop = (centerY - minFootprintY) * cfg.sinkBlend;
    const maxSink = cfg.maxSink !== undefined ? cfg.maxSink : 0.14;
    const clampedDrop = Math.min(Math.max(0, rawDrop), maxSink);
    const seatedY = centerY - clampedDrop;

    return { seatedY, minFootprintY };
  }

  computeSeatedTerrainY(type, worldX, worldZ) {
    return this.computeSlopePlacementMetrics(type, worldX, worldZ).seatedY;
  }

  /**
   * Apply unified slope-seated Y position, house foundation skirt depth, & upright/surface-hugging rotation
   */
  applyObjectTransform(targetObj, type, worldX, worldZ, yRotation = 0) {
    if (!targetObj) return 0;

    const { seatedY, minFootprintY } = this.computeSlopePlacementMetrics(type, worldX, worldZ);
    targetObj.position.set(worldX, seatedY, worldZ);

    if (this.isSurfaceHuggingType(type)) {
      const normal = this.sampleTerrainNormal(worldX, worldZ);
      const alignQuat = new THREE.Quaternion().setFromUnitVectors(WORLD_UP, normal);
      targetObj.quaternion.copy(alignQuat);
      if (yRotation !== 0) {
        targetObj.rotateOnAxis(WORLD_UP, yRotation);
      }
    } else {
      // Upright objects stay strictly vertical (up = 0, 1, 0) and rotate around Y only
      targetObj.quaternion.set(0, 0, 0, 1);
      targetObj.rotation.set(0, yRotation || 0, 0);

      // Update dynamic hillside stone foundation plinth underneath houses, cabins & helipads (hidden on flat ground)
      if (type === 'house' || type === 'cabin' || type === 'helipad') {
        const downhillGap = seatedY - minFootprintY;
        targetObj.traverse((child) => {
          if (
            child.name === 'HouseFoundationSkirt' ||
            child.name === 'CabinFoundationSkirt' ||
            child.name === 'HelipadFoundationSkirt'
          ) {
            if (downhillGap > 0.008) {
              child.visible = true;
              child.scale.set(1, downhillGap + 0.05, 1);
            } else {
              child.visible = false;
            }
          }
        });
      }
    }

    return seatedY;
  }

  /**
   * Create Ghost Mesh preview container and Yellow/Red Wireframe Circle brush preview
   */
  initPreviews() {
    // 1. Ghost Preview Group
    this.ghostGroup = new THREE.Group();
    this.ghostGroup.visible = false;
    this.scene.add(this.ghostGroup);

    // 2. Wireframe Circle Cursor (Yellow for empty, Red for occupied)
    const circleGeo = new THREE.RingGeometry(0.42, 0.48, 32);
    circleGeo.rotateX(-Math.PI / 2);

    const circleMat = new THREE.MeshBasicMaterial({
      color: 0xeab308, // Yellow default
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false
    });

    this.brushCircle = new THREE.Mesh(circleGeo, circleMat);
    this.brushCircle.renderOrder = 999;
    this.brushCircle.visible = false;
    this.scene.add(this.brushCircle);
  }

  /**
   * Event Listeners (Pointer, Keyboard Escape, Right Click Deletion)
   */
  bindEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointermove', (e) => this.onPointerMove(e));
    dom.addEventListener('pointerdown', (e) => this.onPointerDown(e), true);
    window.addEventListener('pointerup', () => this.onPointerUp());

    // Keyboard shortcut listeners (90° R key rotation, Escape cancel)
    window.addEventListener('keydown', (e) => {
      if (document.body.classList.contains('menu-open')) return;
      if (e.key === 'r' || e.key === 'R') {
        if (this.activeToolId) {
          // Rotate by 90 degrees (Math.PI / 2)
          this.placementRotationY = ((this.placementRotationY || 0) + Math.PI / 2) % (Math.PI * 2);
          this.updatePreviewVisuals();
        }
      }
      if (e.key === 'Escape') {
        this.cancelActiveTool();
      }
    });

    // Dedicated Right-Click Deletion Mechanic (Stop browser context menu, Right-Click deletes occupied cells)
    dom.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });
  }

  /**
   * Connect UI BuildMode palette selection buttons & enforce UNIFIED TOOL STATE
   */
  bindUI() {
    if (!this.ui || !this.ui.buildMode) return;

    const buildMode = this.ui.buildMode;
    const origSelect = buildMode.onSelect;

    buildMode.onSelect = (item) => {
      if (item && item.id) {
        if (item.type === 'sculpt' || (typeof item.id === 'string' && item.id.startsWith('sculpt_'))) {
          this.activeToolId = null;
          this.hidePreviews();
        } else {
          this.activeToolId = item.id;
          this.placementRotationY = 0; // Reset manual rotation on new tool selection

          if (this.sculpter) {
            this.sculpter.mode = null;
            this.sculpter.brushRing.visible = false;
          }

          this.ensureToolModelsLoaded(this.activeToolId);
          this.updateGhostMesh();
        }
      } else {
        this.activeToolId = null;
        this.hidePreviews();
      }

      if (typeof origSelect === 'function') origSelect(item);
    };
  }

  /**
   * Cancel active tool and hide previews
   */
  cancelActiveTool(clearSculpt = true) {
    this.activeToolId = null;
    this.currentCell = null;
    this.hidePreviews();
    if (this.ui && this.ui.buildMode) {
      const allSquares = document.querySelectorAll('.build-square');
      allSquares.forEach(sq => sq.classList.remove('selected'));
      if (clearSculpt && this.ui.buildMode.sculptMode) {
        this.ui.buildMode.sculptMode.clearSelection();
      }
    }
  }

  /**
   * Update Ghost Mesh template geometry with transparent material
   */
  updateGhostMesh() {
    while (this.ghostGroup.children.length > 0) {
      this.ghostGroup.remove(this.ghostGroup.children[0]);
    }

    if (!this.activeToolId) {
      this.hidePreviews();
      return;
    }

    let template = this.modelTemplates[this.activeToolId];
    if (this.activeToolId === 'house' && (!template || this.houseVariants.length > 0)) {
      const availableVariants = this.houseVariants.filter(v => v !== undefined);
      if (availableVariants.length > 0) {
        template = availableVariants[0];
      }
    }

    if (!template) {
      this.hidePreviews();
      return;
    }

    const ghost = template.clone();

    ghost.traverse((child) => {
      if (child.isMesh && child.material) {
        child.castShadow = false;
        child.receiveShadow = false;
        const cloneGhostMat = (m) => {
          const cloned = m.clone();
          if (cloned.color) {
            cloned.userData.__origGhostColor = cloned.color.clone();
          }
          cloned.transparent = true;
          cloned.opacity = 0.55;
          cloned.depthWrite = false;
          return cloned;
        };
        child.material = Array.isArray(child.material)
          ? child.material.map(cloneGhostMat)
          : cloneGhostMat(child.material);
      }
    });

    this.ghostGroup.add(ghost);
    this.updatePreviewVisuals();
  }

  /**
   * Update visibility & RED / NORMAL hover color based on cell occupancy
   */
  updatePreviewVisuals() {
    if (!this.activeToolId || !this.currentCell) {
      this.hidePreviews();
      return;
    }

    const { cellX, cellZ, worldX, worldZ } = this.currentCell;
    const cellRow = this.grid[cellX];
    if (!cellRow || !cellRow[cellZ]) {
      this.hidePreviews();
      return;
    }
    const isOccupied = Boolean(cellRow[cellZ].hasObject);

    if (this.brushCircle) this.brushCircle.visible = false;
    this.ghostGroup.visible = true;

    const previewYRot = (this.activeToolId !== 'brush' && this.activeToolId !== 'log')
      ? (this.placementRotationY || 0)
      : 0;
    this.applyObjectTransform(this.ghostGroup, this.activeToolId, worldX, worldZ, previewYRot);

    // Red tint ghost material if occupied, otherwise restore original mesh material colors
    this.ghostGroup.traverse((child) => {
      if (child.isMesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((mat) => {
          if (!mat) return;
          if (isOccupied) {
            if (mat.color) mat.color.setHex(0xef4444);
            mat.opacity = 0.65;
          } else {
            if (mat.color && mat.userData.__origGhostColor) {
              mat.color.copy(mat.userData.__origGhostColor);
            }
            mat.opacity = 0.55;
          }
        });
      }
    });
  }

  hidePreviews() {
    if (this.ghostGroup) this.ghostGroup.visible = false;
    if (this.brushCircle) this.brushCircle.visible = false;
  }

  /**
   * Raycast mouse position onto active terrain mesh and resolve grid cell coordinates
   */
  updateCurrentCellFromEvent(e) {
    if (!this.terrainMesh) {
      this.currentCell = null;
      return null;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster.intersectObject(this.terrainMesh);

    if (intersects.length === 0) {
      this.currentCell = null;
      return null;
    }

    const hitPoint = intersects[0].point;

    let cellX = Math.floor(hitPoint.x + this.HALF_GRID);
    let cellZ = Math.floor(hitPoint.z + this.HALF_GRID);

    cellX = THREE.MathUtils.clamp(cellX, 0, this.GRID_DIVISIONS - 1);
    cellZ = THREE.MathUtils.clamp(cellZ, 0, this.GRID_DIVISIONS - 1);

    const worldX = cellX - this.HALF_GRID + 0.5;
    const worldZ = cellZ - this.HALF_GRID + 0.5;
    const terrainY = this.sampleTerrainHeight(worldX, worldZ);

    this.currentCell = { cellX, cellZ, worldX, worldZ, terrainY };
    return this.currentCell;
  }

  /**
   * Raycast mouse onto terrain & update cell tracking / continuous stamping
   */
  onPointerMove(e) {
    if (document.body.classList.contains('menu-open')) {
      this.currentCell = null;
      this.hidePreviews();
      return;
    }

    if (!this.activeToolId && !this.isRightMouseDown) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.hidePreviews();
      return;
    }

    const cell = this.updateCurrentCellFromEvent(e);

    if (cell) {
      if (this.activeToolId) {
        this.updatePreviewVisuals();
      } else {
        this.hidePreviews();
      }

      // Continuous Left-Click Stamping when dragging mouse with build tool active
      if (this.isMouseDown && this.activeToolId) {
        if (this.controls) {
          this.controls.enabled = false;
        }
        this.placeObjectAtCurrentCell();
      }

      // Continuous Dedicated Right-Click Deletion with Camera Lock
      if (this.isRightMouseDown) {
        if (this.controls) {
          this.controls.enabled = false;
        }
        const { cellX, cellZ } = cell;
        if (this.grid[cellX] && this.grid[cellX][cellZ] && this.grid[cellX][cellZ].hasObject) {
          this.deleteObjectAtCell(cellX, cellZ);
        }
      }
    } else {
      this.hidePreviews();
    }
  }

  onPointerDown(e) {
    if (document.body.classList.contains('menu-open')) return;

    // LEFT-CLICK (Button 0): Place object on empty cell when a build tool is active
    if (e.button === 0 && this.activeToolId) {
      const cell = this.updateCurrentCellFromEvent(e);
      if (!cell) return;

      this.isMouseDown = true;
      if (this.controls) {
        this.controls.enabled = false;
      }

      this.updatePreviewVisuals();
      this.placeObjectAtCurrentCell();
      return;
    }

    // RIGHT-CLICK (Button 2): Dedicated Deletion Button with Camera Lock
    if (e.button === 2) {
      const cell = this.updateCurrentCellFromEvent(e);
      if (!cell) return;

      const { cellX, cellZ } = cell;
      const hasObj = Boolean(this.grid[cellX] && this.grid[cellX][cellZ] && this.grid[cellX][cellZ].hasObject);

      // Lock camera & sweep-delete when build tool is active or right-clicking directly on a placed object
      if (this.activeToolId || hasObj) {
        this.isRightMouseDown = true;
        if (this.controls) {
          this.controls.enabled = false;
        }
        if (hasObj) {
          this.deleteObjectAtCell(cellX, cellZ);
        }
      }
    }
  }

  onPointerUp() {
    const wasInteracting = this.isMouseDown || this.isRightMouseDown;
    this.isMouseDown = false;
    this.isRightMouseDown = false;

    // Re-enable camera controls when mouse button is released (unless Main Menu showcase is open)
    if (wasInteracting && this.controls && !document.body.classList.contains('menu-open')) {
      this.controls.enabled = true;
    }
  }

  /**
   * Extract serializable placement spec from an occupied grid cell
   */
  extractCellSpec(gridCell) {
    if (!gridCell || !gridCell.hasObject) return null;
    return {
      cellX: gridCell.cellX,
      cellZ: gridCell.cellZ,
      type: gridCell.type,
      houseVariantIndex: gridCell.houseVariantIndex !== undefined ? gridCell.houseVariantIndex : null,
      randomYRotation: gridCell.randomYRotation || 0,
      randomYScale: gridCell.randomYScale !== undefined ? gridCell.randomYScale : 1.0
    };
  }

  /**
   * Resolve 3D template mesh for an item type (preserving exact house variant when provided)
   */
  resolveTemplate(type, houseVariantIndex = null) {
    if (type === 'house' && this.houseVariants && this.houseVariants.length > 0) {
      if (
        houseVariantIndex !== null &&
        houseVariantIndex !== undefined &&
        this.houseVariants[houseVariantIndex]
      ) {
        return {
          template: this.houseVariants[houseVariantIndex],
          variantIndex: houseVariantIndex
        };
      }

      const validIndices = [];
      for (let i = 0; i < this.houseVariants.length; i++) {
        if (this.houseVariants[i]) validIndices.push(i);
      }
      if (validIndices.length > 0) {
        const chosenIdx = validIndices[Math.floor(Math.random() * validIndices.length)];
        return {
          template: this.houseVariants[chosenIdx],
          variantIndex: chosenIdx
        };
      }
    }

    return {
      template: this.modelTemplates[type] || null,
      variantIndex: null
    };
  }

  /**
   * Resize the 2D placement grid cleanly (6x6, 12x12, 24x24, 32x32)
   */
  resizeGrid(newGridSize) {
    const size = Number(newGridSize) || 12;
    this.clearAllObjectsDirect();
    this.GRID_DIVISIONS = size;
    this.HALF_GRID = size / 2;
    this.grid = Array(size).fill(null).map(() =>
      Array(size).fill(null).map(() => ({ hasObject: false, mesh: null, type: null }))
    );
    this.currentCell = null;
    this.hidePreviews();
  }

  /**
   * Swap an occupied cell's rendered 3D mesh to another loaded model template (e.g. propane -> explodedGasoline)
   * while preserving cell placement, terrain alignment, and rotation.
   */
  setCellMeshVariant(cellX, cellZ, templateKey) {
    if (cellX < 0 || cellX >= this.GRID_DIVISIONS || cellZ < 0 || cellZ >= this.GRID_DIVISIONS) return null;
    const gridCell = this.grid[cellX] && this.grid[cellX][cellZ];
    if (!gridCell || !gridCell.hasObject) return null;

    const currentVariant = gridCell.activeMeshVariant || gridCell.type;
    if (currentVariant === templateKey) return gridCell.mesh;

    const template = this.modelTemplates[templateKey];
    if (!template) return null;

    if (gridCell.mesh && this.scene) {
      this.scene.remove(gridCell.mesh);
    }

    const newMesh = template.clone();
    this.applyObjectTransform(
      newMesh,
      gridCell.type,
      gridCell.worldX,
      gridCell.worldZ,
      gridCell.randomYRotation || 0
    );

    newMesh.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    if (this.scene) {
      this.scene.add(newMesh);
    }

    gridCell.mesh = newMesh;
    gridCell.activeMeshVariant = templateKey;
    return newMesh;
  }

  /**
   * Spawn an object directly from a placement spec without recording history (used by placement & Undo/Redo)
   */
  spawnObjectFromSpec(spec) {
    if (!spec) return false;
    const { cellX, cellZ, type } = spec;
    if (cellX < 0 || cellX >= this.GRID_DIVISIONS || cellZ < 0 || cellZ >= this.GRID_DIVISIONS) return false;

    const gridCell = this.grid[cellX] && this.grid[cellX][cellZ];
    if (!gridCell || gridCell.hasObject) return false;

    const { template, variantIndex } = this.resolveTemplate(type, spec.houseVariantIndex);
    if (!template) return false;

    const worldX = cellX - this.HALF_GRID + 0.5;
    const worldZ = cellZ - this.HALF_GRID + 0.5;

    const finalYRotation = spec.randomYRotation || 0;
    const randomYScale = spec.randomYScale !== undefined ? spec.randomYScale : 1.0;

    const newMesh = template.clone();

    if (type === 'tree') {
      newMesh.scale.set(1.0, randomYScale, 1.0);
    }

    this.applyObjectTransform(newMesh, type, worldX, worldZ, finalYRotation);

    newMesh.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    this.scene.add(newMesh);

    const resolvedVariant = variantIndex !== null ? variantIndex : spec.houseVariantIndex;
    this.grid[cellX][cellZ] = {
      hasObject: true,
      mesh: newMesh,
      type,
      isFallbackMesh: this.fallbackModels.has(type),
      houseVariantIndex: resolvedVariant !== undefined ? resolvedVariant : null,
      cellX,
      cellZ,
      worldX,
      worldZ,
      randomYRotation: finalYRotation,
      randomYScale
    };

    this.updatePreviewVisuals();
    return true;
  }

  /**
   * Primary Placement Logic with Rotation Mechanics, Targeted Randomization & History Recording
   */
  placeObjectAtCurrentCell() {
    if (!this.activeToolId || !this.currentCell) return;

    const { cellX, cellZ } = this.currentCell;
    if (!this.grid[cellX] || !this.grid[cellX][cellZ] || this.grid[cellX][cellZ].hasObject) {
      return;
    }

    const { template, variantIndex } = this.resolveTemplate(this.activeToolId, null);
    if (!template) {
      this.ensureToolModelsLoaded(this.activeToolId);
      return;
    }

    const isRandomRotated = (this.activeToolId === 'brush' || this.activeToolId === 'log');
    const finalYRotation = isRandomRotated ? (Math.random() * Math.PI * 2) : (this.placementRotationY || 0);
    const randomYScale = (this.activeToolId === 'tree') ? (0.75 + Math.random() * 0.6) : 1.0;

    const cellSpec = {
      cellX,
      cellZ,
      type: this.activeToolId,
      houseVariantIndex: variantIndex,
      randomYRotation: finalYRotation,
      randomYScale
    };

    if (this.spawnObjectFromSpec(cellSpec)) {
      if (this.audio) this.audio.playBuildPlace();
      if (this.historyManager) {
        this.historyManager.record({
          kind: 'place_object',
          cellSpec
        });
      }
    }
  }

  /**
   * Remove an object directly without recording history (used by right-click delete, Clean Slate & Undo/Redo)
   */
  removeObjectDirect(cellX, cellZ) {
    if (cellX < 0 || cellX >= this.grid.length || cellZ < 0 || cellZ >= this.grid[cellX].length) return null;
    const gridCell = this.grid[cellX][cellZ];
    if (!gridCell || !gridCell.hasObject || !gridCell.mesh) return null;

    const removedSpec = this.extractCellSpec(gridCell);

    this.scene.remove(gridCell.mesh);
    if (gridCell.mesh.geometry) gridCell.mesh.geometry.dispose();

    this.grid[cellX][cellZ] = { hasObject: false, mesh: null, type: null };
    this.updatePreviewVisuals();
    return removedSpec;
  }

  /**
   * Right-Click Deletion Logic (Deletes object, records to undo history, maintains active tool)
   */
  deleteObjectAtCell(cellX, cellZ) {
    const removedSpec = this.removeObjectDirect(cellX, cellZ);
    if (removedSpec && this.audio) {
      this.audio.playBuildDelete();
    }
    if (removedSpec && this.historyManager) {
      this.historyManager.record({
        kind: 'delete_object',
        cellSpec: removedSpec
      });
    }
  }

  /**
   * Snapshot all currently placed objects across the active grid (for Clean Slate undo)
   */
  captureAllObjects() {
    const specs = [];
    for (let x = 0; x < this.GRID_DIVISIONS; x++) {
      for (let z = 0; z < this.GRID_DIVISIONS; z++) {
        const spec = this.grid[x] && this.extractCellSpec(this.grid[x][z]);
        if (spec) specs.push(spec);
      }
    }
    return specs;
  }

  /**
   * Remove all placed objects from the active grid without recording per-cell history
   */
  clearAllObjectsDirect() {
    for (let x = 0; x < this.grid.length; x++) {
      for (let z = 0; z < this.grid[x].length; z++) {
        if (this.grid[x][z] && this.grid[x][z].hasObject) {
          this.removeObjectDirect(x, z);
        }
      }
    }
  }

  /**
   * Restore an array of captured object specs (for undoing Clean Slate)
   */
  restoreAllObjectsDirect(specs) {
    this.clearAllObjectsDirect();
    if (!Array.isArray(specs)) return;
    for (let i = 0; i < specs.length; i++) {
      this.spawnObjectFromSpec(specs[i]);
    }
  }

  /**
   * Dynamic Terrain Hugging: Updates slope-seated Y position & upright vs surface-hugging orientation live during sculpting
   */
  updatePlacedObjectsPositionAndOrientation() {
    for (let x = 0; x < this.GRID_DIVISIONS; x++) {
      for (let z = 0; z < this.GRID_DIVISIONS; z++) {
        const item = this.grid[x] && this.grid[x][z];
        if (item && item.hasObject && item.mesh) {
          this.applyObjectTransform(
            item.mesh,
            item.type,
            item.worldX,
            item.worldZ,
            item.randomYRotation || 0
          );
        }
      }
    }
  }

  /**
   * Bilinearly sample exact terrain Y height at (worldX, worldZ) across the active terrain mesh
   */
  sampleTerrainHeight(worldX, worldZ) {
    if (!this.terrainMesh || !this.terrainMesh.geometry) return 0;

    const posAttr = this.terrainMesh.geometry.attributes.position;
    const vertsPerRow = Math.round(Math.sqrt(posAttr.count));
    const segments = Math.max(1, vertsPerRow - 1);

    const fx = THREE.MathUtils.clamp(((worldX + this.HALF_GRID) / this.GRID_DIVISIONS) * segments, 0, segments);
    const fz = THREE.MathUtils.clamp(((worldZ + this.HALF_GRID) / this.GRID_DIVISIONS) * segments, 0, segments);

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
   * Bilinearly sample smooth surface normal vector from terrain geometry at (worldX, worldZ)
   */
  sampleTerrainNormal(worldX, worldZ) {
    if (!this.terrainMesh || !this.terrainMesh.geometry) return new THREE.Vector3(0, 1, 0);

    const normalAttr = this.terrainMesh.geometry.attributes.normal;
    if (!normalAttr) return new THREE.Vector3(0, 1, 0);

    const vertsPerRow = Math.round(Math.sqrt(normalAttr.count));
    const segments = Math.max(1, vertsPerRow - 1);

    const fx = THREE.MathUtils.clamp(((worldX + this.HALF_GRID) / this.GRID_DIVISIONS) * segments, 0, segments);
    const fz = THREE.MathUtils.clamp(((worldZ + this.HALF_GRID) / this.GRID_DIVISIONS) * segments, 0, segments);

    const ix0 = Math.floor(fx);
    const iz0 = Math.floor(fz);
    const ix1 = Math.min(ix0 + 1, segments);
    const iz1 = Math.min(iz0 + 1, segments);

    const tx = fx - ix0;
    const tz = fz - iz0;

    const readN = (idx) => new THREE.Vector3(
      normalAttr.getX(idx),
      normalAttr.getY(idx),
      normalAttr.getZ(idx)
    );

    const n00 = readN(iz0 * vertsPerRow + ix0);
    const n10 = readN(iz0 * vertsPerRow + ix1);
    const n01 = readN(iz1 * vertsPerRow + ix0);
    const n11 = readN(iz1 * vertsPerRow + ix1);

    const n0 = n00.lerp(n10, tx);
    const n1 = n01.lerp(n11, tx);
    return n0.lerp(n1, tz).normalize();
  }
}

/**
 * Helper initialization function
 */
export function initObjects(options) {
  return new ObjectManager(options);
}
