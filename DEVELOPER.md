# Wildfire Sim 3D — Version 1.0 Developer Documentation

## 1. Overview & Architecture

**Wildfire Sim 3D** (v1.0) is an interactive, browser-native 3D wildland fire physics sandbox, terrain builder, aerial firefighting simulator, and cloud scenario-sharing platform. Built with vanilla ES Modules, Three.js, Web Audio API, and Supabase, the application runs with zero build-step overhead locally and in production.

### Core System Layers
1. **3D Viewport & Sandbox Builder (`main.js`, `sculpt.js`, `objects.js`, `history.js`)**:
   - Supports dynamic square grid sizes (**`6×6`**, **`12×12`**, **`24×24`**, and **`32×32`**) with real-time linear-falloff terrain sculpting, live green wireframe grid conformity, 15 custom `.glb` placeable assets, slope-aware foundation skirts vs. surface-hugging orientation, and a 100-step `Ctrl+Z` / `Ctrl+Y` Undo/Redo + 2-click **Clean Slate** history stack.
2. **Wildfire Physics, Aerial Firefighting & GPU VFX (`fireSim.js`, `fireVFX.js`, `helicopterSystem.js`, `simTimer.js`)**:
   - Operates strictly on placed objects (`null` empty cells never conduct or accumulate heat), scaling ignition thresholds, heat output, and burn duration live from Control Mode atmospheric sliders (`Temperature`, `Humidity`, `Wind Speed`, `Wind Direction`, `Fuel Moisture`).
   - Features coalescing multi-cell flame bridges, terrain-hugging ember carpets, Propane Tank 2-cell chain blasts + exploded wreckage mesh swapping, Pond dampening auras + steam evaporation, and autonomous Bambi Bucket firefighting helicopters with exclusive pond reservation locks and FIFO air-traffic holding queues.
