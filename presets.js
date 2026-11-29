/**
 * presets.js - Phase 2 Cloud Preset Library, Built-in Starters, Map Serializer & Loader
 *
 * Handles:
 * - Built-in Plain Grid starter templates (6x6, 12x12, 24x24, 32x32)
 * - Live Supabase CRUD against public.presets (fetch, publish, toggle Official, delete)
 * - Clean unburned blueprint serialization & restoration (grid size, sculpted heights, objects, environment)
 */

import { supabase, ensureAuthenticatedUser, getAuthState } from './supabaseClient.js';

export const AUTHOR_STORAGE_KEY = 'wildfire_sim_author_name_v1';

export const PRESET_CATALOG = [
  {
    id: 'plain_6',
    title: 'Plain Grid — Compact',
    name: 'Plain Grid — Compact',
    author_name: 'Wildfire Sim',
    grid_size: 6,
    gridSize: 6,
    badge: '6×6',
    is_official: true,
    isBuiltIn: true,
    description: 'Compact flat terrain grid ideal for quick campfire, pond, and propane chain-reaction tests.',
    map_data: { version: 1, gridSize: 6, heights: null, objects: [], environment: null }
  },
  {
    id: 'plain_12',
    title: 'Plain Grid — Standard',
    name: 'Plain Grid — Standard',
    author_name: 'Wildfire Sim',
    grid_size: 12,
    gridSize: 12,
    badge: '12×12',
    is_official: true,
    isBuiltIn: true,
    description: 'Balanced standard sandbox grid for building forests, neighborhoods, helipads, and ponds.',
    map_data: { version: 1, gridSize: 12, heights: null, objects: [], environment: null }
  },
  {
    id: 'plain_24',
    title: 'Plain Grid — Valley',
    name: 'Plain Grid — Valley',
    author_name: 'Wildfire Sim',
    grid_size: 24,
    gridSize: 24,
    badge: '24×24',
    is_official: true,
    isBuiltIn: true,
    description: 'Expanded valley grid with room for multi-front wildfires, firebreaks, and multiple helipads.',
    map_data: { version: 1, gridSize: 24, heights: null, objects: [], environment: null }
  },
  {
    id: 'plain_32',
    title: 'Plain Grid — Wildland',
    name: 'Plain Grid — Wildland',
    author_name: 'Wildfire Sim',
    grid_size: 32,
    gridSize: 32,
    badge: '32×32',
    is_official: true,
    isBuiltIn: true,
    description: 'Large-scale wildland basin. Pair with Medium or Low VFX Quality for high framerates.',
    map_data: { version: 1, gridSize: 32, heights: null, objects: [], environment: null }
  }
];

export function getBuiltInPresets() {
  return PRESET_CATALOG;
}

/**
 * Serialize current sandbox terrain, placed objects (clean unburned blueprint), and Control Mode environment
 * into a compact JSON-serializable map_data payload.
 */
export function serializeCurrentMap({ objectManager, sculpter, ui } = {}) {
  const gridSize = (objectManager && objectManager.GRID_DIVISIONS) || 12;

  let heights = null;
  if (sculpter && typeof sculpter.captureHeights === 'function') {
    const rawHeights = sculpter.captureHeights();
    let hasSculpt = false;
    for (let i = 0; i < rawHeights.length; i++) {
      if (Math.abs(rawHeights[i]) > 1e-4) {
        hasSculpt = true;
        break;
      }
    }
    if (hasSculpt) {
      heights = Array.from(rawHeights, (v) => Math.round(v * 10000) / 10000);
    }
  }

  const rawObjects = objectManager && typeof objectManager.captureAllObjects === 'function'
    ? objectManager.captureAllObjects()
    : [];

  const objects = rawObjects.map((spec) => ({
    cellX: spec.cellX,
    cellZ: spec.cellZ,
    type: spec.type,
    houseVariantIndex: spec.houseVariantIndex !== undefined ? spec.houseVariantIndex : null,
    randomYRotation: Math.round((spec.randomYRotation || 0) * 10000) / 10000,
    randomYScale: Math.round((spec.randomYScale !== undefined ? spec.randomYScale : 1.0) * 10000) / 10000
  }));

  const environment = ui && ui.controlMode && typeof ui.controlMode.getEnvironmentSnapshot === 'function'
    ? ui.controlMode.getEnvironmentSnapshot()
    : null;

  return {
    gridSize,
    mapData: {
      version: 1,
      gridSize,
      heights,
      objects,
      environment
    }
  };
}

/**
 * Apply any built-in or cloud preset object cleanly to the live simulation
 */
