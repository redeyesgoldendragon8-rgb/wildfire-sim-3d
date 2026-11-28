/**
 * presets.js - Modular Preset Catalog & Loader (Phase 1 Plain-Grid Placeholders -> Phase 2 Online/Official Presets)
 *
 * Designed as a clean, extensible data + loader contract so Phase 2 can fetch
 * official & community JSON presets without touching menu.js or main.js.
 */

export const PRESET_CATALOG = [
  {
    id: 'plain_6',
    name: 'Plain Grid — Compact',
    category: 'official',
    gridSize: 6,
    badge: '6×6',
    description: 'Compact flat terrain grid ideal for quick campfire, pond, and propane chain-reaction tests.',
    objects: [],
    heights: null
  },
  {
    id: 'plain_12',
    name: 'Plain Grid — Standard',
    category: 'official',
    gridSize: 12,
    badge: '12×12',
    description: 'Balanced standard sandbox grid for building forests, neighborhoods, helipads, and ponds.',
    objects: [],
    heights: null
  },
  {
    id: 'plain_24',
    name: 'Plain Grid — Valley',
    category: 'official',
    gridSize: 24,
    badge: '24×24',
    description: 'Expanded valley grid with room for multi-front wildfires, firebreaks, and multiple helipads.',
    objects: [],
    heights: null
  },
  {
    id: 'plain_32',
    name: 'Plain Grid — Wildland',
    category: 'official',
    gridSize: 32,
    badge: '32×32',
    description: 'Large-scale wildland basin. Pair with Medium or Low VFX Quality for high framerates.',
    objects: [],
    heights: null
  }
];

export const COMMUNITY_PLACEHOLDERS = [
  {
    id: 'community_slot_1',
    name: 'Official Scenarios',
    badge: 'Phase 2',
    description: 'Curated wildland-urban interface & canyon wind scenarios coming in Phase 2.'
  },
  {
    id: 'community_slot_2',
    name: 'Community Maps',
    badge: 'Phase 2',
    description: 'Shareable online community maps & custom terrain presets coming in Phase 2.'
  }
];

export function getPresets() {
  return PRESET_CATALOG;
}

export function getCommunityPlaceholders() {
  return COMMUNITY_PLACEHOLDERS;
}

/**
 * Apply a preset cleanly to the live simulation (resizes grid, clears previous state, spawns any preset objects)
 */
export function applyPreset(presetId, ctx = {}) {
  const preset = PRESET_CATALOG.find((p) => p.id === presetId) || PRESET_CATALOG[1];
  if (!preset) return null;

  if (typeof ctx.applyGridSize === 'function') {
    ctx.applyGridSize(preset.gridSize);
  }

  // Phase 2 hook: apply preset.heights and spawn preset.objects when populated
  if (preset.heights && ctx.sculpter && typeof ctx.sculpter.applyHeights === 'function') {
    ctx.sculpter.applyHeights(preset.heights);
  }
  if (Array.isArray(preset.objects) && preset.objects.length > 0 && ctx.objectManager) {
    preset.objects.forEach((spec) => {
      ctx.objectManager.spawnObjectFromSpec(spec);
    });
  }

  return preset;
}
