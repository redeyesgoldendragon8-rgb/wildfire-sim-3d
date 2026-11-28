import { createBuildMode } from './buildMode.js';
import { createControlMode } from './controlMode.js';

export class RightUI {
  constructor(options = {}) {
    this.title = options.title || 'Control Panel';
    this.isCollapsed = options.initialCollapsed || false;
    this.width = options.width || '320px';
    this.mode = options.initialMode || 'build';

    this.initDOM();
  }

  initDOM() {
    // Create UI Panel element (purple component)
    this.panel = document.createElement('div');
    this.panel.id = 'ui-panel';
    this.panel.classList.add(`mode-${this.mode}`);

    if (this.isCollapsed) {
      this.panel.classList.add('collapsed');
    }
    if (this.width) {
      this.panel.style.setProperty('--ui-width', this.width);
    }

    // Create Toggle Button element (blue component)
    this.toggleBtn = document.createElement('button');
    this.toggleBtn.id = 'ui-toggle-btn';
    this.toggleBtn.type = 'button';
    this.toggleBtn.setAttribute('aria-label', 'Toggle UI Panel');

    // Create Arrow Icon SVG (points RIGHT when open)
    this.toggleBtn.innerHTML = `
      <svg class="ui-toggle-icon" viewBox="0 0 24 24" aria-hidden="true">
        <polyline points="9 18 15 12 9 6"></polyline>
      </svg>
    `;

    // Panel Header - Semi-transparent Cylinder Toggle Switch (Build / Control)
    const header = document.createElement('div');
    header.className = 'ui-header';

    this.modeToggle = document.createElement('div');
    this.modeToggle.className = `ui-mode-toggle ${this.mode}`;
    this.modeToggle.setAttribute('role', 'button');
    this.modeToggle.setAttribute('aria-label', 'Switch Mode');
    this.modeToggle.innerHTML = `
      <div class="ui-mode-slider"></div>
      <div class="ui-mode-option build ${this.mode === 'build' ? 'active' : ''}">Build</div>
      <div class="ui-mode-option control ${this.mode === 'control' ? 'active' : ''}">Control</div>
    `;
    header.appendChild(this.modeToggle);

    // Panel Content container & Sliding Track Wrapper
    this.content = document.createElement('div');
    this.content.id = 'ui-content';

    this.sliderTrack = document.createElement('div');
    this.sliderTrack.className = 'ui-slider-track';

    // Build Mode Panel
    this.buildMode = createBuildMode();
    const buildPanel = document.createElement('div');
    buildPanel.className = 'ui-mode-panel build-panel';
    buildPanel.appendChild(this.buildMode.getElement());

    // Control Mode Panel
    this.controlMode = createControlMode();
    const controlPanel = document.createElement('div');
    controlPanel.className = 'ui-mode-panel control-panel';
    controlPanel.appendChild(this.controlMode.getElement());

    this.sliderTrack.appendChild(buildPanel);
    this.sliderTrack.appendChild(controlPanel);
    this.content.appendChild(this.sliderTrack);

    // Assemble elements
    this.panel.appendChild(this.toggleBtn);
    this.panel.appendChild(header);
    this.panel.appendChild(this.content);

    // Append to body
    document.body.appendChild(this.panel);

    // Event Listeners
    this.toggleBtn.addEventListener('click', () => this.toggle());
    this.modeToggle.addEventListener('click', () => this.toggleMode());
  }

  /**
   * Toggle the panel visibility (expand / collapse)
   */
  toggle() {
    this.isCollapsed = !this.isCollapsed;
    if (this.isCollapsed) {
      this.panel.classList.add('collapsed');
    } else {
      this.panel.classList.remove('collapsed');
    }
  }

  /**
   * Explicitly open/show the panel
   */
  open() {
    this.isCollapsed = false;
    this.panel.classList.remove('collapsed');
  }

  /**
   * Explicitly close/hide the panel
   */
  close() {
    this.isCollapsed = true;
    this.panel.classList.add('collapsed');
  }

  /**
   * Set width dynamically (e.g. '350px', '25vw', etc.)
   */
  setWidth(newWidth) {
    this.width = newWidth;
    this.panel.style.setProperty('--ui-width', newWidth);
  }

  /**
   * Append child element into the panel content area
   */
  addElement(element) {
    this.content.appendChild(element);
  }

  /**
   * Toggle between 'build' and 'control' modes
   */
  toggleMode() {
    const nextMode = this.mode === 'build' ? 'control' : 'build';
    this.setMode(nextMode);
  }

  /**
   * Set specific mode ('build' or 'control')
   */
  setMode(newMode) {
    if (newMode !== 'build' && newMode !== 'control') return;
    this.mode = newMode;

    this.panel.classList.remove('mode-build', 'mode-control');
    this.panel.classList.add(`mode-${this.mode}`);

    if (this.mode === 'control') {
      this.modeToggle.classList.add('control');
    } else {
      this.modeToggle.classList.remove('control');
    }

    const buildOpt = this.modeToggle.querySelector('.ui-mode-option.build');
    const controlOpt = this.modeToggle.querySelector('.ui-mode-option.control');

    if (this.mode === 'build') {
      buildOpt.classList.add('active');
      controlOpt.classList.remove('active');
    } else {
      controlOpt.classList.add('active');
      buildOpt.classList.remove('active');
    }
  }

  /**
   * Get current mode ('build' or 'control')
   */
  getMode() {
    return this.mode;
  }

  /**
   * Get main content element to insert controls
   */
  getContentContainer() {
    return this.content;
  }
}

// Auto-initialize helper function
export function createRightUI(options) {
  return new RightUI(options);
}
