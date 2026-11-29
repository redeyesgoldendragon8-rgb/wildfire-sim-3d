/**
 * controlMode.js - Control Mode Component for Wildfire Simulation UI
 * 
 * Features:
 * - Interactive Wind Direction Compass with 360° draggable cyan rod
 * - 4 interactive simulation sliders starting at midpoint
 * - Custom typeable input boxes updating sliders dynamically with min/max bounds & unit formatting
 */

export class ControlMode {
  constructor(options = {}) {
    // Default 90 degrees North (pointing straight up)
    this.windAngle = options.initialWindAngle !== undefined ? options.initialWindAngle : 90;
    this.values = {
      temperature: 1111, // midpoint between 750 and 1472
      humidity: 50,      // midpoint between 0 and 100
      windSpeed: 26,     // midpoint between 2 and 50
      fuelMoisture: 18.5 // midpoint between 2 and 35
    };

    this.unitSystem = options.unitSystem || 'imperial'; // 'imperial' (°F / mph) | 'metric' (°C / km/h)
    this.sliderControls = {};
    this.onChange = options.onChange || null;
    this.initDOM();
  }

  /**
   * Switch display units ('imperial' vs 'metric') without altering internal physics units (°F, km/h)
   */
  setUnits(unitSystem) {
    const next = unitSystem === 'metric' ? 'metric' : 'imperial';
    this.unitSystem = next;

    // Update Temperature display (°F vs °C)
    const tempCtrl = this.sliderControls.temperature;
    if (tempCtrl) {
      const isMetric = next === 'metric';
      const toDisp = (f) => (isMetric ? Math.round((f - 32) * (5 / 9)) : Math.round(f));
      const unit = isMetric ? '°C' : '°F';
      tempCtrl.unit = unit;
      tempCtrl.minLabel.textContent = `${toDisp(750).toLocaleString()}${unit}`;
      tempCtrl.maxLabel.textContent = `${toDisp(1472).toLocaleString()}${unit}`;
      tempCtrl.numInput.value = `${toDisp(this.values.temperature)}${unit}`;
    }

    // Update Wind Speed display (mph vs km/h)
    const windCtrl = this.sliderControls.windSpeed;
    if (windCtrl) {
      const isMetric = next === 'metric';
      const toDisp = (kmh) => (isMetric ? Math.round(kmh) : Math.max(1, Math.round(kmh * 0.621371)));
      const unit = isMetric ? 'km/h' : 'mph';
      windCtrl.unit = unit;
      windCtrl.label.textContent = isMetric ? 'Wind km/h' : 'Wind mph';
      windCtrl.minLabel.textContent = `${toDisp(2)}${unit}`;
      windCtrl.maxLabel.textContent = `${toDisp(50)}${unit}`;
      windCtrl.numInput.value = `${toDisp(this.values.windSpeed)}${unit}`;
    }
  }

  initDOM() {
    this.container = document.createElement('div');
    this.container.className = 'control-mode-container';

    // 1. Wind Direction Section
    const windSection = this.createWindSection();
    this.container.appendChild(windSection);

    // 2. Sliders Section
    const slidersSection = document.createElement('div');
    slidersSection.className = 'sliders-section';

    // Temperature Slider (750°F - 1472°F)
    const tempSlider = this.createSliderRow({
      id: 'temperature',
      label: 'Temperature',
      min: 750,
      max: 1472,
      value: 1111,
      unit: '°F',
      formatLabel: (v) => `${v.toLocaleString()}°F`
    });

    // Humidity Slider (0% - 100%)
    const humiditySlider = this.createSliderRow({
      id: 'humidity',
      label: 'Humidity',
      min: 0,
      max: 100,
      value: 50,
      unit: '%',
      formatLabel: (v) => `${v}%`
    });

    // Wind Speed Slider (2km/h - 50km/h)
    const windSlider = this.createSliderRow({
      id: 'windSpeed',
      label: 'Wind km/h',
      min: 2,
      max: 50,
      value: 26,
      unit: 'km/h',
      formatLabel: (v) => `${v}km/h`
    });

    // Fuel Moisture Content Slider (2% - 35%)
    const fuelSlider = this.createSliderRow({
      id: 'fuelMoisture',
      label: 'Fuel Moisture Content',
      min: 2,
      max: 35,
      step: 0.5,
      value: 18.5,
      unit: '%',
      formatLabel: (v) => `${v}%`
    });

    slidersSection.appendChild(tempSlider);
    slidersSection.appendChild(humiditySlider);
    slidersSection.appendChild(windSlider);
    slidersSection.appendChild(fuelSlider);

    this.container.appendChild(slidersSection);
  }

