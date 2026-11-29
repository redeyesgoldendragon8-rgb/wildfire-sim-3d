import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RightUI } from './ui.js';
import { initSculpt, create12x12GridLines } from './sculpt.js';
import { initObjects } from './objects.js';
import { initCompassGizmo } from './compassGizmo.js';
import { initDevTools } from './devTools.js';
import { initFireVFX } from './fireVFX.js';
import { initFireSim } from './fireSim.js';
import { initHistory } from './history.js';
import { initAudio } from './audio.js';
import { initMainMenu } from './menu.js';
import { initSupabaseAuth } from './supabaseClient.js';

// ---------- Silent Cloud Identity & Role Check ----------
initSupabaseAuth();

// ---------- Modular Audio System ----------
export const audio = initAudio();

// ---------- UI Panel ----------
export const ui = new RightUI({
  title: 'Simulation Controls',
  width: '320px',
});

// ---------- Scene ----------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000); // black background

// ---------- Lighting ----------
const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
scene.add(ambientLight);

const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
dirLight.position.set(10, 20, 10);
scene.add(dirLight);

// ---------- Renderer ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

// ---------- Camera ----------
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  1000
);
camera.position.set(12, 12, 12);
camera.lookAt(0, 0, 0);

// ---------- Orbit Controls ----------
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = false;
controls.autoRotate = false;
controls.enableRotate = true;
controls.enableZoom = true;
controls.enablePan = true;
controls.mouseButtons = {
  LEFT: THREE.MOUSE.ROTATE,
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.PAN,
};
controls.target.set(0, 0, 0);
controls.update();

// ---------- Continuous 12x12 Terrain Mesh & Clean 12x12 Green Grid Overlay ----------
const GRID_SIZE = 12;     // 12x12 total size
const SEGMENTS = 36;      // 36x36 subdivisions for smooth sculpting

const terrainGeometry = new THREE.PlaneGeometry(GRID_SIZE, GRID_SIZE, SEGMENTS, SEGMENTS);
terrainGeometry.rotateX(-Math.PI / 2); // Lay flat on XZ plane

const terrainMaterial = new THREE.MeshPhongMaterial({
  color: 0x111116,
  shininess: 30,
  side: THREE.DoubleSide,
  flatShading: false
});

const terrainMesh = new THREE.Mesh(terrainGeometry, terrainMaterial);

// Clean 12x12 green grid line overlay (13 horizontal & 13 vertical lines)
const gridLinesGeo = create12x12GridLines(terrainGeometry);
const gridLinesMat = new THREE.LineBasicMaterial({ color: 0x00ff00 });
const gridLinesMesh = new THREE.LineSegments(gridLinesGeo, gridLinesMat);

scene.add(terrainMesh);
scene.add(gridLinesMesh);

// ---------- Initialize 3D Terrain Sculpter ----------
const sculpter = initSculpt({
  scene,
  camera,
  renderer,
  terrainMesh,
  gridLinesMesh,
  controls,
  ui,
  audio
});

// ---------- Initialize 3D Object Placement & Grid Manager ----------
const objectManager = initObjects({
  scene,
  camera,
  renderer,
  terrainMesh,
  controls,
  ui,
  sculpter,
  audio
});

// Cross-reference sculpter with objectManager for real-time terrain hugging & tool state coordination
sculpter.setObjectManager(objectManager);

// ---------- Initialize Top-Left 3D Compass & Wind Gizmo ----------
const compassGizmo = initCompassGizmo({
  camera,
  controls,
  ui
});

// ---------- Initialize Modular 3D Fire VFX & Wildfire Simulation ----------
export const fireVFX = initFireVFX({
  scene
});

export const fireSim = initFireSim({
  objectManager,
  ui,
  fireVFX,
  audio
});

// ---------- Initialize Undo / Redo & Clean Slate History Manager ----------
export const historyManager = initHistory({
  objectManager,
  sculpter,
  fireSim,
  fireVFX,
  ui,
  audio
});

sculpter.setHistoryManager(historyManager);
objectManager.setHistoryManager(historyManager);

// ---------- Initialize DevTools (Toggle with ` Backtick/Tilde) ----------
export const devTools = initDevTools({
  scene,
  camera,
  terrainMesh,
  objectManager,
  fireSim,
  ui
});

// ---------- Initialize Cyber-Glass Main Menu Overlay ----------
export const mainMenu = initMainMenu({
  camera,
  controls,
  sculpter,
  objectManager,
  fireSim,
  fireVFX,
  devTools,
  audio,
  ui,
  historyManager
});
fireSim.setOnOpenMenu(() => mainMenu.open());
fireSim.setOnOpenPublish(() => mainMenu.openPublishFromSandbox());

// Clear any stale auto-saved menu draft when player explicitly wipes the map via Clean Slate
if (ui && ui.buildMode) {
  const origCleanSlate = ui.buildMode.onCleanSlate;
  ui.buildMode.onCleanSlate = () => {
    mainMenu.clearSavedDraftStorage();
    if (typeof origCleanSlate === 'function') origCleanSlate();
  };
}

// ---------- Resize ----------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- Render Loop ----------
let lastFrameTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);

  const frameNow = typeof now === 'number' ? now : performance.now();
  const dt = Math.min(Math.max((frameNow - lastFrameTime) * 0.001, 0), 0.1);
  lastFrameTime = frameNow;

  if (mainMenu.isOpen) {
    mainMenu.update(dt);
  } else {
    controls.update();
  }
  fireSim.update(dt, frameNow);
  compassGizmo.update(frameNow);
  devTools.update(frameNow);
  renderer.render(scene, camera);
}
animate();
