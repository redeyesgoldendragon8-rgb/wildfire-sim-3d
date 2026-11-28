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
| [`index.html`](file:///c:/Users/diego/Wildfire-sim.js/index.html) | Main entry point. Defines full-screen layout, CSS imports, and Three.js CDN importmap. |
| [`main.js`](file:///c:/Users/diego/Wildfire-sim.js/main.js) | Core 3D engine bootstrapper. Initializes Three.js scene, camera, renderer, `OrbitControls`, 12×12 terrain & grid overlay, `sculpter`, `objectManager`, `compassGizmo`, `fireVFX`, `fireSim`, `historyManager`, `devTools`, resize listener, and delta-timed render loop. |
| [`ui.js`](file:///c:/Users/diego/Wildfire-sim.js/ui.js) | Collapsible Right UI side panel manager. Manages drawer toggle animations, mode switching between **Build** and **Control**, and horizontal sliding track layout. |
| [`buildMode.js`](file:///c:/Users/diego/Wildfire-sim.js/buildMode.js) | Build Palette component. Displays the 15-item 3-column build grid, mounts `sculptMode.js`, and provides the 2-click confirmation **Clean Slate** button at the bottom of Build Mode. |
| [`sculptMode.js`](file:///c:/Users/diego/Wildfire-sim.js/sculptMode.js) | Terrain Sculpting UI component. Provides Green `+` (Raise) & Red `−` (Lower) circular tool buttons, Strength slider (1%–100%), and 5-step snapping Radius slider (1–5). |
| [`sculpt.js`](file:///c:/Users/diego/Wildfire-sim.js/sculpt.js) | Real-time 3D Terrain Sculpting engine. Handles raycasting, linear falloff vertex deformation, cyan cursor ring, 12×12 green wireframe synchronization, object terrain-hugging triggers, and stroke-level `Float32Array` snapshots for `Ctrl+Z`. |
| [`objects.js`](file:///c:/Users/diego/Wildfire-sim.js/objects.js) | 3D Object Placement, Grid Data & Terrain Hugging Manager. Loads 20 `.glb` models, manages ghost previews, 12×12 cell registry, left-click stamping, right-click deletion, surface normal alignment, house variant preservation, and per-object undo/redo hooks. |
| [`controlMode.js`](file:///c:/Users/diego/Wildfire-sim.js/controlMode.js) | Simulation Control Panel component. Features a 360° interactive SVG wind compass (`90° N` default) and bi-directionally synced sliders/inputs for Temperature, Humidity, Wind Speed, and Fuel Moisture Content. |
| [`compassGizmo.js`](file:///c:/Users/diego/Wildfire-sim.js/compassGizmo.js) | Top-left Blender-style 3D viewport compass & wind direction gizmo. Syncs in 3D with camera orientation, renders depth-sorted `N/E/S/W` orbs, shows the live 3D wind vector arrow + readout badge, and supports drag-to-orbit & click-axis snapping. |
| [`devTools.js`](file:///c:/Users/diego/Wildfire-sim.js/devTools.js) | Developer Tools overlay toggled with `` ` `` (Backtick/Tilde). Renders constant-screen-size plain grey `A–L` / `1–12` / `A1–L12` grid coordinates, left-side live variable + `Elapsed Time` readout, compact scrollable 144-cell object & timestamped fire-state detector list, and a 3×3 grid of animated wavy 3D wind arrows with stationary directional arrowheads. |
| [`fireSim.js`](file:///c:/Users/diego/Wildfire-sim.js/fireSim.js) | Modular grid-based Wildfire Simulation engine & top-center **Play / Pause / Reset + Timer** HUD. Implements base stats for all 15 palette items, live Control Panel formulas, wind/diagonal/slope heat transfer, passive heat cooling, Propane Tank 2-cell radial blast chain explosions, and Smart Auto-Stop burnout detection. |
| [`simTimer.js`](file:///c:/Users/diego/Wildfire-sim.js/simTimer.js) | Modular Elapsed Simulation Stopwatch & Formatter. Tracks active fire duration, formats zero-jitter tabular `MM:SS.ds` readouts (`00:14.3s`), and manages `PAUSED` / `WAITING` / `RUNNING` / `BURNOUT` timer states without adding code to `main.js`. |
| [`fireVFX.js`](file:///c:/Users/diego/Wildfire-sim.js/fireVFX.js) | Lightweight 3D Fire, Smoke, Ember, Explosion & Charring VFX system. Renders 3-layer wind-leaning additive flame plumes, GPU-batched flame/smoke/ember/spark particle pools, clustered warm `PointLight` firelight, propane fireball shockwaves, `#1e1e1e` charcoal charring, and vegetation height collapse. |
| [`history.js`](file:///c:/Users/diego/Wildfire-sim.js/history.js) | Undo / Redo & Clean Slate History Manager (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`). Tracks individual object placements, right-click deletions, full sculpt drag strokes, and full-map Clean Slate wipes (including elapsed timer reset/restore). |
| [`ui.css`](file:///c:/Users/diego/Wildfire-sim.js/ui.css) | Master stylesheet covering the collapsible right drawer, Build/Sculpt/Clean Slate UI, Control compass & sliders, top-left 3D compass HUD, top-center playback HUD, and DevTools overlays. |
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