  createWindSection() {
    const section = document.createElement('div');
    section.className = 'wind-section';

    const headerRow = document.createElement('div');
    headerRow.className = 'wind-header-row';

    const title = document.createElement('div');
    title.className = 'control-label';
    title.textContent = 'Wind direction';

    this.windReadout = document.createElement('div');
    this.windReadout.className = 'wind-readout-badge';
    this.updateWindReadoutText();

    headerRow.appendChild(title);
    headerRow.appendChild(this.windReadout);
    section.appendChild(headerRow);

    // Compass Widget Container
    const compassContainer = document.createElement('div');
    compassContainer.className = 'compass-container';

    // Compass Rose SVG with N, S, E, W axis arrows and center dot
    const compassSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    compassSvg.setAttribute('viewBox', '0 0 160 160');
    compassSvg.setAttribute('class', 'compass-svg');

    const initialSvgRotation = (90 - this.windAngle + 360) % 360;

    compassSvg.innerHTML = `
      <!-- Axes Lines -->
      <line x1="80" y1="30" x2="80" y2="130" class="compass-axis" />
      <line x1="30" y1="80" x2="130" y2="80" class="compass-axis" />
      
      <!-- Axis Arrow Heads -->
      <polygon points="80,18 74,30 86,30" class="compass-arrow" />
      <polygon points="80,142 74,130 86,130" class="compass-arrow" />
      <polygon points="142,80 130,74 130,86" class="compass-arrow" />
      <polygon points="18,80 30,74 30,86" class="compass-arrow" />

      <!-- Direction Labels -->
      <text x="80" y="12" class="compass-label" text-anchor="middle">N</text>
      <text x="80" y="156" class="compass-label" text-anchor="middle">S</text>
      <text x="154" y="84" class="compass-label" text-anchor="start">E</text>
      <text x="6" y="84" class="compass-label" text-anchor="end">W</text>

      <!-- Center Axis Pivot Dot -->
      <circle cx="80" cy="80" r="4" class="compass-pivot-dot" />

      <!-- Interactive Rotating Cyan Rod (Points straight UP towards N when unrotated) -->
      <g id="cyan-rod-group" transform="rotate(${initialSvgRotation}, 80, 80)">
        <line x1="80" y1="80" x2="80" y2="25" class="cyan-rod-line" />
        <circle cx="80" cy="25" r="5" class="cyan-rod-tip" />
      </g>
    `;

    compassContainer.appendChild(compassSvg);
    section.appendChild(compassContainer);

    // Click & Drag event listeners for rotating cyan rod
    let isDragging = false;
    const rodGroup = compassSvg.querySelector('#cyan-rod-group');
    this.rodGroup = rodGroup;

    const handlePointerMove = (e) => {
      if (!isDragging) return;
      const rect = compassSvg.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;

      const dx = clientX - centerX;
      const dy = clientY - centerY;

      // Standard unit circle angle (North=90°, East=0°, South=270°, West=180°)
      let rad = Math.atan2(dy, dx);
      let deg = Math.round(-rad * (180 / Math.PI));
      if (deg < 0) deg += 360;

      this.windAngle = deg;
      const svgRotation = (90 - deg + 360) % 360;
      rodGroup.setAttribute('transform', `rotate(${svgRotation}, 80, 80)`);
      this.updateWindReadoutText();
      this.emitChange();
    };

    const startDrag = (e) => {
      isDragging = true;
      handlePointerMove(e);
      window.addEventListener('mousemove', handlePointerMove);
      window.addEventListener('touchmove', handlePointerMove);
      window.addEventListener('mouseup', stopDrag);
      window.addEventListener('touchend', stopDrag);
    };

    const stopDrag = () => {
      isDragging = false;
      window.removeEventListener('mousemove', handlePointerMove);
      window.removeEventListener('touchmove', handlePointerMove);
      window.removeEventListener('mouseup', stopDrag);
      window.removeEventListener('touchend', stopDrag);
    };

    compassContainer.addEventListener('mousedown', startDrag);
    compassContainer.addEventListener('touchstart', startDrag, { passive: false });

    return section;
  }

  getCardinal(deg) {
    const directions = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
    const index = Math.floor(((deg + 22.5) % 360) / 45);
    return directions[index];
  }

  updateWindReadoutText() {
    if (!this.windReadout) return;
    const cardinal = this.getCardinal(this.windAngle);
    this.windReadout.textContent = `${this.windAngle}° ${cardinal}`;
  }

