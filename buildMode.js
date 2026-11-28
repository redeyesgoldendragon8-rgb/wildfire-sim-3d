/**
 * buildMode.js - Build Mode Component for Wildfire Simulation UI
 * 
 * Features:
 * - 3-column grid of building item tiles (Tree 🌲, House 🏠, Campfire 🔥, etc.)
 * - Integrated Sculpt Mode section at the bottom (Green +, Red - buttons, Strength & 5-step Radius sliders)
 * - Single tool selection state across both palette grid and sculpt buttons
 */

import { createSculptMode } from './sculptMode.js';

export class BuildMode {
  constructor(options = {}) {
    this.selectedItem = null;
    this.onSelect = options.onSelect || null;
    this.onCleanSlate = options.onCleanSlate || null;
    this.cleanSlateArmed = false;
    this.cleanSlateTimer = null;
    this.initDOM();
  }

  initDOM() {
    this.container = document.createElement('div');
    this.container.className = 'build-mode-container';

    // 1. Build Palette Grid Section
    const title = document.createElement('div');
    title.className = 'section-label';
    title.textContent = 'Build Palette';
    this.container.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'build-grid';

    // 15 distinct item types: Vegetation items at top, then Structures, Water & Hazards at bottom
    const items = [
      { id: 'tree', emoji: '🌲', label: 'Tree (.glb)' },
      { id: 'brush', emoji: '🌿', label: 'Brush (.glb)' },
      { id: 'log', emoji: '🪵', label: 'Log (.glb)' },
      { id: 'rockwall', emoji: '🧱', label: 'Rock Wall (.glb)' },
      { id: 'wildflower', emoji: '🌸', label: 'Wildflower (.glb)' },
      { id: 'boulder', emoji: '🪨', label: 'Boulder (.glb)' },
      { id: 'tallgrass', emoji: '🌾', label: 'Tall Grass (.glb)' },
      { id: 'helipad', emoji: '🚁', label: 'Helipad (.glb)' },
      { id: 'house', emoji: '🏠', label: 'House (.glb)' },
      { id: 'cabin', emoji: '🛖', label: 'Cabin (.glb)' },
      { id: 'pond', emoji: '💧', label: 'Pond (.glb)' },
      { id: 'propane', emoji: '⛽', label: 'Propane Tank (.glb)' },
      { id: 'campfire', emoji: '🔥', label: 'Campfire (.glb)' },
      { id: 'slashpile', emoji: '🪵', label: 'Slash Pile (.glb)' },
      { id: 'logpile', emoji: '🪵', label: 'Log Pile (.glb)' }
    ];

    items.forEach((item, index) => {
      const square = document.createElement('button');
      square.type = 'button';
      square.className = 'build-square';
      square.dataset.id = item.id;
      square.setAttribute('title', `Button ${index + 1}: ${item.label}`);

      square.innerHTML = `<span class="square-emoji">${item.emoji}</span>`;

      square.addEventListener('click', () => {
        this.selectGridSquare(square, item);
      });

      grid.appendChild(square);
    });

    this.container.appendChild(grid);

    // 2. Sculpt Mode Section (Mounted directly below grid)
    this.sculptMode = createSculptMode({
      onToolSelect: (toolId) => {
        if (toolId) {
          // Deselect all building grid tiles when a sculpt button is clicked
          const allSquares = this.container.querySelectorAll('.build-square');
          allSquares.forEach(sq => sq.classList.remove('selected'));
          this.selectedItem = { id: `sculpt_${toolId}`, type: 'sculpt', tool: toolId };
        } else {
          this.selectedItem = null;
        }

        if (typeof this.onSelect === 'function') {
          this.onSelect(this.selectedItem);
        }
      }
    });

    this.container.appendChild(this.sculptMode.getElement());

    // 3. Clean Slate Section (Full-width red button at very bottom of Build Mode)
    const cleanSlateSection = document.createElement('div');
    cleanSlateSection.className = 'clean-slate-section';

    this.cleanSlateBtn = document.createElement('button');
    this.cleanSlateBtn.type = 'button';
    this.cleanSlateBtn.className = 'clean-slate-btn';
    this.cleanSlateBtn.title = 'Delete all placed objects and flatten all terrain sculpting (Ctrl+Z to undo)';
    this.cleanSlateBtn.innerHTML = '🗑️ Clean Slate';

    this.cleanSlateBtn.addEventListener('click', () => {
      this.handleCleanSlateClick();
    });

    cleanSlateSection.appendChild(this.cleanSlateBtn);
    this.container.appendChild(cleanSlateSection);
  }

  handleCleanSlateClick() {
    if (!this.cleanSlateArmed) {
      this.cleanSlateArmed = true;
      this.cleanSlateBtn.classList.add('confirming');
      this.cleanSlateBtn.innerHTML = '⚠️ Click again to confirm';

      if (this.cleanSlateTimer) clearTimeout(this.cleanSlateTimer);
      this.cleanSlateTimer = setTimeout(() => {
        this.disarmCleanSlate();
      }, 3200);
      return;
    }

    this.disarmCleanSlate();
    if (typeof this.onCleanSlate === 'function') {
      this.onCleanSlate();
    }
  }

  disarmCleanSlate() {
    this.cleanSlateArmed = false;
    if (this.cleanSlateTimer) {
      clearTimeout(this.cleanSlateTimer);
      this.cleanSlateTimer = null;
    }
    if (this.cleanSlateBtn) {
      this.cleanSlateBtn.classList.remove('confirming');
      this.cleanSlateBtn.innerHTML = '🗑️ Clean Slate';
    }
  }

  selectGridSquare(selectedEl, item) {
    // Clear previous building tile selection & sculpt selection
    const allSquares = this.container.querySelectorAll('.build-square');
    allSquares.forEach(sq => sq.classList.remove('selected'));
    this.sculptMode.clearSelection();

    // Highlight clicked tile
    selectedEl.classList.add('selected');
    this.selectedItem = item;

    if (typeof this.onSelect === 'function') {
      this.onSelect(item);
    }
  }

  getElement() {
    return this.container;
  }
}

export function createBuildMode(options) {
  return new BuildMode(options);
}