export function applyPresetRecord(preset, ctx = {}) {
  if (!preset) return null;

  const mapData = preset.map_data && typeof preset.map_data === 'object' ? preset.map_data : {};
  const rawSize = Number(preset.grid_size || preset.gridSize || mapData.gridSize || 12);
  const gridSize = [6, 12, 24, 32].includes(rawSize) ? rawSize : 12;

  if (typeof ctx.applyGridSize === 'function') {
    ctx.applyGridSize(gridSize, { forceReset: true });
  }

  if (Array.isArray(mapData.heights) && mapData.heights.length > 0 && ctx.sculpter && typeof ctx.sculpter.applyHeights === 'function') {
    ctx.sculpter.applyHeights(Float32Array.from(mapData.heights));
  }

  if (mapData.environment && ctx.ui && ctx.ui.controlMode && typeof ctx.ui.controlMode.applyEnvironmentSnapshot === 'function') {
    ctx.ui.controlMode.applyEnvironmentSnapshot(mapData.environment);
  }

  const objects = Array.isArray(mapData.objects)
    ? mapData.objects
    : (Array.isArray(preset.objects) ? preset.objects : []);

  if (objects.length > 0 && ctx.objectManager && typeof ctx.objectManager.spawnObjectFromSpec === 'function') {
    for (let i = 0; i < objects.length; i++) {
      ctx.objectManager.spawnObjectFromSpec(objects[i]);
    }
    if (typeof ctx.objectManager.updatePlacedObjectsPositionAndOrientation === 'function') {
      ctx.objectManager.updatePlacedObjectsPositionAndOrientation();
    }
  }

  // Sync fresh unburned simulation state at 00:00.0s (campfires armed and ready)
  if (ctx.fireSim && typeof ctx.fireSim.reset === 'function') {
    const env = ctx.fireSim.readEnvironment();
    ctx.fireSim.syncGridWithObjects(env);
    ctx.fireSim.reset();
  }

  return preset;
}

/**
 * Backwards-compatible ID loader for built-in presets
 */
export function applyPreset(presetId, ctx = {}) {
  const found = PRESET_CATALOG.find((p) => p.id === presetId) || PRESET_CATALOG[1];
  return applyPresetRecord(found, ctx);
}

/**
 * Fetch all live cloud presets from public.presets (ordered with is_official first, then newest first)
 */
export async function fetchCloudPresets() {
  try {
    const { data, error } = await supabase
      .from('presets')
      .select('id, user_id, title, description, author_name, grid_size, map_data, is_official, created_at')
      .order('is_official', { ascending: false })
      .order('created_at', { ascending: false });

    if (error) {
      return { presets: [], error: error.message || 'Unable to load cloud presets.' };
    }
    return { presets: Array.isArray(data) ? data : [], error: null };
  } catch (err) {
    return { presets: [], error: err && err.message ? err.message : 'Network error loading presets.' };
  }
}

/**
 * Publish a serialized sandbox map to public.presets
 */
export async function publishCloudPreset({
  title,
  description,
  authorName,
  isOfficial = false,
  gridSize,
  mapData
} = {}) {
  const cleanTitle = (title || '').trim();
  if (!cleanTitle) {
    return { preset: null, error: 'Please enter a Map Title.' };
  }

  const cleanDesc = (description || '').trim() || 'Custom wildland fire scenario.';
  const cleanAuthor = (authorName || '').trim() || 'Anonymous Survivor';

  try {
    localStorage.setItem(AUTHOR_STORAGE_KEY, cleanAuthor);
  } catch (_) {}

  const user = await ensureAuthenticatedUser();
  if (!user || !user.id) {
    return {
      preset: null,
      error: 'Cloud guest session is unavailable. Enable Anonymous Sign-Ins in Supabase Auth or sign in.'
    };
  }

  const { isOwner } = getAuthState();
  const payload = {
    user_id: user.id,
    title: cleanTitle.slice(0, 80),
    description: cleanDesc.slice(0, 280),
    author_name: cleanAuthor.slice(0, 48),
    grid_size: [6, 12, 24, 32].includes(Number(gridSize)) ? Number(gridSize) : 12,
    map_data: mapData,
    is_official: Boolean(isOwner && isOfficial)
  };

  try {
    const { data, error } = await supabase
      .from('presets')
      .insert(payload)
      .select('id, user_id, title, description, author_name, grid_size, map_data, is_official, created_at')
      .single();

    if (error) {
      return { preset: null, error: error.message || 'Failed to publish preset.' };
    }
    return { preset: data, error: null };
  } catch (err) {
    return { preset: null, error: err && err.message ? err.message : 'Network error publishing preset.' };
  }
}

/**
 * Super Admin (Owner): Toggle is_official on any cloud preset
 */
export async function toggleCloudPresetOfficial(presetId, nextIsOfficial) {
  if (!presetId) return { preset: null, error: 'Missing preset ID.' };
  try {
    const { data, error } = await supabase
      .from('presets')
      .update({ is_official: Boolean(nextIsOfficial) })
      .eq('id', presetId)
      .select('id, user_id, title, description, author_name, grid_size, map_data, is_official, created_at')
      .single();

    if (error) {
      return { preset: null, error: error.message || 'Failed to update Official status.' };
    }
    return { preset: data, error: null };
  } catch (err) {
    return { preset: null, error: err && err.message ? err.message : 'Network error updating preset.' };
  }
}

/**
 * Delete a cloud preset (Owner can delete any preset; non-owner can delete own presets)
 */
export async function deleteCloudPreset(presetId) {
  if (!presetId) return { ok: false, error: 'Missing preset ID.' };
  try {
    const { error } = await supabase
      .from('presets')
      .delete()
      .eq('id', presetId);

    if (error) {
      return { ok: false, error: error.message || 'Failed to delete preset.' };
    }
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Network error deleting preset.' };
  }
}