  createSliderRow(cfg) {
    const row = document.createElement('div');
    row.className = 'slider-row';

    // Top Header: Label on left, editable number input box on right
    const topRow = document.createElement('div');
    topRow.className = 'slider-top-row';

    const label = document.createElement('label');
    label.className = 'control-label';
    label.setAttribute('for', `input-${cfg.id}`);
    label.textContent = cfg.label;

    const numInput = document.createElement('input');
    numInput.type = 'text';
    numInput.id = `input-${cfg.id}`;
    numInput.className = 'slider-number-input';
    numInput.value = `${cfg.value}${cfg.unit}`;

    topRow.appendChild(label);
    topRow.appendChild(numInput);
    row.appendChild(topRow);

    // Range Slider
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'control-range-slider';
    slider.min = cfg.min;
    slider.max = cfg.max;
    slider.step = cfg.step || 1;
    slider.value = cfg.value;

    row.appendChild(slider);

    // Bottom Row: Min and Max labels
    const bottomRow = document.createElement('div');
    bottomRow.className = 'slider-bottom-row';

    const minLabel = document.createElement('span');
    minLabel.className = 'slider-limit-text';
    minLabel.textContent = cfg.formatLabel(cfg.min);

    const maxLabel = document.createElement('span');
    maxLabel.className = 'slider-limit-text';
    maxLabel.textContent = cfg.formatLabel(cfg.max);

    bottomRow.appendChild(minLabel);
    bottomRow.appendChild(maxLabel);
    row.appendChild(bottomRow);

    const ctrlMeta = { id: cfg.id, label, numInput, slider, minLabel, maxLabel, unit: cfg.unit };
    this.sliderControls[cfg.id] = ctrlMeta;

    const toDisplay = (internalVal) => {
      if (cfg.id === 'temperature' && this.unitSystem === 'metric') {
        return Math.round((internalVal - 32) * (5 / 9));
      }
      if (cfg.id === 'windSpeed' && this.unitSystem === 'imperial') {
        return Math.max(1, Math.round(internalVal * 0.621371));
      }
      return internalVal;
    };

    const fromDisplay = (displayVal) => {
      if (cfg.id === 'temperature' && this.unitSystem === 'metric') {
        return Math.round(displayVal * (9 / 5) + 32);
      }
      if (cfg.id === 'windSpeed' && this.unitSystem === 'imperial') {
        return Math.round(displayVal / 0.621371);
      }
      return displayVal;
    };

    // Event Listeners: Sync slider and number input box
    slider.addEventListener('input', () => {
      const val = parseFloat(slider.value);
      this.values[cfg.id] = val;
      numInput.value = `${toDisplay(val)}${ctrlMeta.unit}`;
      this.emitChange();
    });

    const applyInputValue = () => {
      // Parse raw user typed string (stripping existing unit symbols)
      let rawText = numInput.value.replace(/[^0-9.-]/g, '');
      let parsedDisplay = parseFloat(rawText);
      let parsedVal = isNaN(parsedDisplay) ? parseFloat(slider.value) : fromDisplay(parsedDisplay);

      // Clamp value strictly between min and max
      if (parsedVal < cfg.min) parsedVal = cfg.min;
      if (parsedVal > cfg.max) parsedVal = cfg.max;

      // Update state, slider position, and input field formatting
      this.values[cfg.id] = parsedVal;
      slider.value = parsedVal;
      numInput.value = `${toDisplay(parsedVal)}${ctrlMeta.unit}`;
      this.emitChange();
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

  emitChange() {
    if (typeof this.onChange === 'function') {
      this.onChange({
        windAngle: this.windAngle,
        values: { ...this.values }
      });
    }
  }

  /**
   * Capture current environmental settings for saving into a cloud preset's map_data
   */
  getEnvironmentSnapshot() {
    return {
      windAngle: this.windAngle,
      temperature: this.values.temperature,
      humidity: this.values.humidity,
      windSpeed: this.values.windSpeed,
      fuelMoisture: this.values.fuelMoisture
    };
  }

  /**
   * Restore environmental settings from a loaded preset's map_data and sync UI controls
   */
  applyEnvironmentSnapshot(env) {
    if (!env || typeof env !== 'object') return;

    if (typeof env.windAngle === 'number' && Number.isFinite(env.windAngle)) {
      let deg = Math.round(env.windAngle) % 360;
      if (deg < 0) deg += 360;
      this.windAngle = deg;
      if (this.rodGroup) {
        const svgRotation = (90 - deg + 360) % 360;
        this.rodGroup.setAttribute('transform', `rotate(${svgRotation}, 80, 80)`);
      }
      this.updateWindReadoutText();
    }

    const bounds = {
      temperature: [750, 1472],
      humidity: [0, 100],
      windSpeed: [2, 50],
      fuelMoisture: [2, 35]
    };

    Object.keys(bounds).forEach((key) => {
      if (typeof env[key] !== 'number' || !Number.isFinite(env[key])) return;
      const [minV, maxV] = bounds[key];
      const clamped = Math.min(maxV, Math.max(minV, env[key]));
      this.values[key] = clamped;

      const ctrl = this.sliderControls[key];
      if (ctrl) {
        ctrl.slider.value = clamped;
        let disp = clamped;
        if (key === 'temperature' && this.unitSystem === 'metric') {
          disp = Math.round((clamped - 32) * (5 / 9));
        } else if (key === 'windSpeed' && this.unitSystem === 'imperial') {
          disp = Math.max(1, Math.round(clamped * 0.621371));
        }
        ctrl.numInput.value = `${disp}${ctrl.unit}`;
      }
    });

    this.emitChange();
  }

  getElement() {
    return this.container;
  }
}

export function createControlMode(options) {
  return new ControlMode(options);
}
