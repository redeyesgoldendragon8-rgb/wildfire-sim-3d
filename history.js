/**
 * history.js - Undo / Redo & Clean Slate History Manager
 *
 * Keybinds:
 * - Ctrl+Z (or Cmd+Z): Undo last action
 * - Ctrl+Y / Ctrl+Shift+Z (or Cmd+Shift+Z): Redo undone action
 *
 * Tracked Actions:
 * - 'place_object': 1 individual object placed -> Undo removes it, Redo restores exact variant/rotation/scale
 * - 'delete_object': 1 individual object right-click deleted -> Undo restores it, Redo removes it
 * - 'sculpt': 1 full mouse drag sculpt stroke -> Undo restores pre-stroke terrain, Redo reapplies stroke
 * - 'clean_slate': Full map wipe (all objects + flat terrain) -> Undo restores entire map & objects, Redo wipes again
 */

const MAX_HISTORY = 100;

export class HistoryManager {
  constructor(options = {}) {
    this.objectManager = options.objectManager || null;
    this.sculpter = options.sculpter || null;
    this.fireSim = options.fireSim || null;
    this.fireVFX = options.fireVFX || null;
    this.ui = options.ui || null;
    this.audio = options.audio || null;

    this.undoStack = [];
    this.redoStack = [];
    this.isApplying = false;

    this.bindKeyboard();
    this.bindUI();
  }

  bindUI() {
    if (this.ui && this.ui.buildMode) {
      this.ui.buildMode.onCleanSlate = () => {
        this.executeCleanSlate();
      };
    }
  }

  bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      // Do not hijack native undo/redo inside text or numeric inputs
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;

      const keyLower = (e.key || '').toLowerCase();
      const isZ = e.code === 'KeyZ' || keyLower === 'z';
      const isY = e.code === 'KeyY' || keyLower === 'y';

      // Undo: Ctrl+Z / Cmd+Z (without Shift)
      if (isZ && !e.shiftKey) {
        e.preventDefault();
        this.undo();
        return;
      }

      // Redo: Ctrl+Y or Ctrl+Shift+Z / Cmd+Shift+Z
      if ((isZ && e.shiftKey) || (isY && !e.shiftKey)) {
        e.preventDefault();
        this.redo();
      }
    });
  }

  /**
   * Push a completed user action onto the undo stack and clear the redo stack
   */
  record(action) {
    if (this.isApplying || !action) return;

    this.undoStack.push(action);
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  /**
   * Execute Clean Slate: delete all placed objects, flatten all terrain sculpting,
   * reset active fire VFX, and push onto undo stack so Ctrl+Z can restore everything.
   */
  executeCleanSlate() {
    if (!this.objectManager || !this.sculpter) return;

    // Finalize any active sculpt stroke before snapshotting
    if (typeof this.sculpter.finishActiveStroke === 'function') {
      this.sculpter.finishActiveStroke();
    }

    const beforeHeights = this.sculpter.captureHeights();
    const beforeObjects = this.objectManager.captureAllObjects();
    const beforeElapsedTime = this.fireSim && typeof this.fireSim.getElapsedTime === 'function'
      ? this.fireSim.getElapsedTime()
      : 0;
    const afterHeights = new Float32Array(beforeHeights.length); // Flat Y = 0 across entire 12x12 grid

    let hadTerrainSculpt = false;
    for (let i = 0; i < beforeHeights.length; i++) {
      if (Math.abs(beforeHeights[i]) > 1e-5) {
        hadTerrainSculpt = true;
        break;
      }
    }

    // Pause simulation, reset elapsed timer to 0, & wipe active fire/smoke/explosion VFX & audio
    if (this.audio) {
      this.audio.stopAll();
    }
    if (this.fireSim) {
      if (typeof this.fireSim.resetTimer === 'function') {
        this.fireSim.resetTimer();
      } else {
        this.fireSim.setRunning(false);
      }
    }
    if (this.fireVFX) {
      this.fireVFX.clearAllEffects();
    }

    this.isApplying = true;
    try {
      this.objectManager.clearAllObjectsDirect();
      this.sculpter.applyHeights(afterHeights);
    } finally {
      this.isApplying = false;
    }

    // Push undo entry if there was at least 1 object, sculpted vertex, or non-zero timer
    if (beforeObjects.length > 0 || hadTerrainSculpt || beforeElapsedTime > 0) {
      this.record({
        kind: 'clean_slate',
        beforeHeights,
        beforeObjects,
        beforeElapsedTime,
        afterHeights
      });
    }
  }

  /**
   * Undo the most recent action (Ctrl+Z)
   */
  undo() {
    if (this.isApplying) return false;

    // If user is mid-sculpt drag when pressing Ctrl+Z, finalize the stroke first so it undoes cleanly
    if (this.sculpter && typeof this.sculpter.finishActiveStroke === 'function') {
      this.sculpter.finishActiveStroke();
    }

    if (this.undoStack.length === 0) return false;

    const action = this.undoStack.pop();
    this.isApplying = true;

    try {
      switch (action.kind) {
        case 'place_object':
          if (this.objectManager) {
            this.objectManager.removeObjectDirect(action.cellSpec.cellX, action.cellSpec.cellZ);
          }
          break;

        case 'delete_object':
          if (this.objectManager) {
            this.objectManager.spawnObjectFromSpec(action.cellSpec);
          }
          break;

        case 'sculpt':
          if (this.sculpter) {
            this.sculpter.applyHeights(action.beforeHeights);
          }
          break;

        case 'clean_slate':
          if (this.fireSim) {
            this.fireSim.setRunning(false);
            if (typeof this.fireSim.setElapsedTime === 'function') {
              this.fireSim.setElapsedTime(action.beforeElapsedTime || 0);
            }
          }
          if (this.fireVFX) {
            this.fireVFX.clearAllEffects();
          }
          if (this.sculpter) {
            this.sculpter.applyHeights(action.beforeHeights);
          }
          if (this.objectManager) {
            this.objectManager.restoreAllObjectsDirect(action.beforeObjects);
          }
          break;
      }

      this.redoStack.push(action);
      return true;
    } finally {
      this.isApplying = false;
    }
  }

  /**
   * Redo the most recently undone action (Ctrl+Y / Ctrl+Shift+Z)
   */
  redo() {
    if (this.isApplying || this.redoStack.length === 0) return false;

    const action = this.redoStack.pop();
    this.isApplying = true;

    try {
      switch (action.kind) {
        case 'place_object':
          if (this.objectManager) {
            this.objectManager.spawnObjectFromSpec(action.cellSpec);
          }
          break;

        case 'delete_object':
          if (this.objectManager) {
            this.objectManager.removeObjectDirect(action.cellSpec.cellX, action.cellSpec.cellZ);
          }
          break;

        case 'sculpt':
          if (this.sculpter) {
            this.sculpter.applyHeights(action.afterHeights);
          }
          break;

        case 'clean_slate':
          if (this.fireSim) {
            if (typeof this.fireSim.resetTimer === 'function') {
              this.fireSim.resetTimer();
            } else {
              this.fireSim.setRunning(false);
            }
          }
          if (this.fireVFX) {
            this.fireVFX.clearAllEffects();
          }
          if (this.objectManager) {
            this.objectManager.clearAllObjectsDirect();
          }
          if (this.sculpter) {
            this.sculpter.applyHeights(action.afterHeights);
          }
          break;
      }

      this.undoStack.push(action);
      return true;
    } finally {
      this.isApplying = false;
    }
  }
}

export function initHistory(options) {
  return new HistoryManager(options);
}
