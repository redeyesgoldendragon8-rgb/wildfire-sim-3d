/**
 * fireVFX.js - Modular 3D Fire, Smoke, Ember, Explosion & Charring VFX System
 *
 * Features:
 * - Layered additive 3D flame plumes per burning object (#fff3a1 base -> #ff6a00 mid -> #cc1100 tip)
 *   scaled proportionally to object heatOutput and tilted along active windDirection & windSpeed
 * - High-performance GPU-batched particle systems (1 draw call for smoke, 1 draw call for flames/embers/sparks)
 * - Rising dark gray smoke & glowing downwind orange ember sparks
 * - Pooled dynamic warm PointLights + subtle mesh emissive firelight glow (zero FPS drop)
 * - Propane Tank explosive fireball flash, shockwave ring, and radial spark burst
 * - Smooth charring transition to dark charcoal (#1e1e1e), vegetation height collapse, & post-burn smoke wisp
 */

import * as THREE from 'three';

const VEGETATION_COLLAPSE_FACTOR = {
  tallgrass: 0.28,
  wildflower: 0.28,
  brush: 0.46,
  slashpile: 0.42,
  log: 0.65,
  logpile: 0.58,
  tree: 0.72
};

// Per-type visual base height offset & plume scale multiplier tuned to 3D models & heatOutput
const OBJECT_VFX_PROFILE = {
  tallgrass: { yBase: 0.05, width: 0.55, height: 0.62 },
  wildflower: { yBase: 0.05, width: 0.50, height: 0.55 },
  slashpile: { yBase: 0.12, width: 0.82, height: 1.15 },
  brush: { yBase: 0.08, width: 0.72, height: 0.90 },
  tree: { yBase: 0.22, width: 0.85, height: 1.45 },
  log: { yBase: 0.08, width: 0.74, height: 0.88 },
  logpile: { yBase: 0.16, width: 0.92, height: 1.35 },
  house: { yBase: 0.25, width: 1.08, height: 1.60 },
  cabin: { yBase: 0.24, width: 1.02, height: 1.52 },
  propane: { yBase: 0.18, width: 0.95, height: 1.85 },
  campfire: { yBase: 0.08, width: 0.46, height: 0.68 }
};

const COLOR_CHARCOAL = new THREE.Color(0x1e1e1e);
const COLOR_EMBER_GLOW = new THREE.Color(0x6b1d00);
const COLOR_PREHEAT_GLOW = new THREE.Color(0x3a0e00);
const COLOR_BLACK = new THREE.Color(0x000000);
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const EMBER_CARPET_FADEOUT_SEC = 2.5;

const PARTICLE_VERTEX_SHADER = `
  attribute float size;
  attribute vec3 customColor;
  attribute float alpha;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vColor = customColor;
    vAlpha = alpha;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * (290.0 / max(0.15, -mvPosition.z));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const PARTICLE_FRAGMENT_SHADER = `
  uniform sampler2D pointTexture;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 tex = texture2D(pointTexture, gl_PointCoord);
    float outAlpha = vAlpha * tex.a;
    if (outAlpha < 0.004) discard;
    gl_FragColor = vec4(vColor, outAlpha);
  }
