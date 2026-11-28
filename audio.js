/**
 * audio.js - Modular Web Audio API Sound Manager for Wildfire Simulation
 *
 * Manages:
 * - Separate Simulation AudioContext (simCtx) so Pausing suspends ALL looping AND mid-flight one-shot
 *   simulation audio with sample-accurate freeze/resume, while UI/build/sculpt clicks stay responsive on uiCtx.
 * - Dynamic ambient & state-driven loops (fire crackle/roar, wind ambience, helicopter rotors, pond boiling)
 * - Contextual one-shot sound effects with subtle pitch/volume randomization & anti-clipping cooldowns
 * - Master volume calibrated at 0.95 (-5% ceiling) for comfortable headroom during loud firestorms
 * - Automatic browser autoplay unlock on first user interaction & HUD mute/unmute toggle button
 */

const MASTER_VOLUME = 0.95; // 5% lower master audio ceiling for comfortable listening

const SOUND_PATHS = {
  fire_crackle: './assets/sounds/fire_crackle.wav',
  helicopter_rotor: './assets/sounds/helicopter_rotor.wav',
  water_scoop: './assets/sounds/water_scoop.wav',
  wind_ambience: './assets/sounds/wind_ambience.wav',
  water_drop_hiss: './assets/sounds/water_drop_hiss.wav',
  pond_boil: './assets/sounds/pond_boil.wav',
  propane_explosion: './assets/sounds/propane_explosion.wav',
  ignition_whoosh: './assets/sounds/ignition_whoosh.wav',
  structure_collapse: './assets/sounds/structure_collapse.wav',
  terrain_sculpt: './assets/sounds/terrain_sculpt.wav',
  build_place: './assets/sounds/build_place.wav',
  build_delete: './assets/sounds/build_delete.wav',
  ui_click: './assets/sounds/ui_click.wav'
};

const UI_SOUND_KEYS = new Set(['terrain_sculpt', 'build_place', 'build_delete', 'ui_click']);

export class AudioManager {
  constructor() {
    this.simCtx = null;
    this.simMasterGain = null;
    this.uiCtx = null;
    this.uiMasterGain = null;

    this.isUnlocked = false;
    this.isMuted = false;
    this.isSimPaused = true;

    // Independent volume multipliers (0.0 .. 1.0) controlled by Settings modal
    this.masterVolume = MASTER_VOLUME;
    this.sfxVolume = 1.0;
    this.windVolume = 1.0;

    this.rawArrayBuffers = new Map();
    this.simBuffers = new Map();
    this.uiBuffers = new Map();
    this.loops = new Map();          // key -> { source, gain, stopTimer }
    this.activeSimOneShots = new Set();
    this.lastPlayedAt = new Map();   // key -> performance.now()

    this.muteBtn = null;

    this.preloadAll();
    this.bindAutoplayUnlock();
    this.initHUDMuteButton();
    this.bindGlobalUIClicks();
  }

