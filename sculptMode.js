/**
 * sculptMode.js - Sculpt Mode Component for Wildfire Simulation UI
 * 
 * Features:
 * - Green "+" (Raise) and Red "-" (Lower) circular tool buttons
 * - Strength slider (1% to 100%) with custom editable number box
 * - Radius slider with 5 discrete snapping steps (1 to 5) with custom editable number box
 */

export class SculptMode {
  constructor(options = {}) {
    this.selectedTool = null; // 'raise' (+ green) or 'lower' (- red)
    this.strength = 50;       // 1% to 100%
    this.radius = 3;          // 1 to 5 (5 discrete snap steps)

    this.onToolSelect = options.onToolSelect || null;
    this.onChangeParams = options.onChangeParams || null;

    this.initDOM();
  }

  initDOM() {
    this.container = document.createElement('div');
    this.container.className = 'sculpt-mode-container';

    // Sculpt Yellow Header Title
    const title = document.createElement('div');
    title.className = 'sculpt-title';
    title.textContent = 'Sculpt';
    this.container.appendChild(title);

    // Green (+) & Red (-) Circular Action Buttons Row
    const buttonsRow = document.createElement('div');
    buttonsRow.className = 'sculpt-buttons-row';

    this.btnRaise = document.createElement('button');
    this.btnRaise.type = 'button';
    this.btnRaise.className = 'sculpt-btn raise';
    this.btnRaise.setAttribute('title', 'Raise Terrain (+)');
    this.btnRaise.innerHTML = '<span class="sculpt-btn-symbol">+</span>';

    this.btnLower = document.createElement('button');
    this.btnLower.type = 'button';
    this.btnLower.className = 'sculpt-btn lower';
    this.btnLower.setAttribute('title', 'Lower Terrain (-)');
    this.btnLower.innerHTML = '<span class="sculpt-btn-symbol">−</span>';

    buttonsRow.appendChild(this.btnRaise);
    buttonsRow.appendChild(this.btnLower);
    this.container.appendChild(buttonsRow);

    // Click events for sculpt buttons
    this.btnRaise.addEventListener('click', () => this.selectTool('raise', this.btnRaise));
    this.btnLower.addEventListener('click', () => this.selectTool('lower', this.btnLower));

    // Sliders Section
    const slidersSection = document.createElement('div');
    slidersSection.className = 'sculpt-sliders-section';

    // 1. Strength Slider (1% - 100%)
    const strengthRow = this.createStrengthSlider();
    slidersSection.appendChild(strengthRow);

    // 2. Radius Slider (1 - 5, 5 snapping steps)
    const radiusRow = this.createRadiusSlider();
    slidersSection.appendChild(radiusRow);

    this.container.appendChild(slidersSection);
  }

  selectTool(toolId, targetBtn) {
    // If clicking already selected tool, deselect it
    if (this.selectedTool === toolId) {
      this.clearSelection();
      if (typeof this.onToolSelect === 'function') {
        this.onToolSelect(null);
      }
      return;
    }

    this.clearSelection();
    this.selectedTool = toolId;
    targetBtn.classList.add('selected');

    if (typeof this.onToolSelect === 'function') {
      this.onToolSelect(toolId);
    }
  }

  clearSelection() {
    this.selectedTool = null;
    this.btnRaise.classList.remove('selected');
    this.btnLower.classList.remove('selected');
  }

