/**
 * menu.js - Modular Cyber-Glass Main Menu, 360° Cloud Showcase, Idle Auto-Save, Owner Theme & Settings
 *
 * Keeps main.js slim by encapsulating:
 * - Open-center Main Menu framing a continuous 360° 3D showcase orbit + rising ember canvas
 * - 60-second active project idle timer -> localStorage draft auto-save + smooth shuffled cloud showcase rotation
 * - Non-repeating Fisher-Yates cloud preset rotation queue (Official + Community only; built-in grids excluded)
 * - Exclusive Golden Super Admin (Owner) theme (body.owner-theme, golden subtitle flex & golden ember sparks)
 * - Phase 2 Live Supabase Cloud Presets Browser, Publish Modal & Owner Moderation
 */

import {
  AUTHOR_STORAGE_KEY,
  getBuiltInPresets,
  serializeCurrentMap,
  applyPresetRecord,
  fetchCloudPresets,
  publishCloudPreset,
  toggleCloudPresetOfficial,
  deleteCloudPreset
} from './presets.js';
import {
  getAuthState,
  onAuthStateChanged,
  signInAsOwner,
  signOutToGuest
} from './supabaseClient.js';

const SETTINGS_STORAGE_KEY = 'wildfire_sim_settings_v1';
export const AUTOSAVE_DRAFT_STORAGE_KEY = 'wildfire_sim_autosave_draft_v1';

const DEFAULT_SUBTITLE_TEXT = '3D Terrain Fire Spread, Aerial Firefighting & Wind Dynamics';
const OWNER_SUBTITLE_TEXT = '👑 ⭐ Hello there, master ⭐ 👑';

