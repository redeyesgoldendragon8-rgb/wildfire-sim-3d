/**
 * simTimer.js - Modular Elapsed Simulation Stopwatch & Formatter
 *
 * Features:
 * - Accumulates deltaTime strictly while the wildfire simulation is actively burning & playing
 * - Freezes automatically on Pause or when all active fires finish burning out (Smart Auto-Stop)
 * - Holds at 00:00.0s when Play is armed prior to placing an ignition source
 * - Formats as MM:SS.ds (e.g., 00:14.3s, 01:05.2s) with zero-jitter tabular monospace numerals
 */

export class SimTimer {
  constructor() {
    this.elapsedTime = 0;
    this.hasHadActiveFire = false;
    this.isBurnoutComplete = false;
    this.visualState = 'paused'; // 'paused' | 'waiting' | 'running' | 'burnout'
    this.lastRenderedText = '';

    this.el = this.createDOM();
    this.syncDOM();
  }

  /**
   * Format seconds as MM:SS.ds (e.g., 00:14.3s, 01:05.2s) using integer tenths to prevent 00:60.0s rounding bugs
   */
  static formatMMSSd(seconds) {
    const safeSec = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    const totalTenths = Math.round(safeSec * 10);
    const mins = Math.floor(totalTenths / 600);
    const remTenths = totalTenths % 600;
    const secs = Math.floor(remTenths / 10);
    const tenths = remTenths % 10;

    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return `${mm}:${ss}.${tenths}s`;
  }

  /**
   * Format compact seconds with tenths for DevTools cell timestamps (e.g., 4.1s, 39.1s)
   */
  static formatShortSec(seconds) {
    const safeSec = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    return `${safeSec.toFixed(1)}s`;
  }

  createDOM() {
    const readout = document.createElement('div');
    readout.className = 'sim-timer-readout paused';
    readout.title = 'Elapsed active fire simulation time';
    return readout;
  }

  getElement() {
    return this.el;
  }

  getFormatted() {
    return SimTimer.formatMMSSd(this.elapsedTime);
  }

  setVisualState(state) {
    if (this.visualState === state) return;
    this.visualState = state;
    if (this.el) {
      this.el.className = `sim-timer-readout ${state}`;
    }
  }

  addDelta(dt) {
    if (dt <= 0) return;
    this.elapsedTime += dt;
    this.syncDOM();
  }

  setElapsedTime(seconds) {
    this.elapsedTime = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    this.syncDOM();
  }

  reset() {
    this.elapsedTime = 0;
    this.hasHadActiveFire = false;
    this.isBurnoutComplete = false;
    this.setVisualState('paused');
    this.syncDOM();
  }

  syncDOM() {
    if (!this.el) return;
    const formatted = SimTimer.formatMMSSd(this.elapsedTime);
    if (formatted !== this.lastRenderedText) {
      this.lastRenderedText = formatted;
      this.el.textContent = formatted;
    }
  }
}