  createStrengthSlider() {
    const row = document.createElement('div');
    row.className = 'slider-row';

    const topRow = document.createElement('div');
    topRow.className = 'slider-top-row';

    const label = document.createElement('label');
    label.className = 'control-label';
    label.setAttribute('for', 'input-sculpt-strength');
    label.textContent = 'Strength';

    const numInput = document.createElement('input');
    numInput.type = 'text';
    numInput.id = 'input-sculpt-strength';
    numInput.className = 'slider-number-input';
    numInput.value = `${this.strength}%`;

    topRow.appendChild(label);
    topRow.appendChild(numInput);
    row.appendChild(topRow);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'control-range-slider';
    slider.min = 1;
    slider.max = 100;
    slider.step = 1;
    slider.value = this.strength;

    row.appendChild(slider);

    const bottomRow = document.createElement('div');
    bottomRow.className = 'slider-bottom-row';

    const minLabel = document.createElement('span');
    minLabel.className = 'slider-limit-text';
    minLabel.textContent = '1%';

    const maxLabel = document.createElement('span');
    maxLabel.className = 'slider-limit-text';
    maxLabel.textContent = '100%';

    bottomRow.appendChild(minLabel);
    bottomRow.appendChild(maxLabel);
    row.appendChild(bottomRow);

    // Sync Slider & Input
    slider.addEventListener('input', () => {
      this.strength = parseInt(slider.value, 10);
      numInput.value = `${this.strength}%`;
      this.emitParamChange();
    });

    const applyInputValue = () => {
      let rawText = numInput.value.replace(/[^0-9]/g, '');
      let parsedVal = parseInt(rawText, 10);

      if (isNaN(parsedVal)) parsedVal = parseInt(slider.value, 10);
      if (parsedVal < 1) parsedVal = 1;
      if (parsedVal > 100) parsedVal = 100;

      this.strength = parsedVal;
      slider.value = parsedVal;
      numInput.value = `${parsedVal}%`;
      this.emitParamChange();
    };

    numInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        applyInputValue();
        numInput.blur();
      }
    });
    numInput.addEventListener('blur', applyInputValue);

    return row;
  }

  createRadiusSlider() {
    const row = document.createElement('div');
    row.className = 'slider-row';

    const topRow = document.createElement('div');
    topRow.className = 'slider-top-row';

    const label = document.createElement('label');
    label.className = 'control-label';
    label.setAttribute('for', 'input-sculpt-radius');
    label.textContent = 'Radius';

    const numInput = document.createElement('input');
    numInput.type = 'text';
    numInput.id = 'input-sculpt-radius';
    numInput.className = 'slider-number-input';
    numInput.value = `${this.radius}`;

    topRow.appendChild(label);
    topRow.appendChild(numInput);
    row.appendChild(topRow);

    // Radius Slider with 5 discrete snapping steps (1, 2, 3, 4, 5)
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'control-range-slider radius-snapping-slider';
    slider.min = 1;
    slider.max = 5;
    slider.step = 1;
    slider.value = this.radius;

    row.appendChild(slider);

    const bottomRow = document.createElement('div');
    bottomRow.className = 'slider-bottom-row';

    const minLabel = document.createElement('span');
    minLabel.className = 'slider-limit-text';
    minLabel.textContent = '1';

    const maxLabel = document.createElement('span');
    maxLabel.className = 'slider-limit-text';
    maxLabel.textContent = '5';

    bottomRow.appendChild(minLabel);
    bottomRow.appendChild(maxLabel);
    row.appendChild(bottomRow);

    // Sync Slider & Input
    slider.addEventListener('input', () => {
      this.radius = parseInt(slider.value, 10);
      numInput.value = `${this.radius}`;
      this.emitParamChange();
    });

    const applyInputValue = () => {
      let rawText = numInput.value.replace(/[^0-9]/g, '');
      let parsedVal = parseInt(rawText, 10);

      if (isNaN(parsedVal)) parsedVal = parseInt(slider.value, 10);
      if (parsedVal < 1) parsedVal = 1;
      if (parsedVal > 5) parsedVal = 5;

      this.radius = parsedVal;
      slider.value = parsedVal;
      numInput.value = `${parsedVal}`;
      this.emitParamChange();
    };

    numInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        applyInputValue();
        numInput.blur();
      }
    });
    numInput.addEventListener('blur', applyInputValue);

    return row;
  }

  emitParamChange() {
    if (typeof this.onChangeParams === 'function') {
      this.onChangeParams({
        strength: this.strength,
        radius: this.radius
      });
    }
  }

  getElement() {
    return this.container;
  }
}

export function createSculptMode(options) {
  return new SculptMode(options);
}
