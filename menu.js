/**
 * menu.js - Modular Cyber-Glass Main Menu, Settings (localStorage), Presets, Instructions & 180° Camera Showcase
 *
 * Keeps main.js slim by encapsulating:
 * - Translucent cyber-glass Main Menu overlay with rising red/orange ember background canvas
 * - Smooth 180° sinusoidal background orbit around the plain 3D terrain grid while open
 * - Persistent localStorage Settings (Grid Size, Master/SFX/Wind Volume, VFX Quality, Imperial/Metric Units)
 * - Modular Presets modal powered by presets.js
 * - Scrollable Instructions Guide modal
 */

import { getPresets, getCommunityPlaceholders, applyPreset } from './presets.js';

const SETTINGS_STORAGE_KEY = 'wildfire_sim_settings_v1';

const DEFAULT_SETTINGS = {
  gridSize: 12,
  masterVolume: 0.95,
  sfxVolume: 1.0,
  windVolume: 1.0,
  vfxQuality: 'high',
  units: 'imperial'
};

export class MainMenu {
  constructor(options = {}) {
    this.camera = options.camera || null;
    this.controls = options.controls || null;
    this.sculpter = options.sculpter || null;
    this.objectManager = options.objectManager || null;
    this.fireSim = options.fireSim || null;
    this.fireVFX = options.fireVFX || null;
    this.devTools = options.devTools || null;
    this.audio = options.audio || null;
    this.ui = options.ui || null;
    this.historyManager = options.historyManager || null;

    this.settings = this.loadSettings();
    this.isOpen = true;
    this.activeModal = null; // null | 'presets' | 'guide' | 'settings'

    this.emberCanvas = null;
    this.emberCtx = null;
    this.embers = [];
    this.showcaseAnglePhase = 0;

    this.initDOM();
    this.initEmberParticles();
    this.applyAllSettings({ skipGridIfMatching: false });
    this.open({ initial: true });
  }

  loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw);
      return {
        gridSize: [6, 12, 24, 32].includes(parsed.gridSize) ? parsed.gridSize : DEFAULT_SETTINGS.gridSize,
        masterVolume: typeof parsed.masterVolume === 'number' ? Math.max(0, Math.min(1, parsed.masterVolume)) : DEFAULT_SETTINGS.masterVolume,
        sfxVolume: typeof parsed.sfxVolume === 'number' ? Math.max(0, Math.min(1, parsed.sfxVolume)) : DEFAULT_SETTINGS.sfxVolume,
        windVolume: typeof parsed.windVolume === 'number' ? Math.max(0, Math.min(1, parsed.windVolume)) : DEFAULT_SETTINGS.windVolume,
        vfxQuality: ['low', 'medium', 'high'].includes(parsed.vfxQuality) ? parsed.vfxQuality : DEFAULT_SETTINGS.vfxQuality,
        units: parsed.units === 'metric' ? 'metric' : 'imperial'
      };
    } catch (_) {
      return { ...DEFAULT_SETTINGS };
    }
  }

  saveSettings() {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(this.settings));
    } catch (_) { }
  }

  applyGridSize(newSize, { forceReset = true } = {}) {
    const size = [6, 12, 24, 32].includes(Number(newSize)) ? Number(newSize) : 12;
    const alreadyMatching = Boolean(this.objectManager && this.objectManager.GRID_DIVISIONS === size);

    this.settings.gridSize = size;
    this.saveSettings();

    if (!forceReset && alreadyMatching) {
      this.updateFooterMeta();
      this.syncSettingsUI();
      return;
    }

    if (this.audio && typeof this.audio.stopAll === 'function') {
      this.audio.stopAll();
    }
    if (this.fireVFX && typeof this.fireVFX.clearAllEffects === 'function') {
      this.fireVFX.clearAllEffects();
    }
    if (this.ui && this.ui.buildMode && typeof this.ui.buildMode.disarmCleanSlate === 'function') {
      this.ui.buildMode.disarmCleanSlate();
    }
    if (this.objectManager && typeof this.objectManager.clearAllObjectsDirect === 'function') {
      this.objectManager.clearAllObjectsDirect();
    }

    // Rebuild 3D terrain & grid overlay geometry FIRST so all downstream grid managers see exact new bounds
    if (this.sculpter && typeof this.sculpter.setGridSize === 'function') {
      this.sculpter.setGridSize(size);
    }
    if (this.objectManager && typeof this.objectManager.resizeGrid === 'function') {
      this.objectManager.resizeGrid(size);
      if (this.objectManager.activeToolId) {
        this.objectManager.updateGhostMesh();
      }
    }
    if (this.fireSim && typeof this.fireSim.resizeGrid === 'function') {
      this.fireSim.resizeGrid(size);
    }
    if (this.devTools && typeof this.devTools.resizeGrid === 'function') {
      this.devTools.resizeGrid(size);
    }
    if (this.historyManager) {
      this.historyManager.undoStack = [];
      this.historyManager.redoStack = [];
    }

    this.updateFooterMeta();
    this.syncSettingsUI();
  }

  applyAllSettings({ skipGridIfMatching = true } = {}) {
    const currentGrid = this.objectManager ? this.objectManager.GRID_DIVISIONS : 12;
    if (!skipGridIfMatching || currentGrid !== this.settings.gridSize) {
      this.applyGridSize(this.settings.gridSize);
    }

    if (this.audio) {
      if (typeof this.audio.setMasterVolume === 'function') this.audio.setMasterVolume(this.settings.masterVolume);
      if (typeof this.audio.setSFXVolume === 'function') this.audio.setSFXVolume(this.settings.sfxVolume);
      if (typeof this.audio.setWindVolume === 'function') this.audio.setWindVolume(this.settings.windVolume);
    }

    if (this.fireVFX && typeof this.fireVFX.setQuality === 'function') {
      this.fireVFX.setQuality(this.settings.vfxQuality);
    }

    if (this.ui && this.ui.controlMode && typeof this.ui.controlMode.setUnits === 'function') {
      this.ui.controlMode.setUnits(this.settings.units);
    }

    this.updateFooterMeta();
    this.syncSettingsUI();
  }

  initDOM() {
    this.overlay = document.createElement('div');
    this.overlay.id = 'main-menu-overlay';

    // Rising Red/Orange Ember Canvas
    this.emberCanvas = document.createElement('canvas');
    this.emberCanvas.id = 'menu-ember-canvas';
    this.emberCtx = this.emberCanvas.getContext('2d');
    this.overlay.appendChild(this.emberCanvas);

    // Open-Center Main Menu Layout (Top Header + Play, Open 3D Grid Center, Bottom 3-Button Arc)
    this.shell = document.createElement('div');
    this.shell.className = 'menu-shell';
    this.shell.innerHTML = `
      <div class="menu-top-cluster">
        <div class="menu-eyebrow">🔥 Wildland Fire Physics Sandbox</div>
        <h1 class="menu-title">WILDFIRE SIM</h1>
        <p class="menu-subtitle">3D Terrain Fire Spread, Aerial Firefighting &amp; Wind Dynamics</p>
        <div class="menu-play-wrap">
          <button type="button" class="menu-btn primary" data-action="play">▶ Play (Sandbox)</button>
        </div>
        <div class="menu-footer-meta">
          <span>Active Sandbox Grid</span>
          <span class="menu-footer-pill" id="menu-grid-meta">12×12 • HIGH VFX</span>
        </div>
      </div>
      <div class="menu-bottom-arc">
        <div class="menu-arc-slot side">
          <button type="button" class="menu-btn" data-action="guide">📖 Instructions Guide</button>
        </div>
        <div class="menu-arc-slot center">
          <button type="button" class="menu-btn" data-action="presets">🗺️ Presets</button>
        </div>
        <div class="menu-arc-slot side">
          <button type="button" class="menu-btn" data-action="settings">⚙️ Settings</button>
        </div>
      </div>
    `;
    this.overlay.appendChild(this.shell);

    // Build Sub-Modals
    this.modals = {
      presets: this.buildPresetsModal(),
      guide: this.buildGuideModal(),
      settings: this.buildSettingsModal()
    };
    Object.values(this.modals).forEach((m) => this.overlay.appendChild(m));

    document.body.appendChild(this.overlay);

    // Wire Main Menu buttons
    this.shell.querySelector('[data-action="play"]').addEventListener('click', () => {
      if (this.audio) this.audio.playUIClick();
      this.closeAndPlay();
    });
    this.shell.querySelector('[data-action="presets"]').addEventListener('click', () => {
      if (this.audio) this.audio.playUIClick();
      this.openModal('presets');
    });
    this.shell.querySelector('[data-action="guide"]').addEventListener('click', () => {
      if (this.audio) this.audio.playUIClick();
      this.openModal('guide');
    });
    this.shell.querySelector('[data-action="settings"]').addEventListener('click', () => {
      if (this.audio) this.audio.playUIClick();
      this.openModal('settings');
    });

    // ESC closes active sub-modal
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen && this.activeModal) {
        this.closeModal();
      }
    });

    window.addEventListener('resize', () => this.resizeEmberCanvas());
    this.resizeEmberCanvas();
  }

  buildPresetsModal() {
    const modal = document.createElement('div');
    modal.className = 'menu-modal';

    const header = document.createElement('div');
    header.className = 'menu-modal-header';
    header.innerHTML = `<h2 class="menu-modal-title">🗺️ Presets</h2>`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'menu-modal-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.closeModal());
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'menu-modal-body';

    const plainGrid = document.createElement('div');
    plainGrid.className = 'preset-grid';

    getPresets().forEach((preset) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'preset-card';
      card.innerHTML = `
        <div class="preset-card-top">
          <span class="preset-card-name">${preset.name}</span>
          <span class="preset-badge cyan">${preset.badge}</span>
        </div>
        <p class="preset-card-desc">${preset.description}</p>
      `;
      card.addEventListener('click', () => {
        if (this.audio) this.audio.playUIClick();
        applyPreset(preset.id, {
          applyGridSize: (sz) => this.applyGridSize(sz),
          sculpter: this.sculpter,
          objectManager: this.objectManager,
          fireSim: this.fireSim
        });
        this.closeModal();
        this.closeAndPlay();
      });
      plainGrid.appendChild(card);
    });

    const commGrid = document.createElement('div');
    commGrid.className = 'preset-grid';
    getCommunityPlaceholders().forEach((slot) => {
      const card = document.createElement('div');
      card.className = 'preset-card disabled';
      card.innerHTML = `
        <div class="preset-card-top">
          <span class="preset-card-name">${slot.name}</span>
          <span class="preset-badge">${slot.badge}</span>
        </div>
        <p class="preset-card-desc">${slot.description}</p>
      `;
      commGrid.appendChild(card);
    });

    body.appendChild(plainGrid);
    body.appendChild(commGrid);
    modal.appendChild(header);
    modal.appendChild(body);
    return modal;
  }

  buildGuideModal() {
    const modal = document.createElement('div');
    modal.className = 'menu-modal';

    const header = document.createElement('div');
    header.className = 'menu-modal-header';
    header.innerHTML = `<h2 class="menu-modal-title">📖 Instructions Guide</h2>`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'menu-modal-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.closeModal());
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'menu-modal-body';
    body.innerHTML = `
      <div class="guide-section">
        <h3>🎥 Camera &amp; Terrain Sculpting</h3>
        <ul>
          <li><strong>Orbit / Zoom / Pan:</strong> Left-drag to rotate camera (when no tool is selected), scroll wheel to zoom, right-drag to pan.</li>
          <li><strong>Terrain Sculpting:</strong> Select <strong>+ (Raise)</strong> or <strong>− (Lower)</strong> in Build Mode, tune <strong>Strength</strong> &amp; <strong>Radius</strong>, and left-drag on the grid to build hills and valleys.</li>
          <li><strong>Undo / Redo &amp; Clean Slate:</strong> Press <strong>Ctrl+Z</strong> / <strong>Ctrl+Y</strong> to undo/redo placements or sculpt strokes, or double-click <strong>Clean Slate</strong> to wipe the map.</li>
        </ul>
      </div>
      <div class="guide-section">
        <h3>🏗️ Build Mode vs. Control Mode</h3>
        <ul>
          <li><strong>Build Mode:</strong> Place trees, brush, logs, slash piles, log piles, wildflowers, rock walls, boulders, ponds, houses, cabins, propane tanks, campfires, and helipads. Press <strong>R</strong> to rotate before placing; right-click any cell to delete.</li>
          <li><strong>Control Mode:</strong> Drag the 360° cyan compass needle to aim <strong>Wind Direction</strong> and adjust <strong>Temperature</strong>, <strong>Humidity</strong>, <strong>Wind Speed</strong>, and <strong>Fuel Moisture Content</strong> live.</li>
          <li><strong>Playback Bar:</strong> Toggle <strong>Play / Pause</strong> (complete freeze-frame on pause), switch speed between <strong>1x / 1.5x / 2x</strong>, or hit <strong>Reset</strong> to restore unburned objects.</li>
        </ul>
      </div>
      <div class="guide-section">
        <h3>🌬️ Environmental Variables</h3>
        <ul>
          <li><strong>Wind Speed &amp; Direction:</strong> Pushes heat, flames, and smoke strongly downwind. Winds at or above <strong>45 km/h (28 mph)</strong> ground all helicopters for safety.</li>
          <li><strong>Temperature &amp; Humidity:</strong> Higher temperatures accelerate ignition and blast heat; higher humidity dampens fire spread.</li>
          <li><strong>Fuel Moisture:</strong> Drier fuels ignite much faster and burn hotter; wet fuels resist ignition.</li>
        </ul>
      </div>
      <div class="guide-section">
        <h3>🚁 Object Mechanics &amp; Triage Priorities</h3>
        <ul>
          <li><strong>Ponds:</strong> Act as water firebreaks, dampen adjacent tiles against ignition, and supply helicopters with up to <strong>4 Bambi Bucket dips (25% each)</strong> before drying out. Intense adjacent fire can boil ponds into steam.</li>
          <li><strong>Helipads &amp; Firefighting Helicopters:</strong> Automatically scramble when non-campfire fire breaks out (if ponds have water and wind &lt; 45 km/h). Pilots prioritize: <strong>1) Houses &amp; Cabins</strong>, <strong>2) Propane Tanks</strong>, <strong>3) Downwind Fire Front</strong>.</li>
          <li><strong>Propane Tanks:</strong> Detonate violently upon ignition, triggering a 2-cell radial heat blast, chain explosions, and swapping to a charcoaled wreckage mesh.</li>
        </ul>
      </div>
    `;

    modal.appendChild(header);
    modal.appendChild(body);
    return modal;
  }

  buildSettingsModal() {
    const modal = document.createElement('div');
    modal.className = 'menu-modal';

    const header = document.createElement('div');
    header.className = 'menu-modal-header';
    header.innerHTML = `<h2 class="menu-modal-title">⚙️ Settings</h2>`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'menu-modal-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.closeModal());
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'menu-modal-body';

    // 1. Grid Size
    const gridGroup = document.createElement('div');
    gridGroup.className = 'settings-group';
    gridGroup.innerHTML = `
      <div class="settings-label-row">
        <span>Grid Size</span>
        <span class="settings-value-tag" id="set-grid-tag">12×12</span>
      </div>
      <div class="settings-pills" id="set-grid-pills">
        <button type="button" class="settings-pill-btn" data-grid="6">6×6</button>
        <button type="button" class="settings-pill-btn" data-grid="12">12×12</button>
        <button type="button" class="settings-pill-btn" data-grid="24">24×24</button>
        <button type="button" class="settings-pill-btn" data-grid="32">32×32</button>
      </div>
    `;

    // 2. Volume Controls
    const volGroup = document.createElement('div');
    volGroup.className = 'settings-group';
    volGroup.innerHTML = `
      <div class="settings-label-row">
        <span>Master Volume</span>
        <span class="settings-value-tag" id="set-master-tag">95%</span>
      </div>
      <input type="range" class="settings-slider" id="set-master-slider" min="0" max="100" step="1" value="95" />

      <div class="settings-label-row">
        <span>SFX Volume (Fire, Helicopters, Explosions, UI)</span>
        <span class="settings-value-tag" id="set-sfx-tag">100%</span>
      </div>
      <input type="range" class="settings-slider" id="set-sfx-slider" min="0" max="100" step="1" value="100" />

      <div class="settings-label-row">
        <span>Wind Ambience Volume</span>
        <span class="settings-value-tag" id="set-wind-tag">100%</span>
      </div>
      <input type="range" class="settings-slider" id="set-wind-slider" min="0" max="100" step="1" value="100" />
    `;

    // 3. VFX Quality
    const vfxGroup = document.createElement('div');
    vfxGroup.className = 'settings-group';
    vfxGroup.innerHTML = `
      <div class="settings-label-row">
        <span>VFX Quality</span>
        <span class="settings-value-tag" id="set-vfx-tag">High</span>
      </div>
      <div class="settings-pills" id="set-vfx-pills">
        <button type="button" class="settings-pill-btn" data-vfx="low">Low</button>
        <button type="button" class="settings-pill-btn" data-vfx="medium">Medium</button>
        <button type="button" class="settings-pill-btn" data-vfx="high">High</button>
      </div>
    `;

    // 4. Units
    const unitsGroup = document.createElement('div');
    unitsGroup.className = 'settings-group';
    unitsGroup.innerHTML = `
      <div class="settings-label-row">
        <span>Display Units</span>
        <span class="settings-value-tag" id="set-units-tag">Imperial (°F / mph / ft)</span>
      </div>
      <div class="settings-pills" id="set-units-pills">
        <button type="button" class="settings-pill-btn" data-units="imperial">Imperial (°F / mph)</button>
        <button type="button" class="settings-pill-btn" data-units="metric">Metric (°C / km/h)</button>
      </div>
    `;

    body.appendChild(gridGroup);
    body.appendChild(volGroup);
    body.appendChild(vfxGroup);
    body.appendChild(unitsGroup);
    modal.appendChild(header);
    modal.appendChild(body);

    // Bind Grid Size buttons
    gridGroup.querySelectorAll('[data-grid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.audio) this.audio.playUIClick();
        this.applyGridSize(parseInt(btn.dataset.grid, 10), { forceReset: false });
      });
    });

    // Bind Volume Sliders
    const masterSlider = volGroup.querySelector('#set-master-slider');
    const sfxSlider = volGroup.querySelector('#set-sfx-slider');
    const windSlider = volGroup.querySelector('#set-wind-slider');

    masterSlider.addEventListener('input', () => {
      this.settings.masterVolume = parseInt(masterSlider.value, 10) / 100;
      if (this.audio) this.audio.setMasterVolume(this.settings.masterVolume);
      this.saveSettings();
      this.syncSettingsUI();
    });
    sfxSlider.addEventListener('input', () => {
      this.settings.sfxVolume = parseInt(sfxSlider.value, 10) / 100;
      if (this.audio) this.audio.setSFXVolume(this.settings.sfxVolume);
      this.saveSettings();
      this.syncSettingsUI();
    });
    windSlider.addEventListener('input', () => {
      this.settings.windVolume = parseInt(windSlider.value, 10) / 100;
      if (this.audio) this.audio.setWindVolume(this.settings.windVolume);
      this.saveSettings();
      this.syncSettingsUI();
    });

    // Bind VFX Quality buttons
    vfxGroup.querySelectorAll('[data-vfx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.audio) this.audio.playUIClick();
        this.settings.vfxQuality = btn.dataset.vfx;
        if (this.fireVFX && typeof this.fireVFX.setQuality === 'function') {
          this.fireVFX.setQuality(this.settings.vfxQuality);
        }
        this.saveSettings();
        this.updateFooterMeta();
        this.syncSettingsUI();
      });
    });

    // Bind Units buttons
    unitsGroup.querySelectorAll('[data-units]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.audio) this.audio.playUIClick();
        this.settings.units = btn.dataset.units;
        if (this.ui && this.ui.controlMode && typeof this.ui.controlMode.setUnits === 'function') {
          this.ui.controlMode.setUnits(this.settings.units);
        }
        this.saveSettings();
        this.syncSettingsUI();
      });
    });

    return modal;
  }

  syncSettingsUI() {
    const m = this.modals && this.modals.settings;
    if (!m) return;

    const gridTag = m.querySelector('#set-grid-tag');
    if (gridTag) gridTag.textContent = `${this.settings.gridSize}×${this.settings.gridSize}`;
    m.querySelectorAll('[data-grid]').forEach((b) => {
      b.classList.toggle('active', parseInt(b.dataset.grid, 10) === this.settings.gridSize);
    });

    const mv = Math.round(this.settings.masterVolume * 100);
    const sv = Math.round(this.settings.sfxVolume * 100);
    const wv = Math.round(this.settings.windVolume * 100);
    m.querySelector('#set-master-tag').textContent = `${mv}%`;
    m.querySelector('#set-master-slider').value = mv;
    m.querySelector('#set-sfx-tag').textContent = `${sv}%`;
    m.querySelector('#set-sfx-slider').value = sv;
    m.querySelector('#set-wind-tag').textContent = `${wv}%`;
    m.querySelector('#set-wind-slider').value = wv;

    const vfxLabel = this.settings.vfxQuality.charAt(0).toUpperCase() + this.settings.vfxQuality.slice(1);
    m.querySelector('#set-vfx-tag').textContent = vfxLabel;
    m.querySelectorAll('[data-vfx]').forEach((b) => {
      b.classList.toggle('active', b.dataset.vfx === this.settings.vfxQuality);
    });

    m.querySelector('#set-units-tag').textContent =
      this.settings.units === 'metric' ? 'Metric (°C / km/h / m)' : 'Imperial (°F / mph / ft)';
    m.querySelectorAll('[data-units]').forEach((b) => {
      b.classList.toggle('active', b.dataset.units === this.settings.units);
    });
  }

  updateFooterMeta() {
    const el = this.shell && this.shell.querySelector('#menu-grid-meta');
    if (el) {
      el.textContent = `${this.settings.gridSize}×${this.settings.gridSize} • ${this.settings.vfxQuality.toUpperCase()} VFX`;
    }
  }

  openModal(name) {
    this.activeModal = name;
    this.shell.classList.add('submodal-active');
    this.overlay.classList.add('submodal-open');
    Object.entries(this.modals).forEach(([key, el]) => {
      el.classList.toggle('open', key === name);
    });
    if (name === 'settings') this.syncSettingsUI();
  }

  closeModal() {
    this.activeModal = null;
    this.shell.classList.remove('submodal-active');
    this.overlay.classList.remove('submodal-open');
    Object.values(this.modals).forEach((el) => el.classList.remove('open'));
  }

  open({ initial = false } = {}) {
    this.isOpen = true;
    this.closeModal();
    document.body.classList.add('menu-open');
    this.overlay.classList.remove('hidden');

    if (this.fireSim && !initial) {
      this.fireSim.setRunning(false, 'manual');
    }
    if (this.controls) {
      this.controls.enabled = false;
    }
  }

  closeAndPlay() {
    this.isOpen = false;
    this.closeModal();
    this.overlay.classList.add('hidden');
    document.body.classList.remove('menu-open');

    // Unlock Web Audio on Play click
    if (this.audio && typeof this.audio.ensureContexts === 'function') {
      this.audio.ensureContexts();
    }

    // Frame camera cleanly for the selected grid size and hand control to OrbitControls
    if (this.camera && this.controls) {
      const dist = Math.max(8, this.settings.gridSize * 1.0);
      this.camera.position.set(dist, dist * 0.95, dist);
      this.controls.target.set(0, 0, 0);
      this.controls.enabled = true;
      this.controls.update();
    }
  }

  // ---- Subtle Rising Red/Orange Ember Background Canvas ----
  initEmberParticles() {
    this.embers = [];
    for (let i = 0; i < 48; i++) {
      this.embers.push({
        x: Math.random(),
        y: Math.random(),
        r: 1.1 + Math.random() * 2.4,
        vy: 0.025 + Math.random() * 0.055,
        vx: (Math.random() - 0.5) * 0.018,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.25 + Math.random() * 0.55
      });
    }
  }

  resizeEmberCanvas() {
    if (!this.emberCanvas) return;
    this.emberCanvas.width = window.innerWidth;
    this.emberCanvas.height = window.innerHeight;
  }

  stepEmbers(dt) {
    if (!this.emberCtx || !this.emberCanvas) return;
    const w = this.emberCanvas.width;
    const h = this.emberCanvas.height;
    const ctx = this.emberCtx;
    ctx.clearRect(0, 0, w, h);

    for (let i = 0; i < this.embers.length; i++) {
      const e = this.embers[i];
      e.y -= e.vy * dt;
      e.phase += dt * 1.8;
      e.x += (e.vx + Math.sin(e.phase) * 0.008) * dt;

      if (e.y < -0.04) {
        e.y = 1.04;
        e.x = Math.random();
      }
      if (e.x < -0.02) e.x = 1.02;
      if (e.x > 1.02) e.x = -0.02;

      const px = e.x * w;
      const py = e.y * h;
      const flicker = 0.65 + 0.35 * Math.sin(e.phase * 2.3);
      const a = e.alpha * flicker * Math.min(1, e.y * 2.2);

      const grad = ctx.createRadialGradient(px, py, 0, px, py, e.r * 3.2);
      grad.addColorStop(0, `rgba(255, 195, 110, ${a})`);
      grad.addColorStop(0.45, `rgba(249, 65, 22, ${a * 0.72})`);
      grad.addColorStop(1, 'rgba(220, 38, 38, 0)');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, e.r * 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Per-frame update called from main render loop:
   * Orbits camera smoothly in a 180° arc around the plain terrain grid while Menu is open.
   */
  update(dt) {
    if (!this.isOpen) return;

    this.stepEmbers(dt);

    if (this.camera) {
      this.showcaseAnglePhase += dt * 0.18;
      // Smooth 180° sinusoidal sweep (-90° to +90°) around the grid
      const angle = Math.sin(this.showcaseAnglePhase) * (Math.PI * 0.5);
      const radius = Math.max(9.5, this.settings.gridSize * 1.18);
      const height = Math.max(6.2, this.settings.gridSize * 0.68);

      this.camera.position.set(
        Math.sin(angle) * radius,
        height,
        Math.cos(angle) * radius
      );
      this.camera.lookAt(0, 0, 0);
    }
  }
}

export function initMainMenu(options) {
  return new MainMenu(options);
}