3. **HUD, Audio & Inspection Layer (`ui.js`, `buildMode.js`, `sculptMode.js`, `controlMode.js`, `compassGizmo.js`, `devTools.js`, `audio.js`)**:
   - Collapsible right-hand **Build / Control** drawer, top-left Blender-style 3D camera/wind compass gizmo, top-center **Play / Pause / Reset / 1x–1.5x–2x Speed / Publish / Menu + Stopwatch** bar, Backtick (`` ` ``) Developer Tools coordinate & telemetry overlay, and a dual-`AudioContext` Web Audio soundscape with sample-accurate Pause freeze-frame.
4. **Open-Center Main Menu, 360° Cloud Showcase & Supabase Backend (`menu.js`, `menu.css`, `presets.js`, `supabaseClient.js`)**:
   - Unobstructed open-center main menu framing a continuous 360° 3D showcase orbit, 60-second active-project idle auto-save to `localStorage`, non-repeating shuffled cloud preset showcase rotation, silent anonymous guest authentication, live Cloud Preset Library (`All` / `Official` / `Community` / `My Maps`), and Super Admin (`owner`) moderation + exclusive royal-gold UI/VFX theme.

### Tech Stack
- **Frontend**: HTML5, CSS3 (cyber-glass & dark glassmorphism themes), Vanilla JavaScript (ES Modules via `<script type="importmap">`).
- **3D Rendering**: Three.js `v0.160.0` (`WebGLRenderer`, `PerspectiveCamera`, `OrbitControls`, `GLTFLoader`, `AnimationMixer`, custom `ShaderMaterial` GPU particle pools, layered additive `Sprite` plumes, pooled `PointLight` clusters).
- **Audio**: Native Web Audio API (`AudioContext` × 2 for independent simulation freeze-frame vs. responsive UI clicks) + 13 `.wav` assets.
- **Cloud Backend & Auth**: Supabase (`@supabase/supabase-js` v2 via jsDelivr ESM CDN) — PostgreSQL (`public.presets`, `public.user_roles`), Row Level Security (RLS), Silent Anonymous Auth, and Email/Password Owner Auth.
- **Hosting & CI/CD**: GitHub (`wildfire-sim-3d`) → Vercel static production pipeline (`wildfire-sim-3d.vercel.app`), plus local static hosting via `npx serve .`.

---

## 2. Project File Map

| File | Role & Responsibilities |
| :--- | :--- |
| [`index.html`](file:///c:/Users/diego/Wildfire-sim.js/index.html) | Application entry point. Loads `ui.css` & `menu.css`, defines the Three.js `v0.160.0` CDN `importmap`, and boots `main.js`. |
| [`main.js`](file:///c:/Users/diego/Wildfire-sim.js/main.js) | Slim 3D engine bootstrapper. Initializes Silent Cloud Auth (`initSupabaseAuth()`), Three.js scene/camera/renderer, `OrbitControls`, terrain & grid meshes, `audio`, `sculpter`, `objectManager`, `compassGizmo`, `fireVFX`, `fireSim`, `historyManager`, `devTools`, `mainMenu`, Clean Slate draft clearing, and the delta-timed render loop. |
| [`supabaseClient.js`](file:///c:/Users/diego/Wildfire-sim.js/supabaseClient.js) | Supabase client & authentication manager. Establishes persistent silent guest sessions (`signInAnonymously()`), checks `public.user_roles` (`role === 'owner'`), exposes reactive `onAuthStateChanged()` listeners, and provides `signInAsOwner()` / `signOutToGuest()`. |
| [`presets.js`](file:///c:/Users/diego/Wildfire-sim.js/presets.js) | Cloud Preset Library service, 4 built-in Plain Grid starter templates (`6×6`, `12×12`, `24×24`, `32×32`), clean unburned map blueprint serializer (`serializeCurrentMap()`), full scenario loader (`applyPresetRecord()`), and Supabase CRUD (`fetchCloudPresets`, `publishCloudPreset`, `toggleCloudPresetOfficial`, `deleteCloudPreset`). |
| [`menu.js`](file:///c:/Users/diego/Wildfire-sim.js/menu.js) | Open-center Main Menu, 360° background showcase controller, 60-second idle `localStorage` draft auto-save & startup recovery, Fisher–Yates non-repeating cloud preset shuffle queue, Cloud Presets browser modal, Publish Preset modal, Instructions Guide, Settings, and Super Admin (`isOwner`) moderation + Golden Owner theme/sparks. |
| [`menu.css`](file:///c:/Users/diego/Wildfire-sim.js/menu.css) | Stylesheet for the open-center Main Menu layout, `#menu-showcase-veil` crossfades, ember canvas, cyber-glass sub-modals, Cloud Preset cards/tabs/filters, Publish form, Owner Access login, and the `body.owner-theme` royal gold visual override. |
| [`fireSim.js`](file:///c:/Users/diego/Wildfire-sim.js/fireSim.js) | Grid-based Wildfire Simulation engine & top-center **Play / Pause / Reset / 1x–1.5x–2x Speed / Publish / Menu + Stopwatch** HUD. Computes live effective ignition/heat/fuel formulas, wind/slope/diagonal heat transfer, Pond dampening & evaporation, water-drop retardant buffs, Propane 2-cell radial blasts, dynamic grid resizing, and Smart Auto-Stop. |
| [`fireVFX.js`](file:///c:/Users/diego/Wildfire-sim.js/fireVFX.js) | GPU-batched 3D Fire, Smoke, Ember, Steam, Water-Drop & Explosion VFX engine. Includes coalescing adjacent-cell flame bridges & crown-fire tongues, terrain-hugging ground ember carpets (`2.5s` post-burnout fade), `Low / Medium / High` VFX quality scaling, pooled warm `PointLight` clusters, `#1e1e1e` charring, and complete Pause freeze-frame. |
| [`helicopterSystem.js`](file:///c:/Users/diego/Wildfire-sim.js/helicopterSystem.js) | Autonomous Wildland Firefighting Helicopter physics & AI. Features tilt-to-move pitch/roll/yaw aerodynamics, `THREE.AnimationMixer` main/tail rotor animations, `>= 45 km/h` high-wind safety grounding, 3-tier target triage (`House/Cabin` → `Propane` → `Downwind Front`), exclusive `reservedByHelicopterId` pond locks, and FIFO `WAITING_FOR_WATER` standoff hover queues. |
| [`objects.js`](file:///c:/Users/diego/Wildfire-sim.js/objects.js) | 3D Object Placement, Dynamic Grid (`6×6`–`32×32`) & Terrain Hugging Manager. Loads 19 `.glb` models with concurrency/retries, handles upright hillside seating (`0.35` blend + dynamic stone foundation skirts on `house`, `cabin`, `helipad`) vs. surface-hugging slope alignment (`campfire`, `pond`, `rockwall`, `log`, `logpile`), ghost previews, right-click deletion, and `explodedGasoline` mesh swapping. |
| [`sculpt.js`](file:///c:/Users/diego/Wildfire-sim.js/sculpt.js) | Real-time 3D Terrain Sculpting engine. Performs raycast linear-falloff vertex raising/lowering, normal/bounding-box/bounding-sphere updates, green grid-line synchronization across `6×6`–`32×32` meshes, live object terrain-hugging updates, and stroke-level `Float32Array` undo snapshots. |
| [`ui.js`](file:///c:/Users/diego/Wildfire-sim.js/ui.js) | Collapsible right-hand sidebar drawer and horizontal **Build / Control** cylinder mode switcher. |
| [`buildMode.js`](file:///c:/Users/diego/Wildfire-sim.js/buildMode.js) | 15-item 3-column Build Palette, mounts `sculptMode.js`, and provides the 2-click confirmation `🗑️ Clean Slate` button. |
| [`sculptMode.js`](file:///c:/Users/diego/Wildfire-sim.js/sculptMode.js) | Sculpt UI controls: `+` (Raise) & `−` (Lower) buttons, Strength slider (`1%–100%`), and 5-step Radius slider (`1–5`). |
| [`controlMode.js`](file:///c:/Users/diego/Wildfire-sim.js/controlMode.js) | Atmospheric Control UI: 360° draggable SVG wind compass, Imperial/Metric display unit converter (`setUnits`), bi-directional sliders/inputs, and preset environment snapshot/restore (`getEnvironmentSnapshot` / `applyEnvironmentSnapshot`). |
| [`compassGizmo.js`](file:///c:/Users/diego/Wildfire-sim.js/compassGizmo.js) | Top-left Blender-style 3D viewport orientation compass & live 3D wind vector gizmo with drag-to-orbit and click-axis camera snapping. |
| [`devTools.js`](file:///c:/Users/diego/Wildfire-sim.js/devTools.js) | Backtick (`` ` ``) Developer Tools overlay supporting `6×6`–`32×32` grids (`A1`–`AF32`), constant-screen-size 3D coordinate labels, live atmospheric & timer readout, scrollable per-cell object/fire/helicopter status list, and 3×3 wavy 3D wind stream arrows. |
| [`simTimer.js`](file:///c:/Users/diego/Wildfire-sim.js/simTimer.js) | Tabular `MM:SS.ds` (`00:14.3s`) elapsed fire stopwatch with `PAUSED`, `WAITING`, `RUNNING`, and `BURNOUT` states. |
| [`history.js`](file:///c:/Users/diego/Wildfire-sim.js/history.js) | 100-step `Ctrl+Z` / `Ctrl+Y` (`Ctrl+Shift+Z`) Undo/Redo manager for object placement, deletion, sculpt strokes, and Clean Slate wipes. |
| [`audio.js`](file:///c:/Users/diego/Wildfire-sim.js/audio.js) | Dual-`AudioContext` Web Audio sound manager driving 4 ambient/state loops and 9 randomized/throttled one-shot `.wav` effects in `assets/sounds/`. |
| [`ui.css`](file:///c:/Users/diego/Wildfire-sim.js/ui.css) | Core stylesheet for the right sidebar, Build/Sculpt/Control widgets, top playback HUD bar, 3D compass HUD, audio mute button, and DevTools panel. |
| [`package.json`](file:///c:/Users/diego/Wildfire-sim.js/package.json) | Local dev scripts (`npm start` / `npm run dev` → `npx -y serve .`). |
| [`.gitignore`](file:///c:/Users/diego/Wildfire-sim.js/.gitignore) | Excludes `node_modules/`, `.env*`, OS/IDE metadata, logs, and `*.blend1` backups. |

---

## 3. Main Menu & 360° Cloud Showcase System

### 3.1. Open-Center Layout (`menu.js` & `menu.css`)
- **Unobstructed 3D Center**: `.menu-shell` uses a full-viewport pointer-pass-through flex layout with **no** outer card background or default backdrop blur on `#main-menu-overlay` (only a subtle edge vignette + rising ember particle canvas), keeping the rotating 3D terrain showcase completely sharp in the middle of the screen.
- **Top-Center Cluster (`.menu-top-cluster`)**: Displays the `🔥 Wildland Fire Physics Sandbox` eyebrow pill, `WILDFIRE SIM` gradient title, subtitle, wide `▶ Play (Sandbox)` button (`376px`), and `Active Sandbox Grid` status pill.
- **Bottom 3-Button Arc (`.menu-bottom-arc`)**: Frames the lower viewport across a `760px` span with `📖 Instructions Guide` (bottom-left) and `⚙️ Settings` (bottom-right) elevated `20px` above `🗺️ Presets` (bottom-center).
- **Smooth Modal Transitions**: Opening `Presets`, `Publish`, `Instructions Guide`, or `Settings` adds `.submodal-active` on `.menu-shell` and `.submodal-open` on `#main-menu-overlay`, smoothly sliding/fading the floating clusters out while fading in a `5px` glass blur behind the centered `.menu-modal`.

### 3.2. 60-Second Active Project Idle Auto-Save & Recovery
- **Active Project Retention**: When a player opens `☰ Menu` while working on a sandbox map (`hasActiveSandboxProject() === true`, i.e., `>= 1` placed object or sculpted terrain vertex), their live project continues orbiting 360° in the background while an idle timer (`IDLE_AUTOSAVE_SECONDS = 60.0`) counts up (resetting on menu clicks/keypresses).
- **Automatic `localStorage` Draft Backup**: If the menu remains idle for `60s` without returning to the game, `saveSandboxDraftToLocal()` serializes `{ savedAt, gridSize, mapData }` into both `this.savedSandboxSnapshot` and `localStorage` (`wildfire_sim_autosave_draft_v1`), then smoothly crossfades the background into the 360° cloud preset showcase.
- **Seamless Restoration**:
  - Clicking **`▶ Play (Sandbox)`** runs `restoreUserSandboxFromShowcase()`, immediately restoring the player's exact grid size, sculpted hills, placed objects/rotations, and Control Mode weather settings (and clearing the temporary draft once live in the sandbox).
  - If the browser tab was closed during showcase mode, `tryRecoverDraftOnStartup()` automatically restores the saved draft onto the grid on the next visit.
  - Clicking **`+ Publish Current Map`** while showcase mode is active reads `captureUserSandboxMap()` from `savedSandboxSnapshot`, ensuring players always publish their own work rather than a showcased preset.
  - Explicitly loading a preset (`handleLoadPreset`), switching Grid Size in Settings, or confirming **Clean Slate** clears `wildfire_sim_autosave_draft_v1`.

### 3.3. Continuous 360° Orbit & Non-Repeating Cloud Preset Queue
- **360° Camera Orbit & Smooth Framing**: `MainMenu.update(dt)` advances `showcaseAnglePhase` continuously through $2\pi$ radians (`0.22 rad/s`) and exponentially interpolates camera radius and elevation whenever showcase presets change grid dimensions (`6×6`–`32×32`), without mutating the user's saved `settings.gridSize`.
- **Strict Cloud-Only Pool (`getEligibleShowcaseCloudPresets()`)**: Pulls exclusively from `public.presets` rows (`is_official === true` and `is_official === false`). The 4 built-in blank starter grids (`plain_6`, `plain_12`, `plain_24`, `plain_32`) are **strictly excluded**.
- **Fisher–Yates Shuffle with Zero Repeats (`refillShowcaseShuffleQueue()`)**:
  - Shuffles all eligible cloud presets into `this.showcaseQueue` and pops one preset every `14.0s` (`SHOWCASE_PRESET_DURATION`).
  - Never repeats a preset until every available cloud preset has been displayed once.
  - Includes cycle-boundary de-duplication (if `shuffled.length > 1` and `shuffled[0].id === lastShowcasedPresetId`, swaps index `0` with a random index `1..N-1` so back-to-back repeats never occur between rounds).
- **Scene Crossfade Veil (`#menu-showcase-veil`)**: Positioned at `z-index: 0` inside `#main-menu-overlay` (above the Three.js WebGL canvas, beneath `#menu-ember-canvas` and `.menu-shell`), fading `0 → 0.90 → 0` across swaps so menu buttons and rising embers stay crisp on top.

---

## 4. Supabase Cloud Backend, Auth & Super Admin Security

### 4.1. Silent Anonymous Guest Identity (`supabaseClient.js`)
- Connects to Supabase project `https://hinjgjljjxhcwzekhfal.supabase.co` via `@supabase/supabase-js` ESM CDN.
- On app load, `initSupabaseAuth()` calls `supabase.auth.getSession()`. If no session exists, it silently calls `supabase.auth.signInAnonymously()` so every visitor immediately receives a persistent `auth.uid()` UUID in `localStorage` without any sign-up friction.
- Role checks inside `onAuthStateChange` are deferred outside the synchronous GoTrue lock (`setTimeout(..., 0)`) to avoid session deadlocks.

### 4.2. Database Tables & `map_data` Blueprint Schema
1. **`public.presets`**:
   - `id` (`uuid`, primary key, default `gen_random_uuid()`)
   - `user_id` (`uuid`, references `auth.users(id)` — creator's anonymous or authenticated UUID)
   - `title` (`text`, up to 80 chars)
   - `description` (`text`, up to 280 chars)
   - `author_name` (`text`, defaults to `'Anonymous Survivor'`)
   - `grid_size` (`int4`: `6`, `12`, `24`, or `32`)
   - `map_data` (`jsonb`):
     ```json
     {
       "version": 1,
       "gridSize": 24,
       "heights": [0, 0.1425, ...],
       "objects": [
         {
           "cellX": 10,
           "cellZ": 12,
           "type": "cabin",
           "houseVariantIndex": null,
           "randomYRotation": 1.5708,
           "randomYScale": 1
         }
       ],
       "environment": {
         "windAngle": 90,
         "temperature": 1111,
         "humidity": 50,
         "windSpeed": 26,
         "fuelMoisture": 18.5
       }
     }
     ```
     *(Note: flat terrains omit vertex arrays with `heights: null` to keep payloads compact; scenarios always serialize as fresh unburned blueprints ready at `00:00.0s`.)*
   - `is_official` (`boolean`, default `false`)
   - `created_at` (`timestamptz`, default `now()`)

2. **`public.user_roles`**:
   - `user_id` (`uuid`, references `auth.users(id)`)
   - `role` (`text`, e.g., `'owner'`)

### 4.3. Row Level Security (RLS) & Access Control
- **`public.presets` Policies**:
  - **`SELECT`**: Publicly readable (`true`) so all players can browse and showcase Official & Community scenarios.
  - **`INSERT`**: Allowed for authenticated & anonymous sessions where `auth.uid() = user_id` (non-owners restricted to `is_official = false`; Owners may insert with `is_official = true`).
  - **`UPDATE`**: Restricted exclusively to Super Admin accounts present in `public.user_roles` with `role = 'owner'` (powers live `☆ Make Official` / `★ Unmark Official` promotion/demotion).
  - **`DELETE`**: Allowed when `auth.uid() = user_id` (players can delete their own published maps) **OR** when the caller has `role = 'owner'` in `public.user_roles` (Super Admin moderation across all presets).
- **`public.user_roles` Policies**:
  - Users can read their own role (`auth.uid() = user_id`); client-side mutations to `user_roles` are blocked.
- **XSS Hardening**: All user-submitted preset fields (`title`, `author_name`, `description`) are rendered strictly via DOM `textContent`, never raw `innerHTML`.

### 4.4. Super Admin (`isOwner`) Controls & Exclusive Golden Theme
- **Owner Sign-In / Sign-Out**: Discrete collapsible **`🔐 Owner Access`** panel at the bottom of **Settings** authenticates via `supabase.auth.signInWithPassword({ email, password })`. Clicking **Sign Out to Guest** (`signOutToGuest()`) signs out of the Owner account and immediately establishes a fresh silent anonymous session.
- **Owner Moderation Powers**:
  - Displays **`👑 OWNER / SUPER ADMIN`** badges in the Main Menu, Presets header, and Settings.
  - Unlocks the **`★ Official Showcase Map`** checkbox inside the Publish Preset modal.
  - Unlocks **`☆ Make Official` / `★ Unmark Official`** and **`🗑️ Delete`** (with 2-click inline confirmation) on every cloud preset card.
- **Exclusive Golden Owner Menu Theme (`body.owner-theme`)**:
  - **Golden Subtitle Flex**: Dynamically replaces the standard subtitle under `WILDFIRE SIM` with **`👑 ⭐ Hello there, master ⭐ 👑`** in a metallic gold gradient (`#FFF2A6 → #FFD700 → #FDB931 → #D4AF37`) with warm golden drop-shadow glow.
  - **All-Gold UI Override**: Overrides the title gradient, eyebrow badge, primary **Play (Sandbox)** button, secondary menu buttons, status pills, active filter tabs, and modal borders/glows with a royal gold palette while leaving regular users' red/orange/cyan theme 100% unchanged.
  - **Shimmering Golden Sparks**: Switches `stepEmbers(dt)` on `#menu-ember-canvas` from red/orange fire embers to shimmering `#FFE87C / #FFD700 / #FFA500` golden sparks whenever `isOwner === true`.

---

## 5. Wildfire Physics, Placement & Firefighting Reference

### 5.1. Base Object Stats (`fireSim.js`)
Calibrated to Control Mode midpoints (`Temperature = 1111°F`, `Humidity = 50%`, `Fuel Moisture = 18.5%`, `Wind Speed = 26 km/h`, `Wind Direction = 90° N`):

| Object ID | Ignition (`°F`) | Fuel (`s`) | Heat (`°F/s`) | Moisture Sens. | Firebreak | Special Mechanics |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `tallgrass` | 400 | 5 | 90 | 1.50 | `false` | Fast surface flash fuel |
| `wildflower` | 420 | 4 | 75 | 1.50 | `false` | Fast meadow fuel |
| `propane` | 450 | 2 | 550 | 0.00 | `false` | `explosive: true` (2-cell `780°F` radial blast + swaps to `explodedGasoline` mesh) |
| `slashpile` | 480 | 14 | 180 | 1.00 | `false` | Dry debris pile |
| `brush` | 500 | 12 | 130 | 1.10 | `false` | Random 360° Y rotation |
| `tree` | 580 | 35 | 170 | 0.70 | `false` | Random `0.75x–1.35x` Y height scale |
| `cabin` | 580 | 55 | 165 | 0.85 | `false` | Exposed timber structure; Tier 1 helicopter triage; hillside foundation skirt |
| `log` | 600 | 25 | 140 | 1.00 | `false` | Surface-hugging; random 360° Y rotation |
| `logpile` | 620 | 45 | 210 | 1.00 | `false` | Heavy surface-hugging timber stack |
| `house` | 680 | 60 | 240 | 0.50 | `false` | 3 `.glb` variants; Tier 1 helicopter triage; hillside foundation skirt |
| `pond` | 900 | 20 | 0 | 1.20 | `false` | `isWaterBody: true`; `+25%` (`1.25x`) ignition aura on 8 neighbors; `4` helicopter dips (`25%` each); boils into white steam |
| `campfire` | 0 | 300 | 120 | 0.00 | `false` | `autoIgnite: true`; surface-hugging stone ring; excluded from fire-front bridging/helicopter scramble when isolated |
| `boulder`, `rockwall`, `helipad` | `Infinity` | 0 | 0 | 0.00 | `true` | Non-flammable firebreaks (`helipad` spawns & anchors 1 firefighting helicopter) |

### 5.2. Slope Placement & Coalescing VFX
- **Upright Structures & Vegetation (`objects.js`)**: `house`, `cabin`, `helipad`, `boulder`, `propane`, `slashpile`, `tree`, `brush`, `tallgrass`, and `wildflower` remain strictly vertical (`up = (0, 1, 0)`), blending `0.35` (`maxSink = 0.14`) into hillsides with dynamic stone foundation plinths (`HouseFoundationSkirt`, `CabinFoundationSkirt`, `HelipadFoundationSkirt`).
- **Surface-Hugging Items (`objects.js`)**: `rockwall`, `pond`, `log`, `logpile`, and `campfire` align flush to sculpted terrain surface normals (`sampleTerrainNormal`) with crest-gap seating.
- **Coalescing Fire Fronts (`fireVFX.js`)**: Adjacent burning cells dynamically spawn connecting flame ribbons (`1.18` orthogonal / `0.88` diagonal span), surging crown-fire tongues, `+32%–34%` firestorm plume scaling, merged dark smoke columns, and hillside-aligned glowing ground ember carpets that fade smoothly over `2.5s` after burnout.

### 5.3. Multi-Helicopter Air-Traffic & Pond Triage (`helicopterSystem.js`)
- **Exclusive Pond Lock**: Each undried `pond` holds `reservedByHelicopterId` across `FETCH_WATER` transit and the `2.0s` Bambi Bucket dip (`25%` pond water per dip).
- **FIFO Holding Pattern**: Additional helicopters needing water enter `waterWaitQueue` (`WAITING_FOR_WATER`), hovering at collision-free angular standoff slots `~2.5` grid units away (`[HOLDING - POND BUSY]`) when unclaimed dips remain, and promoting in strict FIFO order the instant a lock releases.
- **Water Drop Retardant**: Releases a sky-blue droplet cascade into the wind, extinguishing `BURNING → UNBURNED` while preserving remaining fuel and applying a `12s` retardant buff (`1.5x` target ignition threshold, `1.2x` mist cooling + `35%` heat knockdown on 8 neighbors).

---

## 6. Local Development & Production Deployment Workflow

### 6.1. Running Locally
```bash
# Start local static server (serves ES modules, .glb models, and .wav audio on localhost:3000)
npm start
```
*(Use `Ctrl+Shift+R` hard refresh in browser after editing static `.js` or `.glb` files so `serve` bypasses cached modules.)*

### 6.2. GitHub & Vercel Production Pipeline
- **Git Repository**: [`https://github.com/redeyesgoldendragon8-rgb/wildfire-sim-3d.git`](https://github.com/redeyesgoldendragon8-rgb/wildfire-sim-3d.git) (`main` branch).
- **Vercel Production Deployment**: Connected directly to `origin/main` at **`https://wildfire-sim-3d.vercel.app`**.
- **Zero-Build Static Architecture**: Because all Three.js and Supabase dependencies load cleanly via native ES module CDN URLs (`jsdelivr`), pushing commits to `origin/main` triggers instant static deployment on Vercel with no bundler step required:
  ```bash
  git add .
  git commit -m "Wildfire Sim 3D v1.0"
  git push origin main
  ```
