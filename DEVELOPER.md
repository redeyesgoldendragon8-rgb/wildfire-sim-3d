# Wildfire Simulation - Developer Documentation

## 1. Overview & Architecture

**Wildfire Sim** is an interactive 3D web application for simulating and visualizing wildfire dynamics, terrain sculpting, 3D scene building, and live atmospheric parameters. The application combines a Three.js WebGL viewport with a glassmorphism UI side panel, floating simulation playback controls, a Blender-style 3D viewport compass, developer inspection overlays, an undo/redo history stack, and a GPU-batched 3D fire/smoke VFX system.

### Tech Stack
- **HTML5 / CSS3**: Vanilla CSS design system featuring dark mode aesthetics, glassmorphism, responsive grid layouts, and custom HUD components.
- **JavaScript (ES Modules)**: Native ES Module architecture loaded via browser `importmap`.
- **Three.js (v0.160.0)**: 3D WebGL renderer, perspective camera, custom `ShaderMaterial` GPU particle pools, additive sprite plumes, `GLTFLoader`, dynamic lighting, and `OrbitControls`.
- **Node.js & npm**: Local static web server hosting using `serve`.

---

## 2. Project File Structure

| File | Description |
| :--- | :--- |
| [`index.html`](file:///c:/Users/diego/Wildfire-sim.js/index.html) | Main entry point. Defines full-screen layout, `ui.css` & `menu.css` imports, and Three.js CDN importmap. |
| [`main.js`](file:///c:/Users/diego/Wildfire-sim.js/main.js) | Slim 3D engine bootstrapper. Initializes Three.js scene, camera, renderer, `OrbitControls`, terrain & grid overlay, `audio`, `sculpter`, `objectManager`, `compassGizmo`, `fireVFX`, `fireSim`, `historyManager`, `devTools`, `mainMenu`, resize listener, and delta-timed render loop. |
| [`menu.js`](file:///c:/Users/diego/Wildfire-sim.js/menu.js) | Modular Cyber-Glass Main Menu controller. Manages the rising ember background canvas, 180° plain-grid showcase camera orbit, Play/Presets/Instructions/Settings modals, and `localStorage` persistence (`wildfire_sim_settings_v1`). |
| [`menu.css`](file:///c:/Users/diego/Wildfire-sim.js/menu.css) | Stylesheet for the translucent cyber-glass Main Menu overlay, ember canvas, scrollable modals, HUD hiding (`body.menu-open`), and top-bar `☰ Menu` button. |
| [`presets.js`](file:///c:/Users/diego/Wildfire-sim.js/presets.js) | Modular Preset catalog & loader containing Phase 1 Plain-Grid placeholders (`6×6`, `12×12`, `24×24`, `32×32`) and Phase 2 Official/Community preset hooks. |
| [`audio.js`](file:///c:/Users/diego/Wildfire-sim.js/audio.js) | Modular Web Audio API Sound Manager using dual `AudioContext`s (`simCtx` + `uiCtx`), 13 Mixkit `.wav` SFX in `assets/sounds/`, 4 dynamic ambient loops, 9 randomized/throttled one-shots, `0.95` default master ceiling, Master/SFX/Wind sliders, Pause suspend/resume, and HUD mute toggle. |
| [`helicopterSystem.js`](file:///c:/Users/diego/Wildfire-sim.js/helicopterSystem.js) | Wildland Firefighting Helicopter physics, triage AI, 3-stage Bambi Bucket loop, `THREE.AnimationMixer` main & tail rotor animations (`SPIN_UP` / airborne / `SPIN_DOWN`), audio telemetry, and dynamic grid airspace bounds. |
| [`ui.js`](file:///c:/Users/diego/Wildfire-sim.js/ui.js) | Collapsible Right UI side panel manager. Manages drawer toggle animations, mode switching between **Build** and **Control**, and horizontal sliding track layout. |
| [`buildMode.js`](file:///c:/Users/diego/Wildfire-sim.js/buildMode.js) | Build Palette component. Displays the 15-item 3-column build grid, mounts `sculptMode.js`, and provides the 2-click confirmation **Clean Slate** button at the bottom of Build Mode. |
| [`sculptMode.js`](file:///c:/Users/diego/Wildfire-sim.js/sculptMode.js) | Terrain Sculpting UI component. Provides Green `+` (Raise) & Red `−` (Lower) circular tool buttons, Strength slider (1%–100%), and 5-step snapping Radius slider (1–5). |
| [`sculpt.js`](file:///c:/Users/diego/Wildfire-sim.js/sculpt.js) | Real-time 3D Terrain Sculpting engine. Handles raycasting, linear falloff vertex deformation, cyan cursor ring, dynamic grid resizing (`6×6`–`32×32`), wireframe synchronization, object terrain-hugging triggers, sculpt audio, and stroke-level `Float32Array` snapshots for `Ctrl+Z`. |
| [`objects.js`](file:///c:/Users/diego/Wildfire-sim.js/objects.js) | 3D Object Placement, Grid Data & Terrain Hugging Manager. Loads all `.glb` models (including `pond.glb`, animated `helicopter.glb` clips, and `exploded gasoline.glb`), manages dynamic grid resizing, live mesh variant swapping (`setCellMeshVariant`), ghost previews, surface normal alignment, and undo/redo hooks. |
| [`controlMode.js`](file:///c:/Users/diego/Wildfire-sim.js/controlMode.js) | Simulation Control Panel component. Features a 360° interactive SVG wind compass (`90° N` default), Imperial/Metric display unit switching (`setUnits`), and bi-directionally synced sliders/inputs for Temperature, Humidity, Wind Speed, and Fuel Moisture Content. |
| [`compassGizmo.js`](file:///c:/Users/diego/Wildfire-sim.js/compassGizmo.js) | Top-left Blender-style 3D viewport compass & wind direction gizmo. Syncs in 3D with camera orientation, renders depth-sorted `N/E/S/W` orbs, shows the live 3D wind vector arrow + readout badge, and supports drag-to-orbit & click-axis snapping. |
| [`devTools.js`](file:///c:/Users/diego/Wildfire-sim.js/devTools.js) | Developer Tools overlay toggled with `` ` `` (Backtick/Tilde). Renders constant-screen-size plain grey grid coordinates, left-side live variable + `Elapsed Time` readout, compact scrollable object & timestamped fire-state detector list, and animated wavy 3D wind arrows. |
| [`fireSim.js`](file:///c:/Users/diego/Wildfire-sim.js/fireSim.js) | Modular grid-based Wildfire Simulation engine & top-center **Play / Pause / Reset / 1x–1.5x–2x Speed / Menu + Timer** HUD. Implements base stats, live Control Panel formulas, directional heat transfer, Propane detonation + exploded mesh swap, dynamic grid resizing, freeze-frame pause coordination, and Smart Auto-Stop. |
| [`simTimer.js`](file:///c:/Users/diego/Wildfire-sim.js/simTimer.js) | Modular Elapsed Simulation Stopwatch & Formatter. Tracks active fire duration, formats zero-jitter tabular `MM:SS.ds` readouts (`00:14.3s`), and manages `PAUSED` / `WAITING` / `RUNNING` / `BURNOUT` timer states without adding code to `main.js`. |
| [`fireVFX.js`](file:///c:/Users/diego/Wildfire-sim.js/fireVFX.js) | Lightweight 3D Fire, Smoke, Ember, Explosion & Charring VFX system with `Low / Medium / High` VFX Quality scaling (`setQuality`), full Pause freeze-frame (`isPaused` + frozen `lastClockMs`), wind-leaning plumes, GPU particle pools, pooled `PointLight` firelight, and propane fireball shockwaves. |
| [`history.js`](file:///c:/Users/diego/Wildfire-sim.js/history.js) | Undo / Redo & Clean Slate History Manager (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`). Tracks object placements, deletions, sculpt strokes, and full-map Clean Slate wipes (stopping active audio and resetting timer). |
| [`ui.css`](file:///c:/Users/diego/Wildfire-sim.js/ui.css) | Master stylesheet covering the collapsible right drawer, Build/Sculpt/Clean Slate UI, Control compass & sliders, top-left 3D compass HUD, top-center playback + speed HUD, floating audio mute button, and DevTools overlays. |
| [`.gitignore`](file:///c:/Users/diego/Wildfire-sim.js/.gitignore) | Git ignore rules excluding `node_modules/`, `.env*`, OS/IDE metadata, logs, and temporary Blender backup files (`*.blend1`). |
| [`package.json`](file:///c:/Users/diego/Wildfire-sim.js/package.json) | Node project configuration containing `npm start` and `npm run dev` hosting scripts using `serve`. |

---

## 3. Component Details & Features

### 3.1. 3D WebGL Viewport (`main.js`)
- **Grid Mesh**: Continuous 12×12 `PlaneGeometry` terrain mesh subdivided into 36×36 segments (1,369 vertices) with a clean 12×12 green wireframe line overlay (`#00ff00`).
- **Orbit Controls**: Left-click orbit, scroll-wheel zoom, and right-click pan without drift. Automatically locked during active sculpting, object drag-stamping, and right-click drag deletion.
- **Lighting**: Ambient light (`0.4`), directional sunlight (`0.8`), plus up to 4 dynamically clustered warm orange `PointLight` sources managed by `fireVFX.js`.
- **Delta-Timed Loop**: Computes clamped frame `dt` (`0..0.1s`) each `requestAnimationFrame` to drive `fireSim.update(dt, frameNow)`, `compassGizmo.update(frameNow)`, and `devTools.update(frameNow)`.

### 3.2. Collapsible Side Panel (`ui.js`)
- **Expand/Collapse Drawer**: Slides smoothly off-screen (`translateX(100%)`) via the floating blue toggle button (arrow points RIGHT when open, LEFT when collapsed).
- **Cylinder Mode Switch**: Semi-transparent cyan pill switch toggling between **Build** and **Control** panels.

### 3.3. Build Palette, Sculpting UI & Clean Slate (`buildMode.js` & `sculptMode.js`)
- **15-Item Palette Grid**:
  - **Vegetation**: Tree (`tree`), Brush (`brush`), Log (`log`), Wildflower (`wildflower`), Tall Grass (`tallgrass`), Slash Pile (`slashpile`), Log Pile (`logpile`).
  - **Structures & Hazards**: House (`house`, 3 variants `house1–3.glb`), Fire Station (`firestation`), Propane Tank (`propane`), Campfire (`campfire`).
  - **Firebreaks & Infrastructure**: Boulder (`boulder`), Rock Wall (`rockwall`), Road (`road`), Helipad (`helipad` composite `helipad.glb` + `helicopter.glb`).
- **Integrated Sculpting Panel**: Green `+` (Raise) & Red `−` (Lower) circular buttons, Strength slider (`1%–100%`), and 5-step snapping Radius slider (`1–5`).
- **Clean Slate Button**: Full-width red `🗑️ Clean Slate` button at the bottom of Build Mode using a **2-click confirmation** (`⚠️ Click again to confirm`, auto-disarming after `3.2s`) to wipe all placed objects, flatten all terrain sculpting to `Y = 0`, and reset fire VFX—while remaining fully undoable via `Ctrl+Z`.

### 3.4. 3D Real-Time Terrain Sculpting Engine (`sculpt.js`)
- **Linear Falloff Deformation**: Applies $\text{falloff} = 1 - \frac{\text{distance}}{\text{radius}}$ within the active brush world radius, updating vertex normals, `boundingSphere`, and the 12×12 green grid lines in real time.
- **Dynamic Terrain Hugging Trigger**: Calls `objectManager.updatePlacedObjectsPositionAndOrientation()` whenever vertices deform.
- **Stroke-Level Snapshots**: Captures compact `Float32Array` vertex height snapshots (`captureHeights()` / `applyHeights()`) at the start and end of each continuous sculpt drag so `1` drag stroke = `1` `Ctrl+Z` step.

### 3.5. 3D Object Placement & Grid Manager (`objects.js`)
- **12×12 Cell Registry**: Tracks `{ hasObject, mesh, type, houseVariantIndex, cellX, cellZ, worldX, worldZ, randomYRotation, randomYScale }`.
- **Direct Left-Click Stamping & Right-Click Deletion**: Left-click places or drag-stamps objects onto empty cells (turning preview red on occupied cells to prevent stacking); right-click deletes occupied cells without losing active tool selection.
- **Surface Alignment & Randomization**: Aligns non-tree items to local terrain surface normals while keeping trees vertical (`0.75x–1.35x` random Y scale on trees, `360°` random Y rotation on brush/log, `90°` `R`-key rotation on other items).
- **Exact Spec Serialization**: Preserves exact `houseVariantIndex`, `randomYRotation`, and `randomYScale` across Undo/Redo and Clean Slate restoration.

### 3.6. Simulation Control Panel (`controlMode.js`)
- **Interactive 360° SVG Wind Compass**: Draggable cyan rod (`90° N` default, `0° E`) with live degree + 8-point cardinal badge.
- **Bi-Directional Sliders & Numeric Inputs**:
  - **Temperature**: `750°F – 1472°F` (Default: `1111°F`)
  - **Humidity**: `0% – 100%` (Default: `50%`)
  - **Wind Speed**: `2 km/h – 50 km/h` (Default: `26 km/h`)
  - **Fuel Moisture Content**: `2% – 35%` (Default: `18.5%`)

### 3.7. Top-Left 3D Viewport Compass & Wind Gizmo (`compassGizmo.js`)
- **Blender-Style Camera Sync**: Rotates `N/E/S/W` cardinal orbs and horizon ring via inverse `camera.quaternion`, projects the live 3D wind vector arrow with speed-scaled pulse dots, and supports drag-orbiting and click-axis camera snapping.

### 3.8. Developer Tools Overlay (`devTools.js`)
- **Toggle Keybind**: Backtick / Tilde (`` ` `` / `~`), ignored when typing inside `<input>` elements.
- **Constant-Screen-Size Grid Coordinates**: Full-viewport 2D canvas projecting plain grey outer border headers (`A–L` West-to-East, `1–12` North-to-South) and all 144 inner square labels (`A1–L12`) onto sculpted 3D terrain elevations without perspective text shrinkage.
- **Live Variables Readout**: Plain grey readout below the top-left compass displaying live Temperature, Humidity, Wind Direction, Wind Speed, Fuel Moisture, and `Elapsed Time` (`00:14.3s`).
- **Scrollable 144-Square Object & Fire Detector**: Compact scrollable list (`A1..L12`, wheel/drag isolated from camera) reporting what object sits on every coordinate alongside live fire status and spread timestamps (`[UNBURNED]`, `[320/500°F]`, `[BURNING 18.2s @4.1s]`, `[BURNED @4.1s–39.1s]`, `[FIREBREAK]`, or `Empty`).
- **3×3 Animated Wavy 3D Wind Arrows**: 9 depth-sorted floating 3D wind stream arrows hovering above local sculpted terrain, featuring animated sine-wave shafts and glowing pulse dots scaled by `windSpeed`, tapering smoothly into **stationary directional arrowheads** locked along `windAngle`.

### 3.9. Modular Wildfire Simulation Engine & Playback HUD (`fireSim.js`)
- **Strict Placed-Object Scope**: Empty grid squares remain `null`—they receive zero stats, never accumulate heat, and never ignite or conduct fire.
- **Base Object Stats** (calibrated to `1111°F`, `50%` Humidity, `18.5%` Fuel Moisture, `26 km/h`, `90° N`):

| Object ID | Ignition (`°F`) | Fuel (`s`) | Heat (`°F/s`) | Moisture Sens. | Firebreak | Flags |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `tallgrass` | 400 | 5 | 90 | 1.5 | `false` | — |
| `wildflower` | 420 | 4 | 75 | 1.5 | `false` | — |
| `slashpile` | 480 | 14 | 180 | 1.0 | `false` | — |
| `brush` | 500 | 12 | 130 | 1.1 | `false` | — |
| `tree` | 580 | 35 | 170 | 0.7 | `false` | — |
| `log` | 600 | 25 | 140 | 1.0 | `false` | — |
| `logpile` | 620 | 45 | 210 | 1.0 | `false` | — |
| `house` | 680 | 60 | 240 | 0.5 | `false` | — |
| `firestation` | 780 | 75 | 200 | 0.3 | `false` | — |
| `propane` | 450 | 2 | 550 | 0.0 | `false` | `explosive: true` |
| `campfire` | 0 | 300 | 120 | 0.0 | `false` | `autoIgnite: true` |
| `boulder`, `rockwall`, `road`, `helipad` | `Infinity` | 0 | 0 | 0.0 | `true` | — |

- **Live Environmental Modifier Formulas**:
  - **Effective Ignition Threshold**: $\text{baseIgnition} \times \left(1 + \frac{\text{fuelMoisture} - 18.5}{35} \cdot \text{sensitivity}\right) \times \left(1 + \frac{\text{humidity} - 50}{200}\right)$
  - **Effective Heat Output**: $\text{baseHeat} \times \frac{\text{temperature}}{1111} \times \left(1 - \frac{\text{humidity} - 50}{250}\right)$
  - **Effective Fuel Load**: $\text{baseFuel} \times \left(1 + \frac{\text{fuelMoisture} - 18.5}{80}\right)$
  - **Directional Wind, Diagonal & Slope Heat Transfer**: Converts `windAngle` (`90° = -Z`, `0° = +X`) to a 2D unit vector, dots with each of the 8 neighbor directions (`alignment`), multiplies by $\max\left(0.3,\ 1 + \text{alignment} \cdot \frac{\text{windSpeed}}{25}\right)$ (`3.0x` downwind at `50 km/h`, `0.3x` upwind), scales diagonals by $1/\sqrt{2}$, and applies a clamped sculpted terrain uphill/downhill slope factor.
  - **Passive Cooling**: Unburned objects receiving zero neighbor heat cool at `22 °F/sec` back toward `0`.
  - **Propane Detonation**: Igniting `propane` triggers an immediate 2-cell (`dist <= 2.5`) radial blast heat burst capable of igniting nearby fuels and chain-detonating adjacent propane tanks.
- **Top-Center Playback & Timer HUD (`#sim-playback-hud`)**: Houses the status badge (`PAUSED` / `WAITING` / `RUNNING` / `BURNOUT`), live `MM:SS.ds` stopwatch readout, **▶ Play / ⏸ Pause**, and **↺ Reset** buttons. Campfires flicker idly while paused; **Reset** resets `elapsedTime` to `00:00.0s` and restores all placed objects to unburned/uncharred full-height state without deleting placements.

### 3.10. 3D Fire, Smoke, Ember, Explosion & Charring VFX (`fireVFX.js`)
- **Layered Additive Flame Plumes**: Per-burning-cell 3-sprite plumes (`#fff3a1` yellow-white core → `#ff6a00` orange body → `#cc1100` deep red tips) scaled by `effectiveHeatOutput` and leaning along `windDirection` × `windSpeed`.
- **GPU-Batched Particle Pools**: Two single-draw-call `THREE.Points` `ShaderMaterial` pools (`900` additive particles for flame tongues, downwind embers, and blast sparks; `650` normal-blended particles for rising dark gray smoke and `3.6s` post-burn smolder wisps).
- **Clustered Dynamic Firelight**: Merges nearby burning cells into up to `4` pooled warm orange `THREE.PointLight` sources paired with per-instance cloned material emissive glow.
- **Explosive Flash & Charring**: Expanding fireball sphere + ground shockwave ring + 42 radial sparks on Propane Tank ignition; smooth material transition to `#1e1e1e` charcoal and gradual `Y`-scale height collapse on burned vegetation.

### 3.11. Undo / Redo & Clean Slate History System (`history.js`)
- **Keyboard Shortcuts**: `Ctrl+Z` / `Cmd+Z` to **Undo**, and `Ctrl+Y` or `Ctrl+Shift+Z` / `Cmd+Shift+Z` to **Redo** (automatically ignored inside focused `<input>` elements).
- **Action Granularity**:
  - `place_object` & `delete_object`: `1` individual object placed or right-click deleted per undo step.
  - `sculpt`: `1` complete mouse-drag sculpt stroke per undo step.
  - `clean_slate`: Resets the simulation timer to `00:00.0s` and wipes the map; pressing `Ctrl+Z` restores the entire sculpted terrain heightmap, every placed object across all 144 grid cells, and the pre-wipe elapsed timer value.

### 3.12. Elapsed Simulation Timer & Smart Auto-Stop (`simTimer.js`)
- **Tabular Stopwatch Formatting**: Formats active simulation time as `MM:SS.ds` (e.g., `00:14.3s`, `01:05.2s`) using integer-tenths math (avoiding `00:60.0s` rollover glitches) and monospace `font-variant-numeric: tabular-nums` styling so digits never jitter horizontally.
- **Smart Auto-Stop & Wait-for-Fire**:
  - **Hold Until Ignition (`WAITING`)**: Clicking **Play** before placing an ignition source holds the stopwatch at `00:00.0s` until a burning object (such as a Campfire) is placed, then automatically transitions to `RUNNING`.
  - **Exact Burnout Freeze (`BURNOUT`)**: When the final burning object on the grid extinguishes (`0` cells `BURNING`), the simulation automatically pauses and clamps `elapsedTime` to the exact sub-frame interpolated burnout timestamp so total run duration can be recorded without manual reaction-time error.
- **Per-Cell Spread Logging**: Records `ignitedAt` and sub-frame `burnedAt` timestamps on every ignited object, surfaced live in DevTools (`[BURNING 18.2s @4.1s]` → `[BURNED @4.1s–39.1s]`).

### 3.13. Upgraded 3D Blender Assets & Exploded Propane Variant (`Models/*.glb`)
- **Full Scene Mesh Upgrade**: Upgraded all 18 Blender scene assets in `Wild-fire_mesh.blend` while preserving original sizes, facing directions, color palettes, and origin-centered `.glb` exports (`doubleSided: true` materials):
  - `slashpile.glb` (`DryPile`): Natural dry-debris mound with mulch core, ~195 curled dry leaves, 55 pine needle clusters, and forked branches/twigs.
  - `pond.glb` (`Pond`): Glossy rippled blue water surface, 22 varied angular river stones, floating notched lily pads, and shore reeds/cattails.
  - `house1–3.glb`, `cabin.glb`, `helipad.glb`: Foundations, clapboard siding / stacked notched log cabin walls, recessed doors & porch steps, multi-pane framed windows with shutters, shingled roofs, chimneys, and a fire-station helipad with ribbed roll-up bay door and yellow/white rooftop **`H`** landing pad.
  - `tree.glb`, `tallgrass.glb`, `brush.glb`, `boulder.glb`, `rockwall.glb`, `wildflower.glb`, `campfire.glb`, `log.glb`, `logpile.glb`, `propane.glb`: Multi-tiered conifer, arching grass blades, faceted shrubs & stratified boulders, meadow wildflower patch, straight jagged-bark logs with concentric wood-ring ends, stone-ringed glowing-ember campfire, and detailed horizontal 500-gallon propane tank.
- **Exploded Propane Variant (`Models/exploded gasoline.glb`)**: Separate duplicated `ExplodedGasoline` mesh featuring a ruptured center hull with curled jagged steel petals, crisp deep charcoal-to-soot gradient across the tank ends, buckled legs, cracked concrete pads, and scattered debris. On detonation (`fireSim.processExplosionQueue`), `objectManager.setCellMeshVariant()` swaps the intact propane mesh to `explodedGasoline`, and `reset()` cleanly restores `propane`.

### 3.14. Animated Firefighting Helicopter System (`helicopterSystem.js`)
- **Seamless Rotor Loop (`Models/helicopter.glb`)**: Split `FireHeli` into a stylized low-poly uniform-scale fuselage with child `FireHeli_MainRotor` (360° Z-spin) and `FireHeli_TailRotor` (720° Y-spin) objects, exported across a seamless 25-frame (`1.0s`, zero dead frames) loop with `CYCLES` modifiers.
- **Lifecycle Animation Triggers**: `THREE.AnimationMixer` drives both rotor clips continuously whenever the helicopter is spooling up before takeoff (`SPIN_UP`), moving in any direction or hovering/dipping/dropping (`WAITING_FOR_WATER`, `FETCH_WATER`, `DIPPING`, `FLY_TO_TARGET`, `DROP_WATER`, `RTB`), and smoothly winding down on the helipad after landing (`SPIN_DOWN`).

### 3.15. Modular Web Audio Soundscape (`audio.js` & `assets/sounds/`)
- **13 Mixkit `.wav` Sound Effects**: Stored in `assets/sounds/` covering 4 dynamic loops (`fire_crackle`, `wind_ambience`, `helicopter_rotor`, `pond_boil`) and 9 contextual one-shots (`water_scoop`, `water_drop_hiss`, `propane_explosion`, `ignition_whoosh`, `structure_collapse`, `terrain_sculpt`, `build_place`, `build_delete`, `ui_click`) with pitch/volume jitter and cooldown throttling.
- **Dual `AudioContext` Architecture & Volume Control**: Separates simulation audio (`simCtx`) from UI/build/sculpt clicks (`uiCtx`) so Pausing calls `simCtx.suspend()` for sample-accurate freeze/resume of all loops and mid-flight one-shots while keeping UI clicks responsive. Default master ceiling is set to `0.95` (-5%), with live Master, SFX, and Wind Ambience volume controls plus a floating bottom-left **Sound / Muted** HUD button.

### 3.16. Playback Speed Controls, Freeze-Frame Pause & Cyber-Glass Main Menu (`menu.js`, `menu.css`, `presets.js`)
- **Speed Controls (`1x / 1.5x / 2x`)**: Segmented speed buttons in `#sim-playback-hud` uniformly scale `dt` and monotonic `vfxClockMs` across fire spread, heat, fuel burnout, helicopter flight/rotors, VFX particles, and the elapsed timer.
- **Complete Freeze-Frame on Pause**: Pausing freezes 100% of active flames, bridged fire fronts, smoke plumes, embers, explosions/shockwaves, water drops, pond steam, mesh emissive pulses (`lastClockMs`), helicopter motion/rotors, and all simulation audio until Play resumes.
- **Cyber-Glass Main Menu Overlay**: Translucent neon/ember overlay with rising red ember canvas, 180° sinusoidal background camera orbit around the plain terrain grid, `☰ Menu` button in the top playback bar, **Presets** modal (`presets.js` Plain-Grid placeholders ready for Phase 2 online/official presets), scrollable **Instructions Guide**, and `localStorage`-persisted **Settings** (live `6×6 / 12×12 / 24×24 / 32×32` Grid Size rebuild, Master/SFX/Wind Volume sliders, `Low / Medium / High` VFX Quality, and `Imperial / Metric` display units).

---

## 4. Local Development & Hosting

### Requirements
- Node.js (v14+ recommended)
- npm

### Running the App Locally
```bash
# Start the local server
npm start

# Or using python
python -m http.server 8000
```

Open `http://localhost:8000` in your browser.

---

## 5. Work Completed in Current Session

1. **Collapsible UI Panel, Cylinder Mode Switch & 15-Item Build Palette (`ui.js`, `buildMode.js`, `sculptMode.js`)**:
   - Built the collapsible right-hand drawer, **Build / Control** cylinder toggle, 15-item `.glb` build palette (with multi-variant houses and composite helipad), and Sculpting UI (`+` / `−`, Strength, 5-step Radius).
2. **Real-Time 3D Terrain Sculpting & Surface-Aligned Object Placement (`sculpt.js`, `objects.js`, `controlMode.js`)**:
   - Fixed tool state coordination, raycast `boundingSphere` updates, and capture-phase pointer locking; removed Shift-key requirements; added the flexing 12×12 green grid overlay, surface-normal slope alignment, terrain hugging, right-click deletion, and 360° draggable Control compass.
3. **Top-Left Blender-Style 3D Viewport Compass & Wind Gizmo (`compassGizmo.js`)**:
   - Added a camera-synced 3D compass in the top-left corner with depth-sorted `N/E/S/W` orbs, drag-to-orbit, click-axis view snapping, and a pulsing 3D wind vector arrow + live wind badge.
4. **Developer Tools Overlay (`devTools.js`)**:
   - Added Backtick (`` ` ``) toggleable DevTools featuring constant-screen-size plain grey `A–L` / `1–12` / `A1–L12` coordinates, a left-side plain grey Simulation Variables readout below the compass, a compact scrollable 144-coordinate Object & Fire-State Detector list, and a 3×3 grid of animated wavy 3D floating wind arrows with stationary arrowheads.
5. **Modular 3D Wildfire Simulation & GPU Fire/Smoke VFX (`fireSim.js`, `fireVFX.js`)**:
   - Implemented the placed-object-only wildfire simulation with exact base stats for all 15 items, live Control Mode modifier formulas, wind/diagonal/slope directional heat transfer, passive cooling, Propane Tank 2-cell radial blast explosions, top-center **Play / Pause / Reset** HUD, layered `#fff3a1`→`#ff6a00`→`#cc1100` wind-leaning plumes, GPU smoke/ember pools, pooled warm firelights, and `#1e1e1e` charcoal charring + vegetation collapse.
6. **Build Mode Clean Slate & `Ctrl+Z` / `Ctrl+Y` Undo-Redo System (`history.js`, `buildMode.js`, `sculpt.js`, `objects.js`)**:
   - Added a 2-click confirmation **Clean Slate** button at the bottom of Build Mode and a full 100-step Undo/Redo history manager covering individual object placements, right-click deletions, continuous sculpt drag strokes, and full Clean Slate wipes.
7. **Elapsed Simulation Timer, Smart Auto-Stop & DevTools Event Timestamps (`simTimer.js`, `fireSim.js`, `devTools.js`, `history.js`, `ui.css`)**:
   - Added a modular `MM:SS.ds` (`00:14.3s`) tabular stopwatch integrated into the top-center Play / Pause / Reset HUD without modifying `main.js`.
   - Implemented `WAITING` hold-at-zero behavior when Play is clicked before placing a fire, `BURNOUT` Smart Auto-Stop with sub-frame interpolated burnout clamping when the last flame extinguishes, `Elapsed Time` in the DevTools variables readout, and per-cell ignition/burnout timestamps (`@start` and `@start–end`) in the DevTools coordinate list.
8. **Full Blender 3D Asset Upgrade, Pond Export & Exploded Propane Swap (`Models/*.glb`, `objects.js`, `fireSim.js`)**:
   - Rebuilt `DryPile` (`slashpile.glb`) with leaves, pine needles, and branches; exported `Pond` (`pond.glb`); upgraded all 18 scene meshes (houses, log cabin, helipad, stylized fire helicopter, jagged-bark logs, conifer tree, tall grass, bush, stratified boulders, rock wall, wildflowers, campfire, and propane tank) while preserving sizes, directions, and color palettes.
   - Created a charcoaled `ExplodedGasoline` mesh (`Models/exploded gasoline.glb`) and wired live detonation mesh swapping (`setCellMeshVariant`) with automatic intact restoration on Reset.
9. **Seamless Helicopter Rotor Animation (`helicopter.glb`, `helicopterSystem.js`, `objects.js`)**:
   - Split `FireHeli` into uniform-scale body + child main/tail rotors with seamless 25-frame (`1.0s`) `CYCLES` spin animations exported to `helicopter.glb`, wired via `THREE.AnimationMixer` across `SPIN_UP`, full-flight movement/hover/dip/drop/RTB, and `SPIN_DOWN`.
10. **Comprehensive Modular Web Audio System (`audio.js`, `assets/sounds/*.wav`, `ui.css`)**:
    - Downloaded 13 free Mixkit `.wav` sound effects into `assets/sounds/` and built a dual-`AudioContext` Web Audio manager with dynamic fire/wind/helicopter/pond-boil loops, 9 contextual one-shots, autoplay unlock, sample-accurate Pause suspend/resume, `-5%` default master volume (`0.95`), Master/SFX/Wind sliders, and a floating HUD mute toggle.
11. **1x/1.5x/2x Speed Controls, Full Pause Freeze-Frame & Cyber-Glass Main Menu (`menu.js`, `menu.css`, `presets.js`, `fireSim.js`, `fireVFX.js`, `sculpt.js`, `controlMode.js`)**:
    - Added `1x / 1.5x / 2x` speed controls and `☰ Menu` button to `#sim-playback-hud`, implemented 100% visual & audio freeze-frame on Pause, and built the translucent cyber-glass Main Menu with rising ember canvas, 180° grid showcase orbit, Presets modal, scrollable Instructions Guide, and `localStorage`-persisted Settings (dynamic `6×6`–`32×32` grid resize, audio volumes, `Low/Medium/High` VFX quality, and Imperial/Metric unit conversion).
12. **Phase 1 Git Initialization & `.gitignore`**:
    - Added `.gitignore`, initialized the Git repository on `main`, committed Phase 1 (`e2a69ed`), and connected remote `https://github.com/redeyesgoldendragon8-rgb/wildfire-sim-3d.git`.