const IDLE_AUTOSAVE_SECONDS = 60.0;        // 60s idle on Main Menu with active project -> auto-save & start showcase
const EMPTY_SHOWCASE_DELAY_SECONDS = 1.2;  // Brief settle on empty grid before starting cloud showcase
const SHOWCASE_PRESET_DURATION = 14.0;     // Seconds each cloud preset orbits before crossfading to next
const SHOWCASE_FADE_OUT_DURATION = 0.42;   // Seconds to fade veil over 3D canvas before swapping preset
const SHOWCASE_FADE_IN_DURATION = 0.52;    // Seconds to fade veil back to clear after swapping preset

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
    this.activeModal = null; // null | 'presets' | 'publish' | 'guide' | 'settings'
    this.publishOrigin = 'presets'; // 'sandbox' | 'presets'

    // Cloud Preset Browser State
    this.cloudPresets = [];
    this.isLoadingPresets = false;
    this.presetsError = null;
    this.presetTab = 'all';      // 'all' | 'official' | 'community' | 'mine'
    this.presetGridFilter = 0;   // 0 (all) | 6 | 12 | 24 | 32
    this.presetSearchQuery = '';
    this.pendingDeleteConfirmId = null;
    this.pendingDeleteTimer = null;

    // 360° Showcase Rotation, Shuffled Cloud Queue & 60s Idle Draft Auto-Save State
    this.showcaseAnglePhase = 0;
    this.showcaseGridSize = this.settings.gridSize;
    this.showcaseRadiusCurrent = Math.max(9.5, this.settings.gridSize * 1.18);
    this.showcaseHeightCurrent = Math.max(6.2, this.settings.gridSize * 0.68);
    this.menuIdleElapsed = 0;
    this.hasActiveProjectOnMenuOpen = false;
    this.isShowcaseCycling = false;
    this.showcaseHoldElapsed = 0;
    this.showcaseQueue = [];
    this.lastShowcasedPresetId = null;
    this.savedSandboxSnapshot = null; // { gridSize, mapData, hasWork }
    this.showcaseTransition = null;   // { phase: 'fade_out'|'fade_in', elapsed, nextPreset }

    // Auth & Owner State
    this.authState = getAuthState();
    this.isOwnerPanelExpanded = false;

    this.emberCanvas = null;
    this.emberCtx = null;
    this.embers = [];

    this.initDOM();
    this.initEmberParticles();
    this.applyAllSettings({ skipGridIfMatching: false });

    // Recover any prior 60s auto-saved sandbox draft from localStorage on launch
    this.tryRecoverDraftOnStartup();

    this.open({ initial: true });

    // Reactively sync UI & Owner theme whenever anonymous guest or Owner auth resolves/changes
    this.unsubscribeAuth = onAuthStateChanged((snapshot) => {
      this.authState = snapshot;
      this.syncOwnerUI();
      this.renderPresetCards();
    });

    // Pre-fetch cloud presets silently in background
    this.refreshCloudPresets();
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
    } catch (_) {}
  }

  getSavedAuthorName() {
    try {
      return localStorage.getItem(AUTHOR_STORAGE_KEY) || 'Anonymous Survivor';
    } catch (_) {
      return 'Anonymous Survivor';
    }
  }

  // =========================================================================
  // SANDBOX DRAFT AUTO-SAVE & NON-REPEATING 360° CLOUD SHOWCASE ENGINE
  // =========================================================================

  /**
   * True if the player currently has at least 1 placed object or sculpted terrain vertex on the grid
   */
  hasActiveSandboxProject() {
    if (this.isShowcaseCycling && this.savedSandboxSnapshot) {
      return Boolean(this.savedSandboxSnapshot.hasWork);
    }

    if (this.objectManager && typeof this.objectManager.captureAllObjects === 'function') {
      const objs = this.objectManager.captureAllObjects();
      if (objs.length > 0) return true;
    }

    if (this.sculpter && typeof this.sculpter.captureHeights === 'function') {
      const heights = this.sculpter.captureHeights();
      for (let i = 0; i < heights.length; i++) {
        if (Math.abs(heights[i]) > 1e-4) return true;
      }
    }

    return false;
  }

  /**
   * Capture the player's own sandbox map (or return the already-preserved snapshot if showcase is currently cycling)
   */
  captureUserSandboxMap() {
    if (this.isShowcaseCycling && this.savedSandboxSnapshot) {
      return {
        gridSize: this.savedSandboxSnapshot.gridSize,
        mapData: this.savedSandboxSnapshot.mapData,
        hasWork: Boolean(this.savedSandboxSnapshot.hasWork)
      };
    }

    const { gridSize, mapData } = serializeCurrentMap({
      objectManager: this.objectManager,
      sculpter: this.sculpter,
      ui: this.ui
    });
    const hasWork = Boolean(
      (Array.isArray(mapData.objects) && mapData.objects.length > 0) ||
      (Array.isArray(mapData.heights) && mapData.heights.length > 0)
    );

    return { gridSize, mapData, hasWork };
  }

  /**
   * Save active project state into memory + localStorage draft recovery
   */
  saveSandboxDraftToLocal() {
    const snap = this.captureUserSandboxMap();
    this.savedSandboxSnapshot = snap;

    if (snap.hasWork) {
      try {
        localStorage.setItem(
          AUTOSAVE_DRAFT_STORAGE_KEY,
          JSON.stringify({
            savedAt: Date.now(),
            gridSize: snap.gridSize,
            mapData: snap.mapData
          })
        );
      } catch (_) {}
    }
    return snap;
  }

  clearSavedDraftStorage() {
    try {
      localStorage.removeItem(AUTOSAVE_DRAFT_STORAGE_KEY);
    } catch (_) {}
  }

  /**
   * Recover an auto-saved localStorage draft on startup if the player previously idled out and closed the tab
   */
  tryRecoverDraftOnStartup() {
    try {
      const raw = localStorage.getItem(AUTOSAVE_DRAFT_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.mapData || typeof parsed.mapData !== 'object') return false;

      const gridSize = [6, 12, 24, 32].includes(Number(parsed.gridSize)) ? Number(parsed.gridSize) : 12;
      this.settings.gridSize = gridSize;
      this.saveSettings();

      applyPresetRecord(
        { grid_size: gridSize, map_data: parsed.mapData },
        {
          applyGridSize: (sz, opts) => this.applyGridSize(sz, opts),
          sculpter: this.sculpter,
          objectManager: this.objectManager,
          fireSim: this.fireSim,
          ui: this.ui
        }
      );

      this.savedSandboxSnapshot = {
        gridSize,
        mapData: parsed.mapData,
        hasWork: true
      };
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Strictly return real Supabase cloud presets ONLY (Official + Community; NEVER the 4 built-in blank starter grids)
   */
  getEligibleShowcaseCloudPresets() {
    if (!Array.isArray(this.cloudPresets) || this.cloudPresets.length === 0) {
      return [];
    }
    return this.cloudPresets.filter(
      (p) => p && !p.isBuiltIn && p.id && !String(p.id).startsWith('plain_') && p.map_data
    );
  }

  /**
   * Build a Fisher-Yates shuffled queue of all eligible cloud presets with zero repeats until a full cycle completes
   */
  refillShowcaseShuffleQueue() {
    const eligible = this.getEligibleShowcaseCloudPresets();
    if (eligible.length === 0) {
      this.showcaseQueue = [];
      return;
    }

    const shuffled = [...eligible];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = shuffled[i];
      shuffled[i] = shuffled[j];
      shuffled[j] = tmp;
    }

    // Prevent back-to-back repeat across cycle boundaries when 2+ cloud presets exist
    if (shuffled.length > 1 && this.lastShowcasedPresetId && shuffled[0].id === this.lastShowcasedPresetId) {
      const swapIdx = 1 + Math.floor(Math.random() * (shuffled.length - 1));
      const tmp = shuffled[0];
      shuffled[0] = shuffled[swapIdx];
      shuffled[swapIdx] = tmp;
    }

    this.showcaseQueue = shuffled;
  }

  /**
   * Pull the next non-repeating cloud preset from the shuffled queue (reshuffling only once every preset was shown)
   */
  dequeueNextShowcasePreset() {
    const eligible = this.getEligibleShowcaseCloudPresets();
    if (eligible.length === 0) return null;

    const validIds = new Set(eligible.map((p) => p.id));
    this.showcaseQueue = this.showcaseQueue.filter((p) => p && validIds.has(p.id));

    if (this.showcaseQueue.length === 0) {
      this.refillShowcaseShuffleQueue();
    }
    if (this.showcaseQueue.length === 0) return null;

    const next = this.showcaseQueue.shift();
    // Always use freshest record in case Official badge/metadata updated
    const fresh = eligible.find((p) => p.id === next.id) || next;
    this.lastShowcasedPresetId = fresh.id;
    return fresh;
  }

  /**
   * Resize & render a showcase preset onto the 3D scene WITHOUT altering user settings, UI sliders, or history
   */
  applyShowcasePresetToScene(preset) {
    if (!preset) return;
    const mapData = preset.map_data && typeof preset.map_data === 'object' ? preset.map_data : {};
    const rawSize = Number(preset.grid_size || preset.gridSize || mapData.gridSize || 12);
    const size = [6, 12, 24, 32].includes(rawSize) ? rawSize : 12;

    this.showcaseGridSize = size;

    if (this.audio && typeof this.audio.stopAll === 'function') {
      this.audio.stopAll();
    }
    if (this.fireVFX && typeof this.fireVFX.clearAllEffects === 'function') {
      this.fireVFX.clearAllEffects();
    }
    if (this.objectManager && typeof this.objectManager.clearAllObjectsDirect === 'function') {
      this.objectManager.clearAllObjectsDirect();
    }
    if (this.sculpter && typeof this.sculpter.setGridSize === 'function') {
      this.sculpter.setGridSize(size);
    }
    if (this.objectManager && typeof this.objectManager.resizeGrid === 'function') {
      this.objectManager.resizeGrid(size);
    }
    if (this.fireSim && typeof this.fireSim.resizeGrid === 'function') {
      this.fireSim.resizeGrid(size);
    }
    if (this.devTools && typeof this.devTools.resizeGrid === 'function') {
      this.devTools.resizeGrid(size);
    }

    if (Array.isArray(mapData.heights) && mapData.heights.length > 0 && this.sculpter && typeof this.sculpter.applyHeights === 'function') {
      this.sculpter.applyHeights(Float32Array.from(mapData.heights));
    }

    const objects = Array.isArray(mapData.objects) ? mapData.objects : [];
    if (objects.length > 0 && this.objectManager && typeof this.objectManager.spawnObjectFromSpec === 'function') {
      for (let i = 0; i < objects.length; i++) {
        this.objectManager.spawnObjectFromSpec(objects[i]);
      }
      if (typeof this.objectManager.updatePlacedObjectsPositionAndOrientation === 'function') {
        this.objectManager.updatePlacedObjectsPositionAndOrientation();
      }
    }

    if (this.fireSim && typeof this.fireSim.reset === 'function') {
      const env = this.fireSim.readEnvironment();
      this.fireSim.syncGridWithObjects(env);
      this.fireSim.reset();
    }
  }

  /**
   * Restore the player's own sandbox state when leaving showcase mode back into Play (Sandbox)
   */
  restoreUserSandboxFromShowcase() {
    this.showcaseTransition = null;
    if (this.showcaseVeilEl) {
      this.showcaseVeilEl.style.opacity = '0';
    }

    if (!this.isShowcaseCycling) {
      this.showcaseGridSize = this.settings.gridSize;
      return;
    }

    this.isShowcaseCycling = false;
    const snap = this.savedSandboxSnapshot;
    this.savedSandboxSnapshot = null;

    if (snap && snap.mapData) {
      applyPresetRecord(
        { grid_size: snap.gridSize || this.settings.gridSize, map_data: snap.mapData },
        {
          applyGridSize: (sz, opts) => this.applyGridSize(sz, opts),
          sculpter: this.sculpter,
          objectManager: this.objectManager,
          fireSim: this.fireSim,
          ui: this.ui
        }
      );
    } else {
      this.applyGridSize(this.settings.gridSize, { forceReset: true });
    }

    // Active project is now live in the Sandbox again; clear temporary draft until next 60s menu idle
    this.clearSavedDraftStorage();
    this.showcaseGridSize = this.settings.gridSize;
  }

  /**
   * Begin smooth crossfade to the next non-repeating cloud preset in the showcase queue
   */
  beginNextShowcaseTransition(autoSaveFirst = false) {
    const nextPreset = this.dequeueNextShowcasePreset();
    if (!nextPreset) return false;

    if (autoSaveFirst && !this.isShowcaseCycling) {
      this.saveSandboxDraftToLocal();
    }

    this.isShowcaseCycling = true;
    this.showcaseHoldElapsed = 0;
    this.showcaseTransition = {
      phase: 'fade_out',
      elapsed: 0,
      nextPreset
    };
    return true;
  }

  /**
   * Step the 60s idle auto-save timer, shuffled cloud preset showcase queue, and smooth crossfade veil
   */
  stepShowcaseState(dt) {
    // Advance active crossfade transition if one is running
    if (this.showcaseTransition) {
      const tr = this.showcaseTransition;
      tr.elapsed += dt;

      if (tr.phase === 'fade_out') {
        const t = Math.min(1, tr.elapsed / SHOWCASE_FADE_OUT_DURATION);
        const eased = t * t * (3 - 2 * t);
        if (this.showcaseVeilEl) {
          this.showcaseVeilEl.style.opacity = String((eased * 0.9).toFixed(3));
        }
        if (t >= 1) {
          this.applyShowcasePresetToScene(tr.nextPreset);
          tr.phase = 'fade_in';
          tr.elapsed = 0;
        }
      } else {
        const t = Math.min(1, tr.elapsed / SHOWCASE_FADE_IN_DURATION);
        const eased = 1 - (1 - t) * (1 - t);
        if (this.showcaseVeilEl) {
          this.showcaseVeilEl.style.opacity = String(((1 - eased) * 0.9).toFixed(3));
        }
        if (t >= 1) {
          if (this.showcaseVeilEl) this.showcaseVeilEl.style.opacity = '0';
          this.showcaseTransition = null;
        }
      }
      return;
    }

    const eligibleCount = this.getEligibleShowcaseCloudPresets().length;
    if (eligibleCount === 0) return;

    // Do not swap background scene while user is filling out the Publish modal
    if (this.activeModal === 'publish') return;

    if (!this.isShowcaseCycling) {
      this.menuIdleElapsed += dt;
      const waitThreshold = this.hasActiveProjectOnMenuOpen
        ? IDLE_AUTOSAVE_SECONDS
        : EMPTY_SHOWCASE_DELAY_SECONDS;

      if (this.menuIdleElapsed >= waitThreshold) {
        this.beginNextShowcaseTransition(true);
      }
    } else {
      this.showcaseHoldElapsed += dt;
      // Cycle smoothly whenever 2+ cloud presets exist (if only 1 exists, keep orbiting that 1 cloud preset without redundant fade)
      if (this.showcaseHoldElapsed >= SHOWCASE_PRESET_DURATION) {
        this.showcaseHoldElapsed = 0;
        if (eligibleCount > 1) {
          this.beginNextShowcaseTransition(false);
        }
      }
    }
  }

  // =========================================================================
  // CORE GRID & SETTINGS SYNC
  // =========================================================================

  applyGridSize(newSize, { forceReset = true } = {}) {
    const size = [6, 12, 24, 32].includes(Number(newSize)) ? Number(newSize) : 12;
    let exitedShowcase = false;

    // If user manually picks a grid size in Settings while showcase was cycling, exit showcase first
    if (!forceReset && this.isShowcaseCycling) {
      if (this.settings.gridSize === size) {
        this.updateFooterMeta();
        this.syncSettingsUI();
        return;
      }
      exitedShowcase = true;
      this.isShowcaseCycling = false;
      this.showcaseTransition = null;
      if (this.showcaseVeilEl) this.showcaseVeilEl.style.opacity = '0';
      this.savedSandboxSnapshot = null;
      this.clearSavedDraftStorage();
      this.hasActiveProjectOnMenuOpen = false;
      this.menuIdleElapsed = 0;
    }

    const alreadyMatching = !exitedShowcase && Boolean(this.objectManager && this.objectManager.GRID_DIVISIONS === size);

    this.settings.gridSize = size;
    this.showcaseGridSize = size;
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

    // Smooth 3D Scene Crossfade Veil (sits beneath embers & menu UI so UI stays crisp during preset swaps)
    this.showcaseVeilEl = document.createElement('div');
    this.showcaseVeilEl.id = 'menu-showcase-veil';
    this.overlay.appendChild(this.showcaseVeilEl);

    // Rising Red/Orange (or Golden Owner) Ember Canvas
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
        <p class="menu-subtitle" id="menu-subtitle-el">3D Terrain Fire Spread, Aerial Firefighting &amp; Wind Dynamics</p>
        <div class="menu-play-wrap">
          <button type="button" class="menu-btn primary" data-action="play">▶ Play (Sandbox)</button>
        </div>
        <div class="menu-footer-meta">
          <span>Active Sandbox Grid</span>
          <span class="menu-footer-pill" id="menu-grid-meta">12×12 • HIGH VFX</span>
          <span class="owner-status-badge hidden" id="menu-top-owner-badge">👑 OWNER / SUPER ADMIN</span>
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
    this.subtitleEl = this.shell.querySelector('#menu-subtitle-el');
    this.overlay.appendChild(this.shell);

    // Build Sub-Modals
    this.modals = {
      presets: this.buildPresetsModal(),
      publish: this.buildPublishModal(),
      guide: this.buildGuideModal(),
      settings: this.buildSettingsModal()
    };
    Object.values(this.modals).forEach((m) => this.overlay.appendChild(m));

    document.body.appendChild(this.overlay);

    // Reset 60s idle timer when user actively interacts with menu buttons/modals before showcase starts
    const bumpIdleActivity = () => {
      if (this.isOpen && !this.isShowcaseCycling) {
        this.menuIdleElapsed = 0;
      }
    };
    this.overlay.addEventListener('pointerdown', bumpIdleActivity, { passive: true });
    this.overlay.addEventListener('keydown', bumpIdleActivity, { passive: true });

    // Wire Main Menu buttons
    this.shell.querySelector('[data-action="play"]').addEventListener('click', () => {
      if (this.audio) this.audio.playUIClick();
      this.restoreUserSandboxFromShowcase();
      this.closeAndPlay({ reframeCamera: true });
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

    // Clicking dark backdrop outside an open sub-modal dismisses it cleanly
    this.overlay.addEventListener('mousedown', (e) => {
      if (e.target === this.overlay && this.isOpen && this.activeModal) {
        this.handleDismissActiveModal();
      }
    });

    // ESC closes active sub-modal
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen && this.activeModal) {
        this.handleDismissActiveModal();
      }
    });

    window.addEventListener('resize', () => this.resizeEmberCanvas());
    this.resizeEmberCanvas();
  }

  handleDismissActiveModal() {
    if (this.activeModal === 'publish' && this.publishOrigin === 'sandbox') {
      this.closeAndPlay({ reframeCamera: false });
      return;
    }
    if (this.activeModal === 'publish' && this.publishOrigin === 'presets') {
      this.openModal('presets');
      return;
    }
    this.closeModal();
  }

  // =========================================================================
  // 1. CLOUD PRESETS BROWSER MODAL
  // =========================================================================

  buildPresetsModal() {
    const modal = document.createElement('div');
    modal.className = 'menu-modal presets-modal';

    const header = document.createElement('div');
    header.className = 'menu-modal-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'modal-title-group';
    titleWrap.innerHTML = `
      <h2 class="menu-modal-title">🗺️ Presets</h2>
      <span class="owner-status-badge hidden" id="presets-owner-badge">👑 OWNER / SUPER ADMIN</span>
    `;

    const headerActions = document.createElement('div');
    headerActions.className = 'preset-header-actions';

    const openPublishBtn = document.createElement('button');
    openPublishBtn.type = 'button';
    openPublishBtn.className = 'preset-publish-trigger-btn';
    openPublishBtn.textContent = '+ Publish Current Map';
    openPublishBtn.addEventListener('click', () => {
      if (this.audio) this.audio.playUIClick();
      this.publishOrigin = 'presets';
      this.openModal('publish');
    });

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'menu-modal-icon-btn';
    refreshBtn.title = 'Refresh cloud presets';
    refreshBtn.textContent = '↻';
    refreshBtn.addEventListener('click', () => {
      if (this.audio) this.audio.playUIClick();
      this.refreshCloudPresets();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'menu-modal-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.closeModal());

    headerActions.appendChild(openPublishBtn);
    headerActions.appendChild(refreshBtn);
    headerActions.appendChild(closeBtn);
    header.appendChild(titleWrap);
    header.appendChild(headerActions);

    const body = document.createElement('div');
    body.className = 'menu-modal-body';

    // Filter Tabs + Search + Grid Size Filter Toolbar
    const toolbar = document.createElement('div');
    toolbar.className = 'preset-toolbar';
    toolbar.innerHTML = `
      <div class="preset-tabs-row" role="tablist">
        <button type="button" class="preset-tab-btn active" data-tab="all">All</button>
        <button type="button" class="preset-tab-btn" data-tab="official">★ Official</button>
        <button type="button" class="preset-tab-btn" data-tab="community">Community</button>
        <button type="button" class="preset-tab-btn" data-tab="mine">My Maps</button>
      </div>
      <div class="preset-filter-row">
        <input
          type="search"
          class="cyber-input preset-search-input"
          id="preset-search-input"
          placeholder="🔍 Search by map title or author..."
          autocomplete="off"
        />
        <div class="preset-size-pills" id="preset-size-pills">
          <button type="button" class="preset-size-btn active" data-size="0">All</button>
          <button type="button" class="preset-size-btn" data-size="6">6×6</button>
          <button type="button" class="preset-size-btn" data-size="12">12×12</button>
          <button type="button" class="preset-size-btn" data-size="24">24×24</button>
          <button type="button" class="preset-size-btn" data-size="32">32×32</button>
        </div>
      </div>
    `;

    this.presetsFeedbackEl = document.createElement('div');
    this.presetsFeedbackEl.className = 'modal-status-msg hidden';

    this.presetsGridEl = document.createElement('div');
    this.presetsGridEl.className = 'preset-grid';

    body.appendChild(toolbar);
    body.appendChild(this.presetsFeedbackEl);
    body.appendChild(this.presetsGridEl);

    modal.appendChild(header);
    modal.appendChild(body);

    // Wire Category Tabs
    toolbar.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.audio) this.audio.playUIClick();
        this.presetTab = btn.dataset.tab;
        toolbar.querySelectorAll('[data-tab]').forEach((b) => {
          b.classList.toggle('active', b.dataset.tab === this.presetTab);
        });
        this.renderPresetCards();
      });
    });

    // Wire Search Input
    const searchInput = toolbar.querySelector('#preset-search-input');
    searchInput.addEventListener('input', () => {
      this.presetSearchQuery = searchInput.value.trim().toLowerCase();
      this.renderPresetCards();
    });

    // Wire Grid Size Filter Pills
    toolbar.querySelectorAll('[data-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.audio) this.audio.playUIClick();
        this.presetGridFilter = parseInt(btn.dataset.size, 10) || 0;
        toolbar.querySelectorAll('[data-size]').forEach((b) => {
          b.classList.toggle('active', parseInt(b.dataset.size, 10) === this.presetGridFilter);
        });
        this.renderPresetCards();
      });
    });

    this.renderPresetCards();
    return modal;
  }

  setPresetsFeedback(text, kind = 'info') {
    if (!this.presetsFeedbackEl) return;
    if (!text) {
      this.presetsFeedbackEl.textContent = '';
      this.presetsFeedbackEl.className = 'modal-status-msg hidden';
      return;
    }
    this.presetsFeedbackEl.textContent = text;
    this.presetsFeedbackEl.className = `modal-status-msg ${kind}`;
  }

  async refreshCloudPresets() {
    this.isLoadingPresets = true;
    this.renderPresetCards();

    const { presets, error } = await fetchCloudPresets();
    this.isLoadingPresets = false;
    this.presetsError = error || null;
    if (!error) {
      this.cloudPresets = presets;
      this.setPresetsFeedback('');
    } else {
      this.setPresetsFeedback(error, 'error');
    }
    this.renderPresetCards();
  }

  getFilteredPresets() {
    const builtIns = getBuiltInPresets();
    const currentUserId = this.authState && this.authState.currentUser ? this.authState.currentUser.id : null;

    const officialCloud = this.cloudPresets.filter((p) => Boolean(p.is_official));
    const communityCloud = this.cloudPresets.filter((p) => !p.is_official);

    let combined = [];
    if (this.presetTab === 'official') {
      combined = [...officialCloud, ...builtIns];
    } else if (this.presetTab === 'community') {
      combined = [...communityCloud];
    } else if (this.presetTab === 'mine') {
      combined = currentUserId
        ? this.cloudPresets.filter((p) => p.user_id === currentUserId)
        : [];
    } else {
      // 'all': Official cloud showcase maps first, then 4 Built-in Plain Grids, then Community maps newest-first
      combined = [...officialCloud, ...builtIns, ...communityCloud];
    }

    if (this.presetGridFilter > 0) {
      combined = combined.filter((p) => Number(p.grid_size || p.gridSize) === this.presetGridFilter);
    }

    if (this.presetSearchQuery) {
      const q = this.presetSearchQuery;
      combined = combined.filter((p) => {
        const title = String(p.title || p.name || '').toLowerCase();
        const author = String(p.author_name || '').toLowerCase();
        const desc = String(p.description || '').toLowerCase();
        return title.includes(q) || author.includes(q) || desc.includes(q);
      });
    }

    return combined;
  }

  formatPresetDate(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch (_) {
      return '';
    }
  }

  renderPresetCards() {
    if (!this.presetsGridEl) return;
    this.presetsGridEl.innerHTML = '';

    const items = this.getFilteredPresets();
    const isOwner = Boolean(this.authState && this.authState.isOwner);
    const currentUserId = this.authState && this.authState.currentUser ? this.authState.currentUser.id : null;

    if (this.isLoadingPresets && items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'preset-empty-state';
      empty.textContent = 'Loading cloud presets...';
      this.presetsGridEl.appendChild(empty);
      return;
    }

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'preset-empty-state';
      if (this.presetTab === 'mine') {
        empty.textContent = 'You haven’t published any maps yet. Build a scenario and click "+ Publish Current Map"!';
      } else if (this.presetTab === 'community') {
        empty.textContent = 'No community maps match this filter yet. Be the first to publish one!';
      } else {
        empty.textContent = 'No presets match your search or grid filter.';
      }
      this.presetsGridEl.appendChild(empty);
      return;
    }

    items.forEach((preset) => {
      const card = document.createElement('div');
      card.className = `preset-card${preset.is_official && !preset.isBuiltIn ? ' official-card' : ''}`;

      // 1. Top Row: Title + Badges
      const topRow = document.createElement('div');
      topRow.className = 'preset-card-top';

      const nameEl = document.createElement('span');
      nameEl.className = 'preset-card-name';
      nameEl.textContent = preset.title || preset.name || 'Untitled Map';

      const badgeRow = document.createElement('div');
      badgeRow.className = 'preset-card-badges';

      if (preset.is_official) {
        const offBadge = document.createElement('span');
        offBadge.className = 'preset-badge official';
        offBadge.textContent = preset.isBuiltIn ? 'STARTER' : '★ OFFICIAL';
        badgeRow.appendChild(offBadge);
      }

      const gSize = Number(preset.grid_size || preset.gridSize || 12);
      const sizeBadge = document.createElement('span');
      sizeBadge.className = 'preset-badge cyan';
      sizeBadge.textContent = `${gSize}×${gSize}`;
      badgeRow.appendChild(sizeBadge);

      topRow.appendChild(nameEl);
      topRow.appendChild(badgeRow);

      // 2. Author & Object Count Meta Line
      const metaRow = document.createElement('div');
      metaRow.className = 'preset-card-meta';
      const author = preset.author_name || 'Anonymous Survivor';
      const objArr = preset.map_data && Array.isArray(preset.map_data.objects) ? preset.map_data.objects : [];
      const hasSculpt = Boolean(preset.map_data && Array.isArray(preset.map_data.heights) && preset.map_data.heights.length > 0);
      const dateStr = !preset.isBuiltIn ? this.formatPresetDate(preset.created_at) : '';

      const metaParts = [`by ${author}`];
      if (!preset.isBuiltIn) {
        metaParts.push(`${objArr.length} obj${objArr.length === 1 ? '' : 's'}`);
        if (hasSculpt) metaParts.push('hills');
        if (dateStr) metaParts.push(dateStr);
      } else {
        metaParts.push('flat sandbox');
      }
      metaRow.textContent = metaParts.join(' • ');

      // 3. Description
      const descEl = document.createElement('p');
      descEl.className = 'preset-card-desc';
      descEl.textContent = preset.description || 'Custom wildland fire scenario.';

      // 4. Card Footer: Load Button + Owner / Creator Moderation Actions
      const footer = document.createElement('div');
      footer.className = 'preset-card-footer';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'preset-action-btn load';
      loadBtn.textContent = '▶ Load Map';
      loadBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handleLoadPreset(preset);
      });
      footer.appendChild(loadBtn);

      const canDelete = !preset.isBuiltIn && (isOwner || Boolean(currentUserId && preset.user_id === currentUserId));

      if (!preset.isBuiltIn && isOwner) {
        const toggleOffBtn = document.createElement('button');
        toggleOffBtn.type = 'button';
        toggleOffBtn.className = `preset-action-btn official-toggle${preset.is_official ? ' is-official' : ''}`;
        toggleOffBtn.title = preset.is_official ? 'Demote to Community' : 'Promote to Official Showcase';
        toggleOffBtn.textContent = preset.is_official ? '★ Unmark Official' : '☆ Make Official';
        toggleOffBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (this.audio) this.audio.playUIClick();
          toggleOffBtn.disabled = true;
          const { preset: updated, error } = await toggleCloudPresetOfficial(preset.id, !preset.is_official);
          if (error) {
            this.setPresetsFeedback(error, 'error');
            toggleOffBtn.disabled = false;
            return;
          }
          if (updated) {
            const idx = this.cloudPresets.findIndex((p) => p.id === preset.id);
            if (idx !== -1) this.cloudPresets[idx] = updated;
          }
          this.setPresetsFeedback('');
          this.renderPresetCards();
        });
        footer.appendChild(toggleOffBtn);
      }

      if (canDelete) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        const isConfirming = this.pendingDeleteConfirmId === preset.id;
        delBtn.className = `preset-action-btn delete${isConfirming ? ' confirming' : ''}`;
        delBtn.textContent = isConfirming ? 'Confirm?' : '🗑️ Delete';
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (this.audio) this.audio.playUIClick();

          if (this.pendingDeleteConfirmId !== preset.id) {
            this.pendingDeleteConfirmId = preset.id;
            if (this.pendingDeleteTimer) clearTimeout(this.pendingDeleteTimer);
            this.pendingDeleteTimer = setTimeout(() => {
              this.pendingDeleteConfirmId = null;
              this.renderPresetCards();
            }, 3200);
            this.renderPresetCards();
            return;
          }

          if (this.pendingDeleteTimer) {
            clearTimeout(this.pendingDeleteTimer);
            this.pendingDeleteTimer = null;
          }
          this.pendingDeleteConfirmId = null;
          delBtn.disabled = true;
          delBtn.textContent = '...';

          const { ok, error } = await deleteCloudPreset(preset.id);
          if (!ok) {
            this.setPresetsFeedback(error || 'Failed to delete preset.', 'error');
            this.renderPresetCards();
            return;
          }
          this.cloudPresets = this.cloudPresets.filter((p) => p.id !== preset.id);
          this.showcaseQueue = this.showcaseQueue.filter((p) => p && p.id !== preset.id);
          this.setPresetsFeedback('Preset deleted.', 'success');
          this.renderPresetCards();
        });
        footer.appendChild(delBtn);
      }

      card.addEventListener('click', () => {
        this.handleLoadPreset(preset);
      });

      card.appendChild(topRow);
      card.appendChild(metaRow);
      card.appendChild(descEl);
      card.appendChild(footer);
      this.presetsGridEl.appendChild(card);
    });
  }

  handleLoadPreset(preset) {
    if (this.audio) this.audio.playUIClick();
    this.isShowcaseCycling = false;
    this.showcaseTransition = null;
    if (this.showcaseVeilEl) this.showcaseVeilEl.style.opacity = '0';
    this.savedSandboxSnapshot = null;
    this.clearSavedDraftStorage();

    applyPresetRecord(preset, {
      applyGridSize: (sz, opts) => this.applyGridSize(sz, opts),
      sculpter: this.sculpter,
      objectManager: this.objectManager,
      fireSim: this.fireSim,
      ui: this.ui
    });
    this.closeModal();
    this.closeAndPlay({ reframeCamera: true });
  }

  // =========================================================================
  // 2. PUBLISH / SAVE PRESET MODAL
  // =========================================================================

  buildPublishModal() {
    const modal = document.createElement('div');
    modal.className = 'menu-modal publish-modal';

    const header = document.createElement('div');
    header.className = 'menu-modal-header';
    header.innerHTML = `<h2 class="menu-modal-title">☁️ Publish Preset</h2>`;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'menu-modal-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.handleDismissActiveModal());
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'menu-modal-body';

    const form = document.createElement('form');
    form.className = 'publish-form';
    form.innerHTML = `
      <div class="publish-snapshot-pill" id="publish-snapshot-pill">12×12 Grid • 0 Placed Objects</div>

      <div class="publish-form-field">
        <label for="pub-title-input">Map Title</label>
        <input
          type="text"
          id="pub-title-input"
          class="cyber-input"
          maxlength="80"
          placeholder="e.g., Canyon Rim Cabin Defense"
          required
        />
      </div>

      <div class="publish-form-field">
        <label for="pub-author-input">Author Name</label>
        <input
          type="text"
          id="pub-author-input"
          class="cyber-input"
          maxlength="48"
          placeholder="Anonymous Survivor"
          value="Anonymous Survivor"
        />
      </div>

      <div class="publish-form-field">
        <label for="pub-desc-input">Description</label>
        <textarea
          id="pub-desc-input"
          class="cyber-textarea"
          rows="3"
          maxlength="280"
          placeholder="Describe terrain features, wind hazards, or firefighting goals..."
        ></textarea>
      </div>

      <label class="owner-official-toggle hidden" id="pub-official-row">
        <input type="checkbox" id="pub-official-checkbox" />
        <span>★ Official Showcase Map (Pin to Official section)</span>
      </label>

      <div class="modal-status-msg hidden" id="pub-status-msg"></div>

      <div class="publish-form-actions">
        <button type="button" class="preset-action-btn cancel" id="pub-cancel-btn">Cancel</button>
        <button type="submit" class="menu-btn primary publish-submit-btn" id="pub-submit-btn">☁️ Publish to Cloud</button>
      </div>
    `;

    body.appendChild(form);
    modal.appendChild(header);
    modal.appendChild(body);

    this.pubSnapshotPill = form.querySelector('#publish-snapshot-pill');
    this.pubTitleInput = form.querySelector('#pub-title-input');
    this.pubAuthorInput = form.querySelector('#pub-author-input');
    this.pubDescInput = form.querySelector('#pub-desc-input');
    this.pubOfficialRow = form.querySelector('#pub-official-row');
    this.pubOfficialCheckbox = form.querySelector('#pub-official-checkbox');
    this.pubStatusMsg = form.querySelector('#pub-status-msg');
    this.pubSubmitBtn = form.querySelector('#pub-submit-btn');

    form.querySelector('#pub-cancel-btn').addEventListener('click', () => {
      if (this.audio) this.audio.playUIClick();
      this.handleDismissActiveModal();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (this.audio) this.audio.playUIClick();
      await this.submitPublishForm();
    });

    return modal;
  }

  preparePublishModal() {
    const { gridSize, mapData } = this.captureUserSandboxMap();

    const objCount = mapData.objects.length;
    const terrainLabel = mapData.heights ? 'Sculpted Hills' : 'Flat Terrain';
    if (this.pubSnapshotPill) {
      this.pubSnapshotPill.textContent = `${gridSize}×${gridSize} Grid • ${objCount} Placed Object${objCount === 1 ? '' : 's'} • ${terrainLabel}`;
    }

    if (this.pubAuthorInput && !this.pubAuthorInput.value.trim()) {
      this.pubAuthorInput.value = this.getSavedAuthorName();
    } else if (this.pubAuthorInput && this.pubAuthorInput.value === 'Anonymous Survivor') {
      this.pubAuthorInput.value = this.getSavedAuthorName();
    }

    if (this.pubStatusMsg) {
      this.pubStatusMsg.textContent = '';
      this.pubStatusMsg.className = 'modal-status-msg hidden';
    }

    this.syncOwnerUI();
  }

  async submitPublishForm() {
    if (!this.pubSubmitBtn) return;

    const title = this.pubTitleInput ? this.pubTitleInput.value : '';
    const authorName = this.pubAuthorInput ? this.pubAuthorInput.value : 'Anonymous Survivor';
    const description = this.pubDescInput ? this.pubDescInput.value : '';
    const isOfficial = Boolean(
      this.authState &&
      this.authState.isOwner &&
      this.pubOfficialCheckbox &&
      this.pubOfficialCheckbox.checked
    );

    const { gridSize, mapData } = this.captureUserSandboxMap();

    this.pubSubmitBtn.disabled = true;
    this.pubSubmitBtn.textContent = 'Publishing...';
    if (this.pubStatusMsg) {
      this.pubStatusMsg.textContent = '';
      this.pubStatusMsg.className = 'modal-status-msg hidden';
    }

    const { preset, error } = await publishCloudPreset({
      title,
      description,
      authorName,
      isOfficial,
      gridSize,
      mapData
    });

    this.pubSubmitBtn.disabled = false;
    this.pubSubmitBtn.textContent = '☁️ Publish to Cloud';

    if (error || !preset) {
      if (this.pubStatusMsg) {
        this.pubStatusMsg.textContent = error || 'Failed to publish preset.';
        this.pubStatusMsg.className = 'modal-status-msg error';
      }
      return;
    }

    // Prepend new preset locally & reset title/description
    this.cloudPresets = [preset, ...this.cloudPresets.filter((p) => p.id !== preset.id)];
    if (this.pubTitleInput) this.pubTitleInput.value = '';
    if (this.pubDescInput) this.pubDescInput.value = '';
    if (this.pubOfficialCheckbox) this.pubOfficialCheckbox.checked = false;

    if (this.publishOrigin === 'sandbox') {
      if (this.pubStatusMsg) {
        this.pubStatusMsg.textContent = `Published "${preset.title}" to the Cloud Preset Library!`;
        this.pubStatusMsg.className = 'modal-status-msg success';
      }
      setTimeout(() => {
        if (this.activeModal === 'publish') {
          this.closeAndPlay({ reframeCamera: false });
        }
      }, 900);
    } else {
      this.presetTab = preset.is_official ? 'official' : 'all';
      const m = this.modals && this.modals.presets;
      if (m) {
        m.querySelectorAll('[data-tab]').forEach((b) => {
          b.classList.toggle('active', b.dataset.tab === this.presetTab);
        });
      }
      this.setPresetsFeedback(`Published "${preset.title}"!`, 'success');
      this.openModal('presets');
    }
  }

  /**
   * Called directly from the top-center Sandbox HUD "☁️ Publish" button
   */
  openPublishFromSandbox() {
    this.publishOrigin = 'sandbox';
    this.isOpen = true;
    document.body.classList.add('menu-open');
    this.overlay.classList.remove('hidden');
    if (this.fireSim) {
      this.fireSim.setRunning(false, 'manual');
    }
    if (this.controls) {
      this.controls.enabled = false;
    }
    this.openModal('publish');
  }

  // =========================================================================
  // 3. INSTRUCTIONS GUIDE MODAL
  // =========================================================================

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
        <h3>🏗️ Build Mode, Cloud Presets &amp; Control Mode</h3>
        <ul>
          <li><strong>Build Mode:</strong> Place trees, brush, logs, slash piles, log piles, wildflowers, rock walls, boulders, ponds, houses, cabins, propane tanks, campfires, and helipads. Press <strong>R</strong> to rotate before placing; right-click any cell to delete.</li>
          <li><strong>Cloud Presets:</strong> Click <strong>☁️ Publish</strong> in the top HUD bar to share your terrain &amp; layout to the Cloud Preset Library, or browse Official &amp; Community maps in <strong>🗺️ Presets</strong>.</li>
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

  // =========================================================================
  // 4. SETTINGS & SUPER ADMIN (OWNER) ACCESS MODAL
  // =========================================================================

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

    // 5. Discrete Collapsible Super Admin / Owner Access Section
    const ownerGroup = document.createElement('div');
    ownerGroup.className = 'settings-group owner-access-section';
    ownerGroup.innerHTML = `
      <div class="owner-access-header">
        <div class="owner-access-title-wrap">
          <span class="owner-access-label">🔐 Owner Access</span>
          <span class="owner-status-badge hidden" id="settings-owner-badge">👑 OWNER / SUPER ADMIN</span>
        </div>
        <button type="button" class="owner-access-toggle-btn" id="owner-expand-btn">Sign In ▾</button>
      </div>

      <div class="owner-signed-in-view hidden" id="owner-signed-in-view">
        <div class="owner-account-meta" id="owner-account-email">Authenticated Owner</div>
        <button type="button" class="preset-action-btn delete" id="owner-signout-btn">Sign Out to Guest</button>
      </div>

      <form class="owner-login-form hidden" id="owner-login-form">
        <input
          type="email"
          id="owner-email-input"
          class="cyber-input"
          placeholder="Owner Email"
          autocomplete="username"
        />
        <input
          type="password"
          id="owner-password-input"
          class="cyber-input"
          placeholder="Password"
          autocomplete="current-password"
        />
        <div class="modal-status-msg hidden" id="owner-auth-msg"></div>
        <button type="submit" class="preset-publish-trigger-btn owner-signin-submit" id="owner-signin-btn">
          Authenticate Owner
        </button>
      </form>
    `;

    body.appendChild(gridGroup);
    body.appendChild(volGroup);
    body.appendChild(vfxGroup);
    body.appendChild(unitsGroup);
    body.appendChild(ownerGroup);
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

    // Bind Owner Access Controls
    this.ownerExpandBtn = ownerGroup.querySelector('#owner-expand-btn');
    this.ownerSignedInView = ownerGroup.querySelector('#owner-signed-in-view');
    this.ownerAccountEmailEl = ownerGroup.querySelector('#owner-account-email');
    this.ownerSignoutBtn = ownerGroup.querySelector('#owner-signout-btn');
    this.ownerLoginForm = ownerGroup.querySelector('#owner-login-form');
    this.ownerEmailInput = ownerGroup.querySelector('#owner-email-input');
    this.ownerPasswordInput = ownerGroup.querySelector('#owner-password-input');
    this.ownerAuthMsg = ownerGroup.querySelector('#owner-auth-msg');
    this.ownerSigninBtn = ownerGroup.querySelector('#owner-signin-btn');

    this.ownerExpandBtn.addEventListener('click', () => {
      if (this.audio) this.audio.playUIClick();
      this.isOwnerPanelExpanded = !this.isOwnerPanelExpanded;
      this.syncOwnerUI();
    });

    this.ownerLoginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (this.audio) this.audio.playUIClick();

      this.ownerSigninBtn.disabled = true;
      this.ownerSigninBtn.textContent = 'Signing in...';
      this.ownerAuthMsg.className = 'modal-status-msg hidden';

      const res = await signInAsOwner(
        this.ownerEmailInput.value,
        this.ownerPasswordInput.value
      );

      this.ownerSigninBtn.disabled = false;
      this.ownerSigninBtn.textContent = 'Authenticate Owner';

      if (!res.ok) {
        this.ownerAuthMsg.textContent = res.error || 'Owner login failed.';
        this.ownerAuthMsg.className = 'modal-status-msg error';
        return;
      }

      this.ownerPasswordInput.value = '';
      if (!res.isOwner) {
        this.ownerAuthMsg.textContent = 'Signed in, though this account does not have role="owner" in public.user_roles.';
        this.ownerAuthMsg.className = 'modal-status-msg info';
      } else {
        this.ownerAuthMsg.textContent = '';
        this.ownerAuthMsg.className = 'modal-status-msg hidden';
        this.isOwnerPanelExpanded = false;
      }
      this.syncOwnerUI();
      this.refreshCloudPresets();
    });

    this.ownerSignoutBtn.addEventListener('click', async () => {
      if (this.audio) this.audio.playUIClick();
      this.ownerSignoutBtn.disabled = true;
      this.ownerSignoutBtn.textContent = 'Signing out...';
      await signOutToGuest();
      this.ownerSignoutBtn.disabled = false;
      this.ownerSignoutBtn.textContent = 'Sign Out to Guest';
      this.isOwnerPanelExpanded = false;
      this.syncOwnerUI();
      this.renderPresetCards();
    });

    return modal;
  }

  syncOwnerUI() {
    const isOwner = Boolean(this.authState && this.authState.isOwner);
    const hasEmailAccount = Boolean(
      this.authState &&
      this.authState.currentUser &&
      !this.authState.isAnonymous &&
      this.authState.email
    );

    // Toggle exclusive royal-gold Owner theme & subtitle flex strictly when role === 'owner'
    document.body.classList.toggle('owner-theme', isOwner);
    if (this.subtitleEl) {
      this.subtitleEl.textContent = isOwner ? OWNER_SUBTITLE_TEXT : DEFAULT_SUBTITLE_TEXT;
    }

    const topBadge = this.shell && this.shell.querySelector('#menu-top-owner-badge');
    const presetsBadge = this.modals && this.modals.presets && this.modals.presets.querySelector('#presets-owner-badge');
    const settingsBadge = this.modals && this.modals.settings && this.modals.settings.querySelector('#settings-owner-badge');

    [topBadge, presetsBadge, settingsBadge].forEach((el) => {
      if (el) el.classList.toggle('hidden', !isOwner);
    });

    if (this.pubOfficialRow) {
      this.pubOfficialRow.classList.toggle('hidden', !isOwner);
      if (!isOwner && this.pubOfficialCheckbox) {
        this.pubOfficialCheckbox.checked = false;
      }
    }

    if (this.ownerSignedInView && this.ownerLoginForm && this.ownerExpandBtn) {
      if (hasEmailAccount || isOwner) {
        this.ownerExpandBtn.classList.add('hidden');
        this.ownerLoginForm.classList.add('hidden');
        this.ownerSignedInView.classList.remove('hidden');
        const emailLabel = (this.authState && this.authState.email) || 'Authenticated Account';
        this.ownerAccountEmailEl.textContent = isOwner
          ? `Signed in as ${emailLabel} (Super Admin)`
          : `Signed in as ${emailLabel} (Standard Role)`;
      } else {
        this.ownerSignedInView.classList.add('hidden');
        this.ownerExpandBtn.classList.remove('hidden');
        this.ownerExpandBtn.textContent = this.isOwnerPanelExpanded ? 'Hide ▴' : 'Sign In ▾';
        this.ownerLoginForm.classList.toggle('hidden', !this.isOwnerPanelExpanded);
      }
    }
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

    this.syncOwnerUI();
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
    if (name === 'settings') {
      this.syncSettingsUI();
    } else if (name === 'presets') {
      this.refreshCloudPresets();
    } else if (name === 'publish') {
      this.preparePublishModal();
    }
  }

  closeModal() {
    this.activeModal = null;
    this.shell.classList.remove('submodal-active');
    this.overlay.classList.remove('submodal-open');
    Object.values(this.modals).forEach((el) => el.classList.remove('open'));
  }

  open({ initial = false } = {}) {
    this.isOpen = true;
    this.publishOrigin = 'presets';
    this.closeModal();
    document.body.classList.add('menu-open');
    this.overlay.classList.remove('hidden');

    if (this.fireSim && !initial) {
      this.fireSim.setRunning(false, 'manual');
    }
    if (this.controls) {
      this.controls.enabled = false;
    }

    // Arm 60-second idle auto-save timer if the player has an active sandbox map in progress
    this.menuIdleElapsed = 0;
    this.showcaseHoldElapsed = 0;
    if (!this.isShowcaseCycling) {
      this.hasActiveProjectOnMenuOpen = this.hasActiveSandboxProject();
      this.showcaseGridSize = this.settings.gridSize;
      this.showcaseRadiusCurrent = Math.max(9.5, this.showcaseGridSize * 1.18);
      this.showcaseHeightCurrent = Math.max(6.2, this.showcaseGridSize * 0.68);
    }
  }

  closeAndPlay({ reframeCamera = true } = {}) {
    this.isOpen = false;
    this.showcaseTransition = null;
    if (this.showcaseVeilEl) {
      this.showcaseVeilEl.style.opacity = '0';
    }
    this.closeModal();
    this.overlay.classList.add('hidden');
    document.body.classList.remove('menu-open');

    // Unlock Web Audio on Play click
    if (this.audio && typeof this.audio.ensureContexts === 'function') {
      this.audio.ensureContexts();
    }

    // Frame camera cleanly for the selected grid size (or keep current camera if returning from HUD Publish)
    if (this.camera && this.controls) {
      if (reframeCamera) {
        const dist = Math.max(8, this.settings.gridSize * 1.0);
        this.camera.position.set(dist, dist * 0.95, dist);
        this.controls.target.set(0, 0, 0);
      }
      this.controls.enabled = true;
      this.controls.update();
    }
  }

  // ---- Rising Background Ember / Golden Spark Canvas ----
  initEmberParticles() {
    this.embers = [];
    for (let i = 0; i < 52; i++) {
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

    const isOwner = Boolean(this.authState && this.authState.isOwner);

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
      if (isOwner) {
        // Exclusive shimmering golden sparks (#FFE87C / #FFD700 / #FFA500) for Super Admin Owner
        grad.addColorStop(0, `rgba(255, 232, 124, ${Math.min(1, a * 1.15)})`);
        grad.addColorStop(0.38, `rgba(255, 215, 0, ${a * 0.85})`);
        grad.addColorStop(0.72, `rgba(255, 165, 0, ${a * 0.45})`);
        grad.addColorStop(1, 'rgba(212, 175, 55, 0)');
      } else {
        // Standard red/orange fire embers for regular visitors & non-owner users
        grad.addColorStop(0, `rgba(255, 195, 110, ${a})`);
        grad.addColorStop(0.45, `rgba(249, 65, 22, ${a * 0.72})`);
        grad.addColorStop(1, 'rgba(220, 38, 38, 0)');
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, e.r * 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * Per-frame update called from main render loop:
   * - Continuously orbits camera 360° around the active project or shuffled cloud showcase
   * - Runs the 60s idle auto-save timer and smooth preset crossfades
   */
  update(dt) {
    if (!this.isOpen) return;

    this.stepEmbers(dt);

    if (this.activeModal === 'publish' && this.publishOrigin === 'sandbox') {
      return;
    }

    this.stepShowcaseState(dt);

    if (this.camera) {
      // Smooth continuous 360° orbit around the showcase grid
      this.showcaseAnglePhase = (this.showcaseAnglePhase + dt * 0.22) % (Math.PI * 2);
      const angle = this.showcaseAnglePhase;

      const activeGrid = this.isShowcaseCycling ? this.showcaseGridSize : this.settings.gridSize;
      const targetRadius = Math.max(9.5, activeGrid * 1.18);
      const targetHeight = Math.max(6.2, activeGrid * 0.68);
      const camLerp = 1 - Math.exp(-3.2 * dt);

      this.showcaseRadiusCurrent += (targetRadius - this.showcaseRadiusCurrent) * camLerp;
      this.showcaseHeightCurrent += (targetHeight - this.showcaseHeightCurrent) * camLerp;

      this.camera.position.set(
        Math.sin(angle) * this.showcaseRadiusCurrent,
        this.showcaseHeightCurrent,
        Math.cos(angle) * this.showcaseRadiusCurrent
      );
      this.camera.lookAt(0, 0, 0);
    }
  }
}

export function initMainMenu(options) {
  return new MainMenu(options);
}