`;

export class FireVFX {
  constructor(options = {}) {
    this.scene = options.scene;
    this.objectManager = options.objectManager || null;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'FireVFXRoot';
    if (this.scene) {
      this.scene.add(this.rootGroup);
    }

    // Procedural textures
    this.flameTexture = this.createFlameTexture();
    this.smokeTexture = this.createSmokeTexture();
    this.sparkTexture = this.createSparkTexture();
    this.emberBedTexture = this.createEmberBedTexture();

    // Shared geometry & material template for hillside-hugging ground ember carpets
    this.emberCarpetGeo = new THREE.PlaneGeometry(1, 1);
    this.emberCarpetGeo.rotateX(-Math.PI / 2);
    this.emberCarpetMat = new THREE.MeshBasicMaterial({
      map: this.emberBedTexture,
      color: 0xff5500,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2
    });

    // Shared sprite materials for layered cell plumes (#fff3a1 -> #ff6a00 -> #cc1100)
    this.baseFlameMat = new THREE.SpriteMaterial({
      map: this.flameTexture,
      color: 0xfff3a1,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.92,
      depthWrite: false
    });
    this.midFlameMat = new THREE.SpriteMaterial({
      map: this.flameTexture,
      color: 0xff6a00,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.86,
      depthWrite: false
    });
    this.tipFlameMat = new THREE.SpriteMaterial({
      map: this.flameTexture,
      color: 0xcc1100,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.78,
      depthWrite: false
    });

    // Active per-cell layered flame emitters keyed by "x,z"
    this.cellPlumes = new Map();

    // Active coalescing flame bridges & hillside-hugging ground ember carpets
    this.bridgePlumes = new Map();
    this.cellEmberCarpets = new Map();

    // Active per-cell pond steam emitters keyed by "x,z"
    this.steamEmitters = new Map();

    // Lingering post-burn smoke emitters: [{ worldX, worldZ, getTerrainY, remaining, duration, emitAccum }]
    this.smolderSites = [];

    // Active propane explosion fireballs: [{ mesh, ringMesh, age, duration, x, y, z }]
    this.explosions = [];

    // Batched GPU Particle Pools (expanded for large coalescing crown-fire fronts, still 2 draw calls total)
    this.maxAdditiveParticles = 1400; // Flame tongues, crown-fire bridges, glowing embers, explosion sparks
    this.maxSmokeParticles = 950;     // Rising dark-gray smoke, merged plumes, steam & water drops
    this.initParticlePools();

    // Pooled dynamic warm firelights (prevents framerate drop regardless of fire count)
    this.lightPoolSize = 4;
    this.activeLightLimit = 4;
    this.quality = 'high';
    this.particleDensity = 1.0;
    this.enableBridges = true;
    this.fireLights = [];
    this.initLightPool();
  }

  /**
   * Dynamically scale VFX particle density, flame bridges, and active dynamic point lights
   * @param {'low'|'medium'|'high'} level
   */
  setQuality(level) {
    const q = (level === 'low' || level === 'medium' || level === 'high') ? level : 'high';
    this.quality = q;
    if (q === 'low') {
      this.particleDensity = 0.35;
      this.activeLightLimit = 1;
      this.enableBridges = false;
      for (const bKey of Array.from(this.bridgePlumes.keys())) {
        this.removeBridgePlume(bKey);
      }
    } else if (q === 'medium') {
      this.particleDensity = 0.65;
      this.activeLightLimit = 2;
      this.enableBridges = true;
    } else {
      this.particleDensity = 1.0;
      this.activeLightLimit = this.lightPoolSize;
      this.enableBridges = true;
    }
  }

  createFlameTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createRadialGradient(64, 70, 4, 64, 64, 58);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.28, 'rgba(255, 240, 195, 0.88)');
    grad.addColorStop(0.62, 'rgba(255, 140, 40, 0.42)');
    grad.addColorStop(1.0, 'rgba(255, 40, 0, 0.0)');

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  createSmokeTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.75)');
    grad.addColorStop(0.45, 'rgba(220, 220, 225, 0.42)');
    grad.addColorStop(0.78, 'rgba(180, 180, 190, 0.14)');
    grad.addColorStop(1.0, 'rgba(150, 150, 160, 0.0)');

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  createSparkTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 28);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.3, 'rgba(255, 220, 130, 0.92)');
    grad.addColorStop(0.7, 'rgba(255, 110, 10, 0.35)');
    grad.addColorStop(1.0, 'rgba(255, 60, 0, 0.0)');

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  setObjectManager(objectManager) {
    this.objectManager = objectManager || null;
  }

  createEmberBedTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0.0, 'rgba(255, 215, 110, 0.95)');
    grad.addColorStop(0.32, 'rgba(255, 105, 15, 0.72)');
    grad.addColorStop(0.68, 'rgba(205, 25, 0, 0.34)');
    grad.addColorStop(1.0, 'rgba(110, 5, 0, 0.0)');

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Align a ground ember carpet plane flush to sculpted terrain height & slope normal
   */
  alignCarpetToTerrain(mesh, wx, wz, fallbackY = 0) {
    const halfGrid = (this.objectManager && this.objectManager.HALF_GRID) || 6;
    const clampedX = THREE.MathUtils.clamp(wx, -halfGrid, halfGrid);
    const clampedZ = THREE.MathUtils.clamp(wz, -halfGrid, halfGrid);

    if (
      this.objectManager &&
      typeof this.objectManager.sampleTerrainHeight === 'function' &&
      typeof this.objectManager.sampleTerrainNormal === 'function'
    ) {
      const groundY = this.objectManager.sampleTerrainHeight(clampedX, clampedZ);
      const normal = this.objectManager.sampleTerrainNormal(clampedX, clampedZ);
      mesh.quaternion.setFromUnitVectors(WORLD_UP, normal);
      mesh.position.set(
        wx + normal.x * 0.045,
        groundY + normal.y * 0.045,
        wz + normal.z * 0.045
      );
    } else {
      mesh.quaternion.identity();
      mesh.position.set(wx, fallbackY + 0.045, wz);
    }
  }

  initParticlePools() {
    this.additivePool = this.createParticleSystem(
      this.maxAdditiveParticles,
      this.sparkTexture,
      THREE.AdditiveBlending,
      880
    );
    this.smokePool = this.createParticleSystem(
      this.maxSmokeParticles,
      this.smokeTexture,
      THREE.NormalBlending,
      870
    );

    this.rootGroup.add(this.smokePool.points);
    this.rootGroup.add(this.additivePool.points);
  }

  createParticleSystem(maxCount, texture, blending, renderOrder) {
    const positions = new Float32Array(maxCount * 3);
    const colors = new Float32Array(maxCount * 3);
    const sizes = new Float32Array(maxCount);
    const alphas = new Float32Array(maxCount);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('customColor', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), 90);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        pointTexture: { value: texture }
      },
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      blending,
      depthWrite: false,
      depthTest: true,
      transparent: true
    });

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = renderOrder;

    // CPU particle state array (preallocated objects for zero GC churn)
    const particles = Array.from({ length: maxCount }, () => ({
      active: false,
      kind: 0, // 0 = flame tongue, 1 = ember, 2 = blast spark, 3 = smoke
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0,
      life: 1,
      startSize: 0.2,
      endSize: 0.5,
      baseAlpha: 0.8,
      windFactor: 1.0,
      gravity: 0,
      seed: Math.random() * 100,
      r: 1, g: 1, b: 1
    }));

    return {
      maxCount,
      cursor: 0,
      geo,
      positions,
      colors,
      sizes,
      alphas,
      points,
      particles
    };
  }

  spawnParticle(pool, cfg) {
    if (this.particleDensity < 1 && Math.random() > this.particleDensity) {
      return;
    }
    const max = pool.maxCount;
    let slot = null;
    for (let i = 0; i < max; i++) {
      const idx = (pool.cursor + i) % max;
      if (!pool.particles[idx].active) {
        slot = pool.particles[idx];
        pool.cursor = (idx + 1) % max;
        break;
      }
    }
    if (!slot) {
      slot = pool.particles[pool.cursor];
      pool.cursor = (pool.cursor + 1) % max;
    }

    slot.active = true;
    slot.kind = cfg.kind || 0;
    slot.x = cfg.x;
    slot.y = cfg.y;
    slot.z = cfg.z;
    slot.vx = cfg.vx || 0;
    slot.vy = cfg.vy || 0;
    slot.vz = cfg.vz || 0;
    slot.age = 0;
    slot.life = cfg.life || 1.0;
    slot.startSize = cfg.startSize || 0.25;
    slot.endSize = cfg.endSize !== undefined ? cfg.endSize : slot.startSize;
    slot.baseAlpha = cfg.baseAlpha !== undefined ? cfg.baseAlpha : 0.85;
    slot.windFactor = cfg.windFactor !== undefined ? cfg.windFactor : 1.0;
    slot.gravity = cfg.gravity || 0;
    slot.r = cfg.r !== undefined ? cfg.r : 1;
    slot.g = cfg.g !== undefined ? cfg.g : 1;
    slot.b = cfg.b !== undefined ? cfg.b : 1;
  }

  initLightPool() {
    for (let i = 0; i < this.lightPoolSize; i++) {
      const light = new THREE.PointLight(0xff6a00, 0, 7.5, 1.6);
      light.visible = false;
      this.rootGroup.add(light);
      this.fireLights.push(light);
    }
  }

  /**
   * Clone mesh materials once and back up original colors & scale so charring/collapse is per-instance & reversible
   */
  ensureMeshPrepared(mesh) {
    if (!mesh || mesh.userData.__fireBackup) return;

    const classifyWaterMaterial = (m) => {
      const nameLower = (m.name || '').toLowerCase();
      if (nameLower.includes('water')) return true;
      const c = m.color;
      return Boolean(c && c.b > 0.3 && c.b > c.r * 1.6 && c.b > c.g * 1.3);
    };

    const materials = [];
    mesh.traverse((child) => {
      if (child.isMesh && child.material) {
        if (Array.isArray(child.material)) {
          child.material = child.material.map((m) => {
            const cloned = m.clone();
            materials.push({
              mat: cloned,
              origColor: cloned.color ? cloned.color.clone() : null,
              origEmissive: cloned.emissive ? cloned.emissive.clone() : null,
              isWaterPart: classifyWaterMaterial(cloned)
            });
            return cloned;
          });
        } else {
          const cloned = child.material.clone();
          child.material = cloned;
          materials.push({
            mat: cloned,
            origColor: cloned.color ? cloned.color.clone() : null,
            origEmissive: cloned.emissive ? cloned.emissive.clone() : null,
            isWaterPart: classifyWaterMaterial(cloned)
          });
        }
      }
    });

    mesh.userData.__fireBackup = {
      origScale: mesh.scale.clone(),
      materials
    };
  }

  /**
   * Restore a placed object's original uncharred colors, emissive state, and height
   */
  restoreMeshAppearance(mesh) {
    if (!mesh || !mesh.userData.__fireBackup) return;
    const backup = mesh.userData.__fireBackup;
    mesh.scale.copy(backup.origScale);

    for (let i = 0; i < backup.materials.length; i++) {
      const entry = backup.materials[i];
      if (entry.origColor && entry.mat.color) {
        entry.mat.color.copy(entry.origColor);
      }
      if (entry.origEmissive && entry.mat.emissive) {
        entry.mat.emissive.copy(entry.origEmissive);
      }
    }
  }

  /**
   * Apply pre-ignition heat glow, active burn charring/ember glow, or final #1e1e1e charcoal + vegetation collapse
   */
  updateMeshAppearance(cellState) {
    const mesh = cellState.mesh;
    if (!mesh) return;
    this.ensureMeshPrepared(mesh);

    const backup = mesh.userData.__fireBackup;
    const isPond = cellState.type === 'pond' || Boolean(cellState.baseStats && cellState.baseStats.isWaterBody);

    // Special Pond Appearance: evaporate blue water -> #1e1e1e dried bed, subtly darken stone rim ~15%, zero height collapse, no orange fire glow
    if (isPond) {
      mesh.scale.copy(backup.origScale);

      if (cellState.state === 'UNBURNED') {
        const dipDepletion = THREE.MathUtils.clamp(cellState.burnProgress || 0, 0, 1);
        for (let i = 0; i < backup.materials.length; i++) {
          const { mat, origColor, origEmissive, isWaterPart } = backup.materials[i];
          if (origColor && mat.color) {
            if (isWaterPart && dipDepletion > 0) {
              mat.color.copy(origColor).lerp(COLOR_CHARCOAL, dipDepletion * 0.78);
            } else {
              mat.color.copy(origColor);
            }
          }
          if (origEmissive && mat.emissive) mat.emissive.copy(origEmissive);
        }
      } else if (cellState.state === 'BURNING') {
        const progress = THREE.MathUtils.clamp(cellState.burnProgress, 0, 1);
        const waterDryAmt = THREE.MathUtils.smoothstep(progress, 0.1, 1.0);
        const rimSootAmt = progress * 0.15;

        for (let i = 0; i < backup.materials.length; i++) {
          const { mat, origColor, origEmissive, isWaterPart } = backup.materials[i];
          if (origColor && mat.color) {
            mat.color.copy(origColor).lerp(COLOR_CHARCOAL, isWaterPart ? waterDryAmt : rimSootAmt);
          }
          if (origEmissive && mat.emissive) {
            mat.emissive.copy(origEmissive);
          }
        }
      } else if (cellState.state === 'BURNED') {
        for (let i = 0; i < backup.materials.length; i++) {
          const { mat, origColor, origEmissive, isWaterPart } = backup.materials[i];
          if (mat.color) {
            if (isWaterPart) {
              mat.color.copy(COLOR_CHARCOAL);
            } else if (origColor) {
              mat.color.copy(origColor).lerp(COLOR_CHARCOAL, 0.15);
            }
          }
          if (mat.emissive) {
            mat.emissive.copy(origEmissive || COLOR_BLACK);
          }
        }
      }
      return;
    }

    const collapseTarget = VEGETATION_COLLAPSE_FACTOR[cellState.type] || 0.94;

    if (cellState.state === 'UNBURNED') {
      const priorProgress = THREE.MathUtils.clamp(cellState.burnProgress || 0, 0, 1);
      if (priorProgress > 0 && VEGETATION_COLLAPSE_FACTOR[cellState.type] !== undefined) {
        const shrinkT = THREE.MathUtils.smoothstep(priorProgress, 0.25, 1.0);
        const yMult = THREE.MathUtils.lerp(1.0, collapseTarget, shrinkT);
        mesh.scale.set(backup.origScale.x, backup.origScale.y * yMult, backup.origScale.z);
      } else {
        mesh.scale.copy(backup.origScale);
      }

      const priorCharAmt = priorProgress > 0
        ? THREE.MathUtils.smoothstep(priorProgress, 0.12, 0.92) * 0.75
        : 0;
      const heatRatio = cellState.effectiveIgnition > 0 && Number.isFinite(cellState.effectiveIgnition)
        ? THREE.MathUtils.clamp(cellState.accumulatedHeat / cellState.effectiveIgnition, 0, 1)
        : 0;

      for (let i = 0; i < backup.materials.length; i++) {
        const { mat, origColor, origEmissive } = backup.materials[i];
        if (origColor && mat.color) {
          if (priorCharAmt > 0) {
            mat.color.copy(origColor).lerp(COLOR_CHARCOAL, priorCharAmt);
          } else {
            mat.color.copy(origColor);
          }
        }
        if (origEmissive && mat.emissive) {
          if (heatRatio > 0.25) {
            const warmAmt = (heatRatio - 0.25) / 0.75;
            mat.emissive.copy(origEmissive).lerp(COLOR_PREHEAT_GLOW, warmAmt * 0.85);
          } else {
            mat.emissive.copy(origEmissive);
          }
        }
      }
    } else if (cellState.state === 'BURNING') {
      // Campfire stays uncollapsed for most of its long 300s burn
      const progress = THREE.MathUtils.clamp(cellState.burnProgress, 0, 1);
      const charAmt = cellState.type === 'campfire'
        ? Math.pow(progress, 2.2) * 0.7
        : THREE.MathUtils.smoothstep(progress, 0.12, 0.92);

      // Gradually collapse vegetation height during burn
      if (VEGETATION_COLLAPSE_FACTOR[cellState.type] !== undefined) {
        const shrinkT = THREE.MathUtils.smoothstep(progress, 0.25, 1.0);
        const yMult = THREE.MathUtils.lerp(1.0, collapseTarget, shrinkT);
        mesh.scale.set(backup.origScale.x, backup.origScale.y * yMult, backup.origScale.z);
      }

      const glowPulse = 0.55 + 0.45 * Math.sin((this.lastClockMs || 0) * 0.009 + cellState.seed);
      const emberFade = 1 - THREE.MathUtils.smoothstep(progress, 0.82, 1.0) * 0.65;

      for (let i = 0; i < backup.materials.length; i++) {
        const { mat, origColor, origEmissive } = backup.materials[i];
        if (origColor && mat.color) {
          mat.color.copy(origColor).lerp(COLOR_CHARCOAL, charAmt);
        }
        if (origEmissive && mat.emissive) {
          mat.emissive.copy(origEmissive).lerp(COLOR_EMBER_GLOW, glowPulse * emberFade);
        }
      }
    } else if (cellState.state === 'BURNED') {
      if (VEGETATION_COLLAPSE_FACTOR[cellState.type] !== undefined) {
        mesh.scale.set(backup.origScale.x, backup.origScale.y * collapseTarget, backup.origScale.z);
      } else {
        mesh.scale.set(backup.origScale.x, backup.origScale.y * 0.94, backup.origScale.z);
      }

      for (let i = 0; i < backup.materials.length; i++) {
        const { mat } = backup.materials[i];
        if (mat.color) mat.color.copy(COLOR_CHARCOAL);
        if (mat.emissive) mat.emissive.copy(COLOR_BLACK);
      }
    }
  }

  /**
   * Create or retrieve layered additive flame plume sprites for a burning cell
   */
  getOrCreatePlume(key, cellState) {
    let plume = this.cellPlumes.get(key);
    if (plume) return plume;

    const group = new THREE.Group();

    const baseSprite = new THREE.Sprite(this.baseFlameMat.clone()); // #fff3a1 yellow-white core
    const midSprite = new THREE.Sprite(this.midFlameMat.clone());   // #ff6a00 bright orange body
    const tipSprite = new THREE.Sprite(this.tipFlameMat.clone());   // #cc1100 deep red tips

    baseSprite.renderOrder = 892;
    midSprite.renderOrder = 891;
    tipSprite.renderOrder = 890;

    group.add(tipSprite);
    group.add(midSprite);
    group.add(baseSprite);
    this.rootGroup.add(group);

    plume = {
      key,
      group,
      baseSprite,
      midSprite,
      tipSprite,
      flameEmitAccum: 0,
      smokeEmitAccum: 0,
      emberEmitAccum: 0,
      seed: cellState.seed || Math.random() * 100
    };

    this.cellPlumes.set(key, plume);
    return plume;
  }

  removePlume(key) {
    this.steamEmitters.delete(key);
    const plume = this.cellPlumes.get(key);
    if (!plume) return;
    this.rootGroup.remove(plume.group);
    plume.baseSprite.material.dispose();
    plume.midSprite.material.dispose();
    plume.tipSprite.material.dispose();
    this.cellPlumes.delete(key);
  }

  /**
   * Create or retrieve a hillside-aligned pulsing ground ember carpet under a coalescing burning cell
   */
  getOrCreateCellEmberCarpet(key) {
    let carpet = this.cellEmberCarpets.get(key);
    if (carpet) {
      carpet.fading = false;
      carpet.fadeRemaining = EMBER_CARPET_FADEOUT_SEC;
      return carpet;
    }

    const mesh = new THREE.Mesh(this.emberCarpetGeo, this.emberCarpetMat.clone());
    mesh.renderOrder = 865;
    this.rootGroup.add(mesh);

    carpet = {
      key,
      mesh,
      wx: 0,
      wz: 0,
      fallbackY: 0,
      peakOpacity: 0.5,
      fading: false,
      fadeRemaining: EMBER_CARPET_FADEOUT_SEC,
      seed: Math.random() * 100
    };
    this.cellEmberCarpets.set(key, carpet);
    return carpet;
  }

  removeCellEmberCarpet(key) {
    const carpet = this.cellEmberCarpets.get(key);
    if (!carpet) return;
    this.rootGroup.remove(carpet.mesh);
    carpet.mesh.material.dispose();
    this.cellEmberCarpets.delete(key);
  }

  /**
   * Create or retrieve a shared flame bridge ribbon + hillside ground glow spanning two adjacent burning cells
   */
  getOrCreateBridgePlume(bridgeKey) {
    let bridge = this.bridgePlumes.get(bridgeKey);
    if (bridge) return bridge;

    const group = new THREE.Group();

    const groundBed = new THREE.Mesh(this.emberCarpetGeo, this.emberCarpetMat.clone());
    groundBed.renderOrder = 866;
    this.rootGroup.add(groundBed);

    const coreSprite = new THREE.Sprite(this.baseFlameMat.clone());
    const bodySprite = new THREE.Sprite(this.midFlameMat.clone());
    const crownSprite = new THREE.Sprite(this.tipFlameMat.clone());

    coreSprite.renderOrder = 892;
    bodySprite.renderOrder = 891;
    crownSprite.renderOrder = 890;

    group.add(crownSprite);
    group.add(bodySprite);
    group.add(coreSprite);
    this.rootGroup.add(group);

    bridge = {
      key: bridgeKey,
      group,
      groundBed,
      coreSprite,
      bodySprite,
      crownSprite,
      crownEmitAccum: 0,
      smokeEmitAccum: 0,
      seed: Math.random() * 100
    };

    this.bridgePlumes.set(bridgeKey, bridge);
    return bridge;
  }

  removeBridgePlume(bridgeKey) {
    const bridge = this.bridgePlumes.get(bridgeKey);
    if (!bridge) return;
    this.rootGroup.remove(bridge.group);
    this.rootGroup.remove(bridge.groundBed);
    bridge.groundBed.material.dispose();
    bridge.coreSprite.material.dispose();
    bridge.bodySprite.material.dispose();
    bridge.crownSprite.material.dispose();
    this.bridgePlumes.delete(bridgeKey);
  }

  /**
   * Add a brief fading wisp of smoke (or white steam for dried-out ponds) when a cell finishes burning/boiling
   */
  addPostBurnSmolder(worldX, worldZ, getTerrainY, isSteam = false) {
    this.smolderSites.push({
      worldX,
      worldZ,
      getTerrainY,
      isSteam: Boolean(isSteam),
      remaining: isSteam ? 2.4 : 3.6,
      duration: isSteam ? 2.4 : 3.6,
      emitAccum: 0
    });
  }

  /**
   * Subtle rotor-wash spray mist when a Helicopter hovers low to dip its Bambi Bucket in a Pond
   */
  spawnPondDipSpray(worldX, worldY, worldZ) {
    for (let i = 0; i < 3; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 0.15 + Math.random() * 0.35;
      this.spawnParticle(this.smokePool, {
        kind: 4,
        x: worldX + Math.cos(ang) * rad,
        y: worldY + 0.08 + Math.random() * 0.08,
        z: worldZ + Math.sin(ang) * rad,
        vx: Math.cos(ang) * (0.55 + Math.random() * 0.45),
        vy: 0.45 + Math.random() * 0.35,
        vz: Math.sin(ang) * (0.55 + Math.random() * 0.45),
        life: 0.45 + Math.random() * 0.25,
        startSize: 0.14,
        endSize: 0.32,
        baseAlpha: 0.55,
        windFactor: 0.35,
        gravity: 2.2,
        r: 0.62,
        g: 0.88,
        b: 1.0
      });
    }
  }

  /**
   * Release a falling blue Bambi Bucket water-drop cascade onto a target cell (offset slightly by windSpeed)
   */
  triggerWaterDrop(startX, startY, startZ, targetX, targetY, targetZ, windDirX, windDirZ, windSpeed) {
    const windOffset = (windSpeed / 50) * 0.45;
    const dropOriginX = startX - windDirX * windOffset * 0.35;
    const dropOriginZ = startZ - windDirZ * windOffset * 0.35;

    // 1. Falling column of bright sky-blue & white-foam water droplets
    for (let i = 0; i < 48; i++) {
      const spreadAng = Math.random() * Math.PI * 2;
      const spreadR = Math.random() * 0.28;
      const isFoam = i % 4 === 0;

      this.spawnParticle(this.smokePool, {
        kind: 4,
        x: dropOriginX + Math.cos(spreadAng) * spreadR,
        y: startY - Math.random() * 0.45,
        z: dropOriginZ + Math.sin(spreadAng) * spreadR,
        vx: Math.cos(spreadAng) * spreadR * 1.35 + windDirX * windOffset * 1.4,
        vy: -(2.6 + Math.random() * 2.4),
        vz: Math.sin(spreadAng) * spreadR * 1.35 + windDirZ * windOffset * 1.4,
        life: 0.48 + Math.random() * 0.32,
        startSize: isFoam ? 0.26 : 0.21,
        endSize: 0.42,
        baseAlpha: isFoam ? 0.82 : 0.78,
        windFactor: 0.65,
        gravity: 8.8,
        r: isFoam ? 0.82 : 0.16,
        g: isFoam ? 0.95 : 0.68,
        b: 1.0
      });
    }

    // 2. Cool ground splash & retardant mist ring around target cell + neighbors
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = 0.9 + Math.random() * 1.35;
      this.spawnParticle(this.smokePool, {
        kind: 3,
        x: targetX + windDirX * windOffset * 0.4 + Math.cos(ang) * 0.22,
        y: targetY + 0.16 + Math.random() * 0.18,
        z: targetZ + windDirZ * windOffset * 0.4 + Math.sin(ang) * 0.22,
        vx: Math.cos(ang) * spd,
        vy: 0.45 + Math.random() * 0.55,
        vz: Math.sin(ang) * spd,
        life: 0.75 + Math.random() * 0.45,
        startSize: 0.30,
        endSize: 0.92,
        baseAlpha: 0.46,
        windFactor: 0.6,
        r: 0.68,
        g: 0.90,
        b: 1.0
      });
    }
  }

  /**
   * Trigger Propane Tank explosive fireball flash, ground shockwave ring, and radial spark burst
   */
  triggerExplosion(worldX, worldY, worldZ, windDirX, windDirZ, windSpeed) {
    // 1. Expanding Additive Fireball Sphere
    const sphereGeo = new THREE.SphereGeometry(0.45, 18, 14);
    const sphereMat = new THREE.MeshBasicMaterial({
      color: 0xfff3a1,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false
    });
    const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
    sphereMesh.position.set(worldX, worldY + 0.45, worldZ);
    sphereMesh.renderOrder = 910;

    // 2. Expanding Shockwave Ring
    const ringGeo = new THREE.RingGeometry(0.28, 0.48, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff6a00,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.9,
      depthWrite: false
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.set(worldX, worldY + 0.08, worldZ);
    ringMesh.renderOrder = 909;

    this.rootGroup.add(sphereMesh);
    this.rootGroup.add(ringMesh);

    this.explosions.push({
      sphereMesh,
      ringMesh,
      age: 0,
      duration: 0.72,
      x: worldX,
      y: worldY + 0.6,
      z: worldZ
    });

    // 3. Burst of glowing orange-gold sparks + dark blast smoke puff
    const windPush = (windSpeed / 50) * 1.4;
    for (let i = 0; i < 42; i++) {
      const theta = Math.random() * Math.PI * 2;
      const elev = 0.25 + Math.random() * 1.15;
      const spd = 2.2 + Math.random() * 4.2;
      const isHotCore = i % 3 === 0;

      this.spawnParticle(this.additivePool, {
        kind: 2,
        x: worldX + (Math.random() - 0.5) * 0.25,
        y: worldY + 0.25 + Math.random() * 0.25,
        z: worldZ + (Math.random() - 0.5) * 0.25,
        vx: Math.cos(theta) * spd + windDirX * windPush,
        vy: elev * spd,
        vz: Math.sin(theta) * spd + windDirZ * windPush,
        life: 0.55 + Math.random() * 0.65,
        startSize: isHotCore ? 0.34 : 0.22,
        endSize: 0.05,
        baseAlpha: 1.0,
        windFactor: 0.85,
        gravity: 5.8,
        r: 1.0,
        g: isHotCore ? 0.92 : 0.52,
        b: isHotCore ? 0.55 : 0.08
      });
    }

    for (let i = 0; i < 14; i++) {
      const theta = Math.random() * Math.PI * 2;
      const rSpread = 0.2 + Math.random() * 0.6;
      this.spawnParticle(this.smokePool, {
        kind: 3,
        x: worldX + Math.cos(theta) * rSpread * 0.4,
        y: worldY + 0.35 + Math.random() * 0.4,
        z: worldZ + Math.sin(theta) * rSpread * 0.4,
        vx: Math.cos(theta) * rSpread * 1.3,
        vy: 1.1 + Math.random() * 1.2,
        vz: Math.sin(theta) * rSpread * 1.3,
        life: 1.4 + Math.random() * 0.9,
        startSize: 0.55,
        endSize: 1.65,
        baseAlpha: 0.48,
        windFactor: 1.15,
        r: 0.18,
        g: 0.18,
        b: 0.20
      });
    }
  }

  /**
   * Clear all active plumes, particles, smolder wisps, and explosions (used on Reset)
   */
  clearAllEffects() {
    for (const key of Array.from(this.cellPlumes.keys())) {
      this.removePlume(key);
    }
    for (const key of Array.from(this.cellEmberCarpets.keys())) {
      this.removeCellEmberCarpet(key);
    }
    for (const bKey of Array.from(this.bridgePlumes.keys())) {
      this.removeBridgePlume(bKey);
    }
    this.steamEmitters.clear();
    this.smolderSites.length = 0;

    for (let i = 0; i < this.explosions.length; i++) {
      const exp = this.explosions[i];
      this.rootGroup.remove(exp.sphereMesh);
      this.rootGroup.remove(exp.ringMesh);
      exp.sphereMesh.geometry.dispose();
      exp.sphereMesh.material.dispose();
      exp.ringMesh.geometry.dispose();
      exp.ringMesh.material.dispose();
    }
    this.explosions.length = 0;

    const resetPool = (pool) => {
      for (let i = 0; i < pool.maxCount; i++) {
        pool.particles[i].active = false;
        pool.alphas[i] = 0;
        pool.sizes[i] = 0;
      }
      pool.geo.attributes.alpha.needsUpdate = true;
      pool.geo.attributes.size.needsUpdate = true;
    };
    resetPool(this.additivePool);
    resetPool(this.smokePool);

    for (let i = 0; i < this.fireLights.length; i++) {
      this.fireLights[i].visible = false;
      this.fireLights[i].intensity = 0;
    }
  }

  /**
   * Per-frame VFX update for plumes, wind lean, smoke/embers, explosions, & pooled firelights
   */
  update(dt, now, burningCells, env, isPaused = false) {
    this.lastClockMs = now;

    // Complete freeze-frame when Paused: prune plumes/carpets/bridges for deleted cells, freeze all motion/flicker/particles
    if (isPaused || dt <= 0) {
      const keepKeys = new Set();
      for (let i = 0; i < burningCells.length; i++) {
        keepKeys.add(burningCells[i].key);
      }
      for (const key of Array.from(this.cellPlumes.keys())) {
        if (!keepKeys.has(key)) this.removePlume(key);
      }
      for (const key of Array.from(this.cellEmberCarpets.keys())) {
        if (!keepKeys.has(key)) this.removeCellEmberCarpet(key);
      }
      for (const bKey of Array.from(this.bridgePlumes.keys())) {
        const parts = bKey.split('|');
        if (parts.length !== 2 || !keepKeys.has(parts[0]) || !keepKeys.has(parts[1])) {
          this.removeBridgePlume(bKey);
        }
      }
      return;
    }

    const clampedDt = Math.min(dt, 0.16);
    const nowSec = now * 0.001;

    const windRad = (env.windDirection * Math.PI) / 180;
    const windDirX = Math.cos(windRad);
    const windDirZ = -Math.sin(windRad);
    const windSpeedNorm = env.windSpeed / 50; // 0.04 .. 1.0

    // Track active plume, bridge, carpet & steam keys to prune extinguished/deleted cells
    const activeKeys = new Set();
    const activeCarpetKeys = new Set();
    const activeBridgeKeys = new Set();
    const activeSteamKeys = new Set();
    const lightCandidates = [];

    // Pre-index active flame cells by "cellX,cellZ" so adjacent burning neighbors can coalesce
    const flameCellByKey = new Map();
    for (let i = 0; i < burningCells.length; i++) {
      const c = burningCells[i];
      const isWater = c.type === 'pond' || Boolean(c.baseStats && c.baseStats.isWaterBody);
      if (!isWater) {
        flameCellByKey.set(c.key, c);
      }
    }

    // Campfire exclusion helper: a campfire only joins a coalesced cluster when >=1 adjacent non-campfire fuel is burning
    const hasAdjacentNonCampfireFlame = (c) => {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (dx === 0 && dz === 0) continue;
          const nb = flameCellByKey.get(`${c.cellX + dx},${c.cellZ + dz}`);
          if (nb && nb.type !== 'campfire') return true;
        }
      }
      return false;
    };

    const canCellCoalesce = (c) => c.type !== 'campfire' || hasAdjacentNonCampfireFlame(c);

    for (let i = 0; i < burningCells.length; i++) {
      const cell = burningCells[i];
      const isWaterBody = cell.type === 'pond' || Boolean(cell.baseStats && cell.baseStats.isWaterBody);

      // Boiling Pond VFX: emit rising white/light-gray steam drifting with wind, skip flames & orange firelight
      if (isWaterBody) {
        activeSteamKeys.add(cell.key);
        let steamEmit = this.steamEmitters.get(cell.key);
        if (!steamEmit) {
          steamEmit = { accum: 0 };
          this.steamEmitters.set(cell.key, steamEmit);
        }

        const remainingRatio = THREE.MathUtils.clamp(1 - cell.burnProgress, 0, 1);
        const steamTaper = remainingRatio < 0.2
          ? THREE.MathUtils.smoothstep(remainingRatio, 0.0, 0.2)
          : 1.0;

        const terrainY = cell.mesh ? cell.mesh.position.y : cell.terrainY;
        const steamRate = (7.5 + windSpeedNorm * 3.5) * (0.35 + 0.65 * steamTaper);
        steamEmit.accum += clampedDt * steamRate;

        while (steamEmit.accum >= 1) {
          steamEmit.accum -= 1;
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.sqrt(Math.random()) * 0.34;
          const tint = 0.86 + Math.random() * 0.12;
          this.spawnParticle(this.smokePool, {
            kind: 3,
            x: cell.worldX + Math.cos(ang) * rad,
            y: terrainY + 0.08 + Math.random() * 0.1,
            z: cell.worldZ + Math.sin(ang) * rad,
            vx: (Math.random() - 0.5) * 0.22,
            vy: 0.72 + Math.random() * 0.62,
            vz: (Math.random() - 0.5) * 0.22,
            life: 1.45 + Math.random() * 0.85,
            startSize: 0.28 + Math.random() * 0.1,
            endSize: 0.95 + Math.random() * 0.35,
            baseAlpha: 0.44 * steamTaper,
            windFactor: 1.2,
            r: tint,
            g: Math.min(1.0, tint + 0.015),
            b: Math.min(1.0, tint + 0.03)
          });
        }
        continue;
      }

      activeKeys.add(cell.key);

      // Compute local cluster size & centroid pull toward adjacent burning neighbors
      let adjClusterCount = 0;
      let neighborOffsetSumX = 0;
      let neighborOffsetSumZ = 0;
      if (canCellCoalesce(cell)) {
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            if (dx === 0 && dz === 0) continue;
            const nb = flameCellByKey.get(`${cell.cellX + dx},${cell.cellZ + dz}`);
            if (nb && (cell.type !== 'campfire' || nb.type !== 'campfire')) {
              adjClusterCount++;
              neighborOffsetSumX += dx;
              neighborOffsetSumZ += dz;
            }
          }
        }
      }

      const clusterFactor = adjClusterCount > 0 ? Math.min(adjClusterCount, 6) / 6 : 0;
      const clusterPullX = adjClusterCount > 0 ? (neighborOffsetSumX / adjClusterCount) * 0.15 : 0;
      const clusterPullZ = adjClusterCount > 0 ? (neighborOffsetSumZ / adjClusterCount) * 0.15 : 0;

      const plume = this.getOrCreatePlume(cell.key, cell);
      const profile = OBJECT_VFX_PROFILE[cell.type] || { yBase: 0.1, width: 0.75, height: 1.0 };

      // Heat output intensity factor (scales taller/brighter for high heatOutput items & high temp)
      const heatScale = THREE.MathUtils.clamp(cell.effectiveHeatOutput / 160, 0.48, 1.85);
      // Smoothly shrink & fade flames as remaining fuel approaches 0
      const remainingRatio = THREE.MathUtils.clamp(1 - cell.burnProgress, 0, 1);
      const fuelTaper = remainingRatio < 0.25
        ? THREE.MathUtils.smoothstep(remainingRatio, 0.0, 0.25)
        : 1.0;

      const flickerA = 0.88 + 0.16 * Math.sin(nowSec * 15.0 + plume.seed);
      const flickerB = 0.86 + 0.18 * Math.cos(nowSec * 21.3 + plume.seed * 1.7);
      const sway = Math.sin(nowSec * 9.5 + plume.seed * 2.3) * 0.05;

      const terrainY = cell.mesh ? cell.mesh.position.y : cell.terrainY;
      const baseX = cell.worldX;
      const baseY = terrainY + profile.yBase;
      const baseZ = cell.worldZ;

      // Balanced firestorm boost (+32%–34% taller/wider crown flames in dense clusters; 1.0x when isolated)
      const clusterWidthBoost = 1 + clusterFactor * 0.34;
      const clusterHeightBoost = 1 + clusterFactor * 0.32;

      const wScale = profile.width * Math.sqrt(heatScale) * clusterWidthBoost * (0.45 + 0.55 * fuelTaper);
      const hScale = profile.height * (0.65 + 0.45 * heatScale) * clusterHeightBoost * (0.35 + 0.65 * fuelTaper);

      // Hillside-hugging Ground Ember Carpet under coalescing burning clusters
      if (adjClusterCount > 0) {
        activeCarpetKeys.add(cell.key);
        const carpet = this.getOrCreateCellEmberCarpet(cell.key);
        const emberPulse = 0.76 + 0.24 * Math.sin(nowSec * 8.2 + carpet.seed);
        const carpetSpan = (1.52 + clusterFactor * 0.52) * (0.55 + 0.45 * fuelTaper);
        carpet.wx = baseX + clusterPullX * 0.5;
        carpet.wz = baseZ + clusterPullZ * 0.5;
        carpet.fallbackY = terrainY;
        this.alignCarpetToTerrain(carpet.mesh, carpet.wx, carpet.wz, terrainY);
        carpet.mesh.scale.set(carpetSpan, 1, carpetSpan);
        const liveOpacity = (0.46 + clusterFactor * 0.26) * emberPulse * Math.max(0.35, fuelTaper);
        carpet.peakOpacity = Math.max(0.38, (0.46 + clusterFactor * 0.26));
        carpet.mesh.material.opacity = liveOpacity;
      }

      // Wind-driven lean offset increases with flame layer elevation (rises vertically along world +Y)
      const leanMag = windSpeedNorm * 0.48 * hScale;

      plume.group.position.set(baseX, baseY, baseZ);

      // Layer 1: Yellow-White Hot Core (#fff3a1)
      plume.baseSprite.position.set(
        windDirX * leanMag * 0.15 + sway * 0.3 + clusterPullX * 0.35,
        hScale * 0.22,
        windDirZ * leanMag * 0.15 + clusterPullZ * 0.35
      );
      plume.baseSprite.scale.set(wScale * 0.78 * flickerA, hScale * 0.52 * flickerB, 1);
      plume.baseSprite.material.opacity = 0.92 * fuelTaper;

      // Layer 2: Bright Orange Mid Plume (#ff6a00)
      plume.midSprite.position.set(
        windDirX * leanMag * 0.52 - sway * 0.5 + clusterPullX * 0.65,
        hScale * 0.46,
        windDirZ * leanMag * 0.52 + clusterPullZ * 0.65
      );
      plume.midSprite.scale.set(wScale * 0.96 * flickerB, hScale * 0.82 * flickerA, 1);
      plume.midSprite.material.opacity = 0.85 * fuelTaper;

      // Layer 3: Deep Red Upper Flame Tips (#cc1100)
      plume.tipSprite.position.set(
        windDirX * leanMag * 0.95 + sway * 0.8 + clusterPullX * 0.9,
        hScale * 0.72,
        windDirZ * leanMag * 0.95 + clusterPullZ * 0.9
      );
      plume.tipSprite.scale.set(wScale * 0.74 * flickerA, hScale * 0.88 * flickerB, 1);
      plume.tipSprite.material.opacity = 0.74 * fuelTaper;

      // Emit rising flickering flame particles (#fff3a1 -> #ff6a00 -> #cc1100)
      const flameRate = (7 + heatScale * 8) * fuelTaper;
      plume.flameEmitAccum += clampedDt * flameRate;
      while (plume.flameEmitAccum >= 1) {
        plume.flameEmitAccum -= 1;
        const jitterR = wScale * 0.28;
        const ang = Math.random() * Math.PI * 2;
        const rDist = Math.random() * jitterR;
        this.spawnParticle(this.additivePool, {
          kind: 0,
          x: baseX + Math.cos(ang) * rDist + clusterPullX * 0.4,
          y: baseY + hScale * (0.15 + Math.random() * 0.35),
          z: baseZ + Math.sin(ang) * rDist + clusterPullZ * 0.4,
          vx: (Math.random() - 0.5) * 0.35,
          vy: (1.1 + Math.random() * 1.1) * (0.7 + 0.4 * heatScale) * (1 + clusterFactor * 0.22),
          vz: (Math.random() - 0.5) * 0.35,
          life: 0.42 + Math.random() * 0.35,
          startSize: wScale * (0.42 + Math.random() * 0.2),
          endSize: wScale * 0.1,
          baseAlpha: 0.78 * fuelTaper,
          windFactor: 0.75,
          r: 1.0,
          g: 0.88,
          b: 0.52
        });
      }

      // Emit dark gray translucent rising smoke (blending into a thicker unified column when clustered)
      const smokeRate = (3.2 + heatScale * 3.5) * (1 + clusterFactor * 0.25) * (0.4 + 0.6 * fuelTaper);
      plume.smokeEmitAccum += clampedDt * smokeRate;
      while (plume.smokeEmitAccum >= 1) {
        plume.smokeEmitAccum -= 1;
        const gray = Math.max(0.10, (0.16 + Math.random() * 0.08) - clusterFactor * 0.04);
        this.spawnParticle(this.smokePool, {
          kind: 3,
          x: baseX + clusterPullX * 1.35 + windDirX * leanMag * 0.7 + (Math.random() - 0.5) * 0.28,
          y: baseY + hScale * 0.75,
          z: baseZ + clusterPullZ * 1.35 + windDirZ * leanMag * 0.7 + (Math.random() - 0.5) * 0.28,
          vx: (Math.random() - 0.5) * 0.25,
          vy: (0.85 + Math.random() * 0.75 + heatScale * 0.25) * (1 + clusterFactor * 0.22),
          vz: (Math.random() - 0.5) * 0.25,
          life: 1.8 + Math.random() * 1.1 + clusterFactor * 0.45,
          startSize: 0.38 * Math.max(0.75, wScale) * (1 + clusterFactor * 0.34),
          endSize: 1.25 * Math.max(0.8, wScale) * (1 + clusterFactor * 0.46),
          baseAlpha: 0.36 + clusterFactor * 0.12,
          windFactor: 1.15,
          r: gray,
          g: gray,
          b: gray + 0.02
        });
      }

      // Emit glowing orange ember sparks drifting downwind (stops as fuel approaches 0)
      if (remainingRatio > 0.12) {
        const emberRate = (2.2 + heatScale * 3.2 + windSpeedNorm * 3.5) * (1 + clusterFactor * 0.25) * fuelTaper;
        plume.emberEmitAccum += clampedDt * emberRate;
        while (plume.emberEmitAccum >= 1) {
          plume.emberEmitAccum -= 1;
          this.spawnParticle(this.additivePool, {
            kind: 1,
            x: baseX + (Math.random() - 0.5) * 0.35,
            y: baseY + hScale * (0.3 + Math.random() * 0.45),
            z: baseZ + (Math.random() - 0.5) * 0.35,
            vx: (Math.random() - 0.5) * 0.65,
            vy: 1.25 + Math.random() * 1.35,
            vz: (Math.random() - 0.5) * 0.65,
            life: 0.9 + Math.random() * 0.95,
            startSize: 0.11 + Math.random() * 0.07,
            endSize: 0.03,
            baseAlpha: 0.95,
            windFactor: 1.65,
            gravity: 0.35,
            r: 1.0,
            g: 0.48 + Math.random() * 0.35,
            b: 0.08
          });
        }
      }

      lightCandidates.push({
        x: baseX,
        y: baseY + Math.max(0.65, hScale * 0.55),
        z: baseZ,
        weight: heatScale * (1 + clusterFactor * 0.45) * fuelTaper * flickerA
      });
    }

    // Coalescing Fire Bridges & Crown-Fire Tongues across unique adjacent burning pairs
    const BRIDGE_DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
    if (this.enableBridges) {
      for (const cellA of flameCellByKey.values()) {
      for (let d = 0; d < BRIDGE_DIRS.length; d++) {
        const dx = BRIDGE_DIRS[d][0];
        const dz = BRIDGE_DIRS[d][1];
        const cellB = flameCellByKey.get(`${cellA.cellX + dx},${cellA.cellZ + dz}`);
        if (!cellB) continue;

        // Exclude two isolated campfires from bridging unless a real fuel cell is part of the bridge
        if (cellA.type === 'campfire' && cellB.type === 'campfire') continue;

        const bridgeKey = `${cellA.key}|${cellB.key}`;
        activeBridgeKeys.add(bridgeKey);

        const bridge = this.getOrCreateBridgePlume(bridgeKey);
        const profA = OBJECT_VFX_PROFILE[cellA.type] || { yBase: 0.1, width: 0.75, height: 1.0 };
        const profB = OBJECT_VFX_PROFILE[cellB.type] || { yBase: 0.1, width: 0.75, height: 1.0 };

        const remA = THREE.MathUtils.clamp(1 - cellA.burnProgress, 0, 1);
        const remB = THREE.MathUtils.clamp(1 - cellB.burnProgress, 0, 1);
        const minRem = Math.min(remA, remB);
        const bridgeTaper = minRem < 0.25 ? THREE.MathUtils.smoothstep(minRem, 0.0, 0.25) : 1.0;

        const heatAvg = THREE.MathUtils.clamp(
          ((cellA.effectiveHeatOutput + cellB.effectiveHeatOutput) * 0.5) / 160,
          0.52,
          1.95
        );

        const yA = cellA.mesh ? cellA.mesh.position.y : cellA.terrainY;
        const yB = cellB.mesh ? cellB.mesh.position.y : cellB.terrainY;
        const groundMidY = (yA + yB) * 0.5;
        const midX = (cellA.worldX + cellB.worldX) * 0.5;
        const midZ = (cellA.worldZ + cellB.worldZ) * 0.5;
        const baseY = groundMidY + (profA.yBase + profB.yBase) * 0.42;

        // Slightly narrower diagonal bridges so corner-to-corner gaps connect naturally without overspilling
        const isDiag = dx !== 0 && dz !== 0;
        const gapSpan = isDiag ? 0.88 : 1.18;
        const wBridge = ((profA.width + profB.width) * 0.5) * gapSpan * Math.sqrt(heatAvg) * (0.5 + 0.5 * bridgeTaper);
        const hBridge = ((profA.height + profB.height) * 0.5) * (0.72 + 0.46 * heatAvg) * (0.4 + 0.6 * bridgeTaper);
        const leanBridge = windSpeedNorm * 0.52 * hBridge;

        const bFlicker1 = 0.86 + 0.18 * Math.sin(nowSec * 16.4 + bridge.seed);
        const bFlicker2 = 0.85 + 0.19 * Math.cos(nowSec * 22.1 + bridge.seed * 1.4);
        const bSway = Math.sin(nowSec * 10.2 + bridge.seed * 1.9) * 0.06;

        bridge.group.position.set(midX, baseY, midZ);

        // Hillside-hugging shared glowing ember bed spanning across the gap
        this.alignCarpetToTerrain(bridge.groundBed, midX, midZ, groundMidY);
        const bedSpan = (isDiag ? 1.16 : 1.54) * (0.55 + 0.45 * bridgeTaper);
        bridge.groundBed.scale.set(bedSpan, 1, bedSpan);
        bridge.groundBed.material.opacity = (isDiag ? 0.42 : 0.52) * bFlicker1 * bridgeTaper;

        // Connecting Flame Ribbon Core (#fff3a1), Body (#ff6a00), and Unified Crown (#cc1100)
        bridge.coreSprite.position.set(
          windDirX * leanBridge * 0.16 + bSway * 0.3,
          hBridge * 0.20,
          windDirZ * leanBridge * 0.16
        );
        bridge.coreSprite.scale.set(wBridge * 0.92 * bFlicker1, hBridge * 0.48 * bFlicker2, 1);
        bridge.coreSprite.material.opacity = 0.84 * bridgeTaper;

        bridge.bodySprite.position.set(
          windDirX * leanBridge * 0.54 - bSway * 0.5,
          hBridge * 0.46,
          windDirZ * leanBridge * 0.54
        );
        bridge.bodySprite.scale.set(wBridge * 1.12 * bFlicker2, hBridge * 0.80 * bFlicker1, 1);
        bridge.bodySprite.material.opacity = 0.78 * bridgeTaper;

        bridge.crownSprite.position.set(
          windDirX * leanBridge * 0.98 + bSway * 0.75,
          hBridge * 0.76,
          windDirZ * leanBridge * 0.98
        );
        bridge.crownSprite.scale.set(wBridge * 0.90 * bFlicker1, hBridge * 0.94 * bFlicker2, 1);
        bridge.crownSprite.material.opacity = 0.68 * bridgeTaper;

        // Emit unified surging crown-fire tongues across the connecting span
        const crownRate = (isDiag ? 3.2 : 4.6) + heatAvg * (isDiag ? 3.8 : 5.2);
        bridge.crownEmitAccum += clampedDt * crownRate * bridgeTaper;
        while (bridge.crownEmitAccum >= 1) {
          bridge.crownEmitAccum -= 1;
          const spanU = 0.2 + Math.random() * 0.6;
          const jitterAmt = isDiag ? 0.15 : 0.22;
          const px = THREE.MathUtils.lerp(cellA.worldX, cellB.worldX, spanU) + (Math.random() - 0.5) * jitterAmt;
          const pz = THREE.MathUtils.lerp(cellA.worldZ, cellB.worldZ, spanU) + (Math.random() - 0.5) * jitterAmt;
          const py = THREE.MathUtils.lerp(yA, yB, spanU) + 0.14 + hBridge * (0.12 + Math.random() * 0.35);

          this.spawnParticle(this.additivePool, {
            kind: 0,
            x: px,
            y: py,
            z: pz,
            vx: (Math.random() - 0.5) * 0.32,
            vy: (1.25 + Math.random() * 1.25) * (0.8 + 0.42 * heatAvg),
            vz: (Math.random() - 0.5) * 0.32,
            life: 0.48 + Math.random() * 0.38,
            startSize: wBridge * (0.46 + Math.random() * 0.22),
            endSize: wBridge * 0.12,
            baseAlpha: 0.80 * bridgeTaper,
            windFactor: 0.8,
            r: 1.0,
            g: 0.86,
            b: 0.48
          });
        }

        // Blend a shared dark central smoke column rising above bridged flames
        const bridgeSmokeRate = (1.6 + heatAvg * 1.8) * bridgeTaper;
        bridge.smokeEmitAccum += clampedDt * bridgeSmokeRate;
        while (bridge.smokeEmitAccum >= 1) {
          bridge.smokeEmitAccum -= 1;
          const darkGray = 0.12 + Math.random() * 0.06;
          this.spawnParticle(this.smokePool, {
            kind: 3,
            x: midX + windDirX * leanBridge * 0.8 + (Math.random() - 0.5) * 0.32,
            y: baseY + hBridge * 0.85,
            z: midZ + windDirZ * leanBridge * 0.8 + (Math.random() - 0.5) * 0.32,
            vx: (Math.random() - 0.5) * 0.22,
            vy: 1.05 + Math.random() * 0.85 + heatAvg * 0.28,
            vz: (Math.random() - 0.5) * 0.22,
            life: 2.1 + Math.random() * 1.2,
            startSize: 0.50 * Math.max(0.85, wBridge),
            endSize: 1.65 * Math.max(0.9, wBridge),
            baseAlpha: 0.42,
            windFactor: 1.18,
            r: darkGray,
            g: darkGray,
            b: darkGray + 0.02
          });
        }
      }
    }
    }

    // Remove extinguished plumes & bridges; smoothly fade out cooling ground ember carpets over ~2.5s
    for (const key of Array.from(this.cellPlumes.keys())) {
      if (!activeKeys.has(key)) {
        this.removePlume(key);
      }
    }
    for (const [key, carpet] of Array.from(this.cellEmberCarpets.entries())) {
      if (!activeCarpetKeys.has(key)) {
        carpet.fading = true;
        carpet.fadeRemaining -= clampedDt;
        if (carpet.fadeRemaining <= 0) {
          this.removeCellEmberCarpet(key);
        } else {
          const fadeRatio = THREE.MathUtils.clamp(carpet.fadeRemaining / EMBER_CARPET_FADEOUT_SEC, 0, 1);
          const dyingPulse = 0.82 + 0.18 * Math.sin(nowSec * 6.5 + carpet.seed);
          this.alignCarpetToTerrain(carpet.mesh, carpet.wx, carpet.wz, carpet.fallbackY);
          carpet.mesh.material.opacity = carpet.peakOpacity * Math.pow(fadeRatio, 1.35) * dyingPulse;
        }
      }
    }
    for (const bKey of Array.from(this.bridgePlumes.keys())) {
      if (!activeBridgeKeys.has(bKey)) {
        this.removeBridgePlume(bKey);
      }
    }
    for (const key of Array.from(this.steamEmitters.keys())) {
      if (!activeSteamKeys.has(key)) {
        this.steamEmitters.delete(key);
      }
    }

    // Update lingering post-burn smoke wisps & post-boil steam wisps
    for (let i = this.smolderSites.length - 1; i >= 0; i--) {
      const site = this.smolderSites[i];
      site.remaining -= clampedDt;
      if (site.remaining <= 0) {
        this.smolderSites.splice(i, 1);
        continue;
      }

      const fade = site.remaining / site.duration;
      site.emitAccum += clampedDt * ((site.isSteam ? 3.2 : 2.6) * fade);
      while (site.emitAccum >= 1) {
        site.emitAccum -= 1;
        const y = typeof site.getTerrainY === 'function' ? site.getTerrainY() : 0;
        const shade = site.isSteam ? (0.86 + Math.random() * 0.1) : (0.22 + Math.random() * 0.08);
        this.spawnParticle(this.smokePool, {
          kind: 3,
          x: site.worldX + (Math.random() - 0.5) * 0.24,
          y: y + (site.isSteam ? 0.1 : 0.18),
          z: site.worldZ + (Math.random() - 0.5) * 0.24,
          vx: (Math.random() - 0.5) * 0.14,
          vy: 0.55 + Math.random() * 0.35,
          vz: (Math.random() - 0.5) * 0.14,
          life: 1.4 + Math.random() * 0.7,
          startSize: 0.26,
          endSize: 0.85,
          baseAlpha: (site.isSteam ? 0.32 : 0.26) * fade,
          windFactor: 0.95,
          r: shade,
          g: shade,
          b: Math.min(1.0, shade + 0.02)
        });
      }
    }

    // Update Propane Explosive Fireballs & Shockwave Rings
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const exp = this.explosions[i];
      exp.age += clampedDt;
      const t = exp.age / exp.duration;

      if (t >= 1) {
        this.rootGroup.remove(exp.sphereMesh);
        this.rootGroup.remove(exp.ringMesh);
        exp.sphereMesh.geometry.dispose();
        exp.sphereMesh.material.dispose();
        exp.ringMesh.geometry.dispose();
        exp.ringMesh.material.dispose();
        this.explosions.splice(i, 1);
        continue;
      }

      const expand = 1 + Math.pow(t, 0.48) * 4.4;
      exp.sphereMesh.scale.setScalar(expand);
      exp.sphereMesh.position.y = exp.y + t * 0.65;

      // Color shift: #fff3a1 -> #ff6a00 -> #cc1100
      if (t < 0.35) {
        exp.sphereMesh.material.color.setHex(0xfff3a1).lerp(new THREE.Color(0xff6a00), t / 0.35);
      } else {
        exp.sphereMesh.material.color.setHex(0xff6a00).lerp(new THREE.Color(0xcc1100), (t - 0.35) / 0.65);
      }
      exp.sphereMesh.material.opacity = (1 - Math.pow(t, 1.4)) * 0.92;

      const ringExpand = 1 + Math.pow(t, 0.55) * 5.6;
      exp.ringMesh.scale.setScalar(ringExpand);
      exp.ringMesh.material.opacity = (1 - t) * 0.85;

      // Prioritize explosion flash in pooled dynamic lights
      lightCandidates.push({
        x: exp.x,
        y: exp.y + 0.8,
        z: exp.z,
        weight: (1 - t) * 5.5
      });
    }

    // Advance Batched Particle Pools
    const windVelX = windDirX * (0.35 + windSpeedNorm * 2.55);
    const windVelZ = windDirZ * (0.35 + windSpeedNorm * 2.55);
    this.stepParticlePool(this.additivePool, clampedDt, nowSec, windVelX, windVelZ);
    this.stepParticlePool(this.smokePool, clampedDt, nowSec, windVelX, windVelZ);

    // Update Pooled Dynamic Warm Firelights
    this.updateFireLights(lightCandidates);
  }

  stepParticlePool(pool, dt, nowSec, windVelX, windVelZ) {
    const { particles, positions, colors, sizes, alphas, maxCount, geo } = pool;

    for (let i = 0; i < maxCount; i++) {
      const p = particles[i];
      if (!p.active) {
        alphas[i] = 0;
        sizes[i] = 0;
        continue;
      }

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        alphas[i] = 0;
        sizes[i] = 0;
        continue;
      }

      const t = p.age / p.life;
      p.vy -= p.gravity * dt;

      // Subtle lateral flutter for embers & flame tongues
      const flutter = p.kind === 1 ? Math.sin(nowSec * 12 + p.seed) * 0.35 : 0;

      p.x += (p.vx + windVelX * p.windFactor + flutter * 0.3) * dt;
      p.y += p.vy * dt;
      p.z += (p.vz + windVelZ * p.windFactor - flutter * 0.3) * dt;

      const i3 = i * 3;
      positions[i3] = p.x;
      positions[i3 + 1] = p.y;
      positions[i3 + 2] = p.z;

      if (p.kind === 0) {
        // Flame tongue gradient: #fff3a1 -> #ff6a00 -> #cc1100
        if (t < 0.4) {
          const u = t / 0.4;
          colors[i3] = 1.0;
          colors[i3 + 1] = THREE.MathUtils.lerp(0.95, 0.416, u);
          colors[i3 + 2] = THREE.MathUtils.lerp(0.63, 0.0, u);
        } else {
          const u = (t - 0.4) / 0.6;
          colors[i3] = THREE.MathUtils.lerp(1.0, 0.8, u);
          colors[i3 + 1] = THREE.MathUtils.lerp(0.416, 0.067, u);
          colors[i3 + 2] = 0.0;
        }
        sizes[i] = THREE.MathUtils.lerp(p.startSize, p.endSize, t);
        const fadeIn = Math.min(t / 0.15, 1);
        alphas[i] = p.baseAlpha * fadeIn * (1 - t);
      } else if (p.kind === 3) {
        // Rising smoke puff: grows smoothly and fades out
        colors[i3] = p.r;
        colors[i3 + 1] = p.g;
        colors[i3 + 2] = p.b;
        sizes[i] = THREE.MathUtils.lerp(p.startSize, p.endSize, Math.pow(t, 0.75));
        const fadeIn = Math.min(t / 0.2, 1);
        const fadeOut = 1 - Math.pow(t, 1.35);
        alphas[i] = p.baseAlpha * fadeIn * fadeOut;
      } else if (p.kind === 4) {
        // Falling blue water-drop cascade & splash spray
        colors[i3] = p.r;
        colors[i3 + 1] = p.g;
        colors[i3 + 2] = p.b;
        sizes[i] = THREE.MathUtils.lerp(p.startSize, p.endSize, t);
        const fadeIn = Math.min(t / 0.1, 1);
        alphas[i] = p.baseAlpha * fadeIn * (1 - Math.pow(t, 1.5));
      } else {
        // Glowing embers & explosion sparks
        colors[i3] = p.r;
        colors[i3 + 1] = p.g * (1 - t * 0.35);
        colors[i3 + 2] = p.b * (1 - t * 0.5);
        sizes[i] = THREE.MathUtils.lerp(p.startSize, p.endSize, t);
        alphas[i] = p.baseAlpha * (1 - Math.pow(t, 1.6));
      }
    }

    geo.attributes.position.needsUpdate = true;
    geo.attributes.customColor.needsUpdate = true;
    geo.attributes.size.needsUpdate = true;
    geo.attributes.alpha.needsUpdate = true;
  }

  /**
   * Cluster active fires into up to 4 warm dynamic PointLights so terrain & neighbors reflect firelight smoothly
   */
  updateFireLights(candidates) {
    if (candidates.length === 0) {
      for (let i = 0; i < this.fireLights.length; i++) {
        this.fireLights[i].visible = false;
        this.fireLights[i].intensity = 0;
      }
      return;
    }

    // Sort strongest heat/explosion sources first and space out light anchors across the grid
    candidates.sort((a, b) => b.weight - a.weight);
    const chosen = [];

    for (let i = 0; i < candidates.length && chosen.length < this.activeLightLimit; i++) {
      const c = candidates[i];
      let merged = false;
      for (let j = 0; j < chosen.length; j++) {
        const cluster = chosen[j];
        const distSq = (c.x - cluster.x) ** 2 + (c.z - cluster.z) ** 2;
        if (distSq < 6.25) { // Merge nearby burning cells within 2.5 units into a shared warm cluster light
          const totalW = cluster.weight + c.weight;
          cluster.x = (cluster.x * cluster.weight + c.x * c.weight) / totalW;
          cluster.y = Math.max(cluster.y, c.y);
          cluster.z = (cluster.z * cluster.weight + c.z * c.weight) / totalW;
          cluster.weight = totalW;
          merged = true;
          break;
        }
      }
      if (!merged) {
        chosen.push({ ...c });
      }
    }

    for (let i = 0; i < this.fireLights.length; i++) {
      const light = this.fireLights[i];
      if (i < chosen.length) {
        const c = chosen[i];
        light.visible = true;
        light.position.set(c.x, c.y, c.z);
        light.intensity = THREE.MathUtils.clamp(0.85 + c.weight * 0.72, 0.8, 4.2);
        light.distance = THREE.MathUtils.clamp(5.5 + c.weight * 1.1, 5.5, 11.0);
      } else {
        light.visible = false;
        light.intensity = 0;
      }
    }
  }
}

export function initFireVFX(options) {
  return new FireVFX(options);
}