  /**
   * Pre-fetch all WAV files immediately so decoding is instant on first user gesture
   */
  preloadAll() {
    Object.entries(SOUND_PATHS).forEach(([key, url]) => {
      fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error(`Audio fetch failed (${res.status}): ${url}`);
          return res.arrayBuffer();
        })
        .then((arrBuf) => {
          this.rawArrayBuffers.set(key, arrBuf);
          this.decodeKey(key);
        })
        .catch(() => {
          // Silently ignore missing optional audio files so simulation never breaks
        });
    });
  }

  decodeKey(key) {
    const raw = this.rawArrayBuffers.get(key);
    if (!raw) return;

    const isUI = UI_SOUND_KEYS.has(key);
    const ctx = isUI ? this.uiCtx : this.simCtx;
    const map = isUI ? this.uiBuffers : this.simBuffers;
    if (!ctx || map.has(key)) return;

    const copy = raw.slice(0);
    ctx.decodeAudioData(copy).then(
      (decoded) => {
        map.set(key, decoded);
      },
      () => { }
    );
  }

  ensureContexts() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    const gainLevel = this.isMuted ? 0 : this.masterVolume;

    if (!this.uiCtx) {
      this.uiCtx = new AudioCtx();
      this.uiMasterGain = this.uiCtx.createGain();
      this.uiMasterGain.gain.value = gainLevel;
      this.uiMasterGain.connect(this.uiCtx.destination);
    }

    if (!this.simCtx) {
      this.simCtx = new AudioCtx();
      this.simMasterGain = this.simCtx.createGain();
      this.simMasterGain.gain.value = gainLevel;
      this.simMasterGain.connect(this.simCtx.destination);
      if (this.isSimPaused && this.simCtx.state === 'running') {
        this.simCtx.suspend().catch(() => { });
      }
    }

    for (const key of this.rawArrayBuffers.keys()) {
      this.decodeKey(key);
    }
    return true;
  }

  /**
   * Unlock Web Audio cleanly on the user's first pointer or keyboard interaction
   */
  bindAutoplayUnlock() {
    const unlock = () => {
      if (!this.ensureContexts()) return;

      const promises = [];
      if (this.uiCtx && this.uiCtx.state === 'suspended') {
        promises.push(this.uiCtx.resume().catch(() => { }));
      }
      if (!this.isSimPaused && this.simCtx && this.simCtx.state === 'suspended') {
        promises.push(this.simCtx.resume().catch(() => { }));
      }

      Promise.all(promises).then(() => {
        this.isUnlocked = true;
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      });
    };

    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
  }

  /**
   * Create a sleek, always-accessible Mute/Unmute toggle button in the HUD
   */
  initHUDMuteButton() {
    const btn = document.createElement('button');
    btn.id = 'audio-mute-btn';
    btn.type = 'button';
    btn.className = 'hud-audio-btn';
    btn.setAttribute('aria-label', 'Toggle Audio Mute');
    btn.title = 'Mute / Unmute Sound';
    this.muteBtn = btn;
    this.renderMuteButton();

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleMute();
      if (!this.isMuted) {
        this.playUIClick();
      }
    });

    document.body.appendChild(btn);
  }

  renderMuteButton() {
    if (!this.muteBtn) return;
    this.muteBtn.classList.toggle('muted', this.isMuted);
    this.muteBtn.setAttribute('aria-pressed', String(this.isMuted));
    this.muteBtn.innerHTML = this.isMuted
      ? `<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg><span>Muted</span>`
      : `<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg><span>Sound</span>`;
  }

  setMuted(muted) {
    this.isMuted = Boolean(muted);
    this.renderMuteButton();
    const targetGain = this.isMuted ? 0 : this.masterVolume;
    if (this.simMasterGain && this.simCtx) {
      this.simMasterGain.gain.setTargetAtTime(targetGain, this.simCtx.currentTime, 0.04);
    }
    if (this.uiMasterGain && this.uiCtx) {
      this.uiMasterGain.gain.setTargetAtTime(targetGain, this.uiCtx.currentTime, 0.04);
    }
  }

  setMasterVolume(vol) {
    this.masterVolume = Math.max(0, Math.min(1, Number(vol)));
    const targetGain = this.isMuted ? 0 : this.masterVolume;
    if (this.simMasterGain && this.simCtx) {
      this.simMasterGain.gain.setTargetAtTime(targetGain, this.simCtx.currentTime, 0.04);
    }
    if (this.uiMasterGain && this.uiCtx) {
      this.uiMasterGain.gain.setTargetAtTime(targetGain, this.uiCtx.currentTime, 0.04);
    }
  }

  setSFXVolume(vol) {
    this.sfxVolume = Math.max(0, Math.min(1, Number(vol)));
  }

  setWindVolume(vol) {
    this.windVolume = Math.max(0, Math.min(1, Number(vol)));
  }

  toggleMute() {
    this.ensureContexts();
    this.setMuted(!this.isMuted);
  }

  /**
   * Subtle UI click sound for HUD & sidebar buttons
   */
  bindGlobalUIClicks() {
    document.addEventListener('click', (e) => {
      const target = e.target && e.target.closest
        ? e.target.closest('#ui-panel button, .ui-mode-toggle, .sim-hud-btn')
        : null;
      if (target && target.id !== 'audio-mute-btn') {
        this.playUIClick();
      }
    }, true);
  }

  /**
   * Suspend or resume the dedicated Simulation AudioContext so ALL active simulation loops
   * and mid-flight simulation one-shots freeze on Pause and resume seamlessly on Play.
   */
  setSimPaused(paused) {
    const nextPaused = Boolean(paused);
    if (this.isSimPaused === nextPaused && this.simCtx) {
      // Ensure context state stays aligned even if resumed/suspended externally
      if (nextPaused && this.simCtx.state === 'running') {
        this.simCtx.suspend().catch(() => { });
      } else if (!nextPaused && this.isUnlocked && this.simCtx.state === 'suspended') {
        this.simCtx.resume().catch(() => { });
      }
      return;
    }

    this.isSimPaused = nextPaused;
    if (!this.simCtx) return;

    if (nextPaused) {
      if (this.simCtx.state === 'running') {
        this.simCtx.suspend().catch(() => { });
      }
    } else if (this.isUnlocked) {
      if (this.simCtx.state === 'suspended') {
        this.simCtx.resume().catch(() => { });
      }
    }
  }

  /**
   * Ensure a named looping AudioBufferSourceNode exists on simCtx and smoothly modulate gain & playbackRate
   */
  driveLoop(key, active, targetGain, targetRate = 1.0, fadeTau = 0.12) {
    if (!this.simCtx || !this.simMasterGain || this.simCtx.state !== 'running') return;

    const existing = this.loops.get(key);
    const now = this.simCtx.currentTime;

    if (!active || targetGain <= 0.002) {
      if (existing) {
        existing.gain.gain.setTargetAtTime(0, now, fadeTau);
        if (!existing.stopTimer) {
          existing.stopTimer = setTimeout(() => {
            const cur = this.loops.get(key);
            if (cur === existing && !this.isSimPaused) {
              try { cur.source.stop(); } catch (_) { }
              try { cur.source.disconnect(); cur.gain.disconnect(); } catch (_) { }
              this.loops.delete(key);
            }
          }, Math.round(fadeTau * 4500) + 120);
        }
      }
      return;
    }

    const buffer = this.simBuffers.get(key);
    if (!buffer) return;

    let loopEntry = existing;
    if (!loopEntry) {
      const source = this.simCtx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.playbackRate.value = targetRate;

      const gain = this.simCtx.createGain();
      gain.gain.setValueAtTime(0.0001, now);

      source.connect(gain);
      gain.connect(this.simMasterGain);
      source.start(now);

      loopEntry = { source, gain, stopTimer: null };
      this.loops.set(key, loopEntry);
    } else if (loopEntry.stopTimer) {
      clearTimeout(loopEntry.stopTimer);
      loopEntry.stopTimer = null;
    }

    loopEntry.gain.gain.setTargetAtTime(targetGain, now, fadeTau);
    loopEntry.source.playbackRate.setTargetAtTime(targetRate, now, 0.14);
  }

  /**
   * Per-frame update called from FireSimulation.update()
   * Suspends all simulation audio when Paused; smoothly scales dynamic loops when Playing.
   */
  update(isPlaying, state = {}) {
    if (!isPlaying) {
      this.setSimPaused(true);
      return;
    }

    this.setSimPaused(false);
    if (!this.simCtx || this.simCtx.state !== 'running') return;

    // 1. Fire Crackle / Roar (scales smoothly with active burning cells * sfxVolume)
    const burningCount = state.burningCount || 0;
    const fireNorm = Math.min(1, burningCount / 14);
    const fireGain = burningCount > 0 ? (0.14 + Math.pow(fireNorm, 0.7) * 0.62) * this.sfxVolume : 0;
    const fireRate = 0.94 + fireNorm * 0.14;
    this.driveLoop('fire_crackle', burningCount > 0 && this.sfxVolume > 0.005, fireGain, fireRate, 0.15);

    // 2. Wind Ambience (scales with windSpeed 2..50 km/h * windVolume)
    const windSpeed = typeof state.windSpeed === 'number' ? state.windSpeed : 26;
    const windNorm = Math.max(0, Math.min(1, (windSpeed - 2) / 48));
    const windGain = (0.04 + Math.pow(windNorm, 1.35) * 0.34) * this.windVolume;
    const windRate = 0.85 + windNorm * 0.35;
    this.driveLoop('wind_ambience', windGain > 0.005, windGain, windRate, 0.22);

    // 3. Helicopter Rotor (loops while any helicopter is active/airborne/spooling, scales pitch with speed & spool)
    const activeHelis = state.activeHeliCount || 0;
    const maxRotorSpeed = state.maxRotorSpeed || 0;
    const maxHeliSpeed = state.maxHeliSpeed || 0;
    const heliActive = activeHelis > 0 && maxRotorSpeed > 0.02 && this.sfxVolume > 0.005;
    const heliCountBoost = Math.min(1.4, 1 + Math.max(0, activeHelis - 1) * 0.22);
    const heliGain = heliActive ? Math.min(0.52, (0.14 + maxRotorSpeed * 0.28) * heliCountBoost) * this.sfxVolume : 0;
    const speedNorm = Math.min(1, maxHeliSpeed / 3.8);
    const heliRate = 0.58 + maxRotorSpeed * 0.42 + speedNorm * 0.16;
    this.driveLoop('helicopter_rotor', heliActive, heliGain, heliRate, 0.10);

    // 4. Pond Boiling / Steam (loops when any pond is actively boiling/steaming)
    const boilingPonds = state.boilingPondCount || 0;
    const boilGain = boilingPonds > 0 ? Math.min(0.45, 0.22 + (boilingPonds - 1) * 0.08) * this.sfxVolume : 0;
    this.driveLoop('pond_boil', boilingPonds > 0 && this.sfxVolume > 0.005, boilGain, 1.0, 0.16);
  }

  /**
   * Immediately stop and clear all looping & active simulation one-shot sounds on Reset or Clean Slate
   */
  stopAll() {
    for (const [key, entry] of Array.from(this.loops.entries())) {
      if (entry.stopTimer) clearTimeout(entry.stopTimer);
      try { entry.source.stop(); } catch (_) { }
      try { entry.source.disconnect(); entry.gain.disconnect(); } catch (_) { }
      this.loops.delete(key);
    }
    for (const entry of Array.from(this.activeSimOneShots)) {
      try { entry.source.stop(); } catch (_) { }
      try { entry.source.disconnect(); entry.gain.disconnect(); } catch (_) { }
    }
    this.activeSimOneShots.clear();
  }

  /**
   * Play a contextual one-shot SFX with slight random pitch/volume variation & cooldown throttling
   */
  playOneShot(key, options = {}) {
    if (this.isMuted) return;
    if (!this.ensureContexts()) return;

    const isUI = UI_SOUND_KEYS.has(key);
    const ctx = isUI ? this.uiCtx : this.simCtx;
    const masterGain = isUI ? this.uiMasterGain : this.simMasterGain;
    const bufferMap = isUI ? this.uiBuffers : this.simBuffers;

    if (!ctx || !masterGain || ctx.state !== 'running') return;
    if (!isUI && this.isSimPaused) return;

    const buffer = bufferMap.get(key);
    if (!buffer) return;

    const cooldownMs = options.cooldownMs || 0;
    const nowMs = performance.now();
    if (cooldownMs > 0) {
      const prev = this.lastPlayedAt.get(key) || 0;
      if (nowMs - prev < cooldownMs) return;
    }
    this.lastPlayedAt.set(key, nowMs);

    const baseVol = options.volume !== undefined ? options.volume : 0.6;
    const volJitter = options.volJitter !== undefined ? options.volJitter : 0.08;
    const baseRate = options.rate !== undefined ? options.rate : 1.0;
    const rateJitter = options.rateJitter !== undefined ? options.rateJitter : 0.07;

    const vol = Math.max(0, baseVol * this.sfxVolume * (1 + (Math.random() * 2 - 1) * volJitter));
    if (vol <= 0.002) return;
    const rate = Math.max(0.5, baseRate * (1 + (Math.random() * 2 - 1) * rateJitter));

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;

    const gain = ctx.createGain();
    gain.gain.value = vol;

    source.connect(gain);
    gain.connect(masterGain);

    const entry = { source, gain };
    if (!isUI) {
      this.activeSimOneShots.add(entry);
    }

    source.onended = () => {
      if (!isUI) {
        this.activeSimOneShots.delete(entry);
      }
      try { source.disconnect(); gain.disconnect(); } catch (_) { }
    };

    source.start(ctx.currentTime);
  }

  // ---- Semantic Contextual Event Helpers ----

  playWaterScoop() {
    this.playOneShot('water_scoop', { volume: 0.62, rateJitter: 0.09, cooldownMs: 180 });
  }

  playWaterDropHiss() {
    this.playOneShot('water_drop_hiss', { volume: 0.65, rateJitter: 0.08, cooldownMs: 160 });
  }

  playPropaneExplosion() {
    this.playOneShot('propane_explosion', { volume: 0.85, rateJitter: 0.06, cooldownMs: 120 });
  }

  playIgnition(type) {
    const isHeavy = type === 'house' || type === 'cabin' || type === 'tree' || type === 'logpile';
    this.playOneShot('ignition_whoosh', {
      volume: isHeavy ? 0.42 : 0.28,
      rate: isHeavy ? 0.94 : 1.08,
      rateJitter: 0.10,
      cooldownMs: 180
    });
  }

  playStructureCollapse(type) {
    const isBuilding = type === 'house' || type === 'cabin';
    this.playOneShot('structure_collapse', {
      volume: isBuilding ? 0.62 : 0.36,
      rate: isBuilding ? 0.96 : 1.12,
      rateJitter: 0.08,
      cooldownMs: 240
    });
  }

  playTerrainSculpt(isRaise = true) {
    this.playOneShot('terrain_sculpt', {
      volume: 0.24,
      rate: isRaise ? 1.08 : 0.90,
      rateJitter: 0.09,
      cooldownMs: 220
    });
  }

  playBuildPlace() {
    this.playOneShot('build_place', { volume: 0.40, rateJitter: 0.10, cooldownMs: 55 });
  }

  playBuildDelete() {
    this.playOneShot('build_delete', { volume: 0.36, rateJitter: 0.10, cooldownMs: 55 });
  }

  playUIClick() {
    this.playOneShot('ui_click', { volume: 0.28, rateJitter: 0.05, cooldownMs: 40 });
  }
}

export function initAudio() {
  return new AudioManager();
}
