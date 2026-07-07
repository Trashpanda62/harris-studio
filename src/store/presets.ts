// S8 Presets — a starter pack of hardcoded "looks" plus user-saved custom
// presets. A preset is a PARTIAL GlobalEdits patch (never touches
// `transform` — geometry is per-photo framing, not a look) that gets
// MERGED into a photo's current edit-state on click, exactly once. Presets
// are NEVER auto-applied, never auto-batch, never re-applied live — see
// applyPreset() below and PhotoEditor.tsx's usage.
//
// Built-ins live in code (BUILTIN_PRESETS, immutable, isBuiltIn:true).
// Custom presets are user-saved via "Save current as new preset" and persist
// in a VAULT-WIDE `.cockpit/presets.json`, sibling to the session folders at
// the root of the granted Sessions\ directory handle (NOT inside any one
// session) — see SessionStore.listPresets/savePreset and
// LocalFsSessionStore's implementation.

import type { GlobalEdits } from './SessionStore'

export interface Preset {
  id: string
  name: string
  isBuiltIn: boolean
  edits: Partial<GlobalEdits>
}

/** Merge a preset's partial edits into an existing GlobalEdits state. Pure —
 * fields not present on the preset are left completely untouched. This is a
 * ONE-TIME merge (the caller applies it once, on click); the result is a
 * plain object the user can keep tweaking afterward like any other edit. */
export function applyPreset(current: GlobalEdits, preset: Preset): GlobalEdits {
  return { ...current, ...preset.edits }
}

// --- Starter pack: 7 looks, validated against Steve's 200 real edits for
// "Harris Signature" and approved per-slice for the rest (B2 in the plan).
// Every field below maps to an ACTUAL GlobalEdits field name (see
// SessionStore.ts) — no invented fields. Anything not mentioned in the
// preset spec is simply omitted here (Partial<GlobalEdits>), so
// applyPreset() leaves it at whatever the photo already has.

export const BUILTIN_PRESETS: Preset[] = [
  {
    id: 'harris-signature',
    name: 'Harris Signature',
    isBuiltIn: true,
    edits: {
      exposure: 6,
      contrast: 8,
      highlights: -10,
      shadows: 5,
      whites: -4,
      blacks: -8,
      temp: 8,
      tint: 0,
      vibrance: 10,
      saturation: -15,
      splitTone: { shadowHue: 200, shadowSat: 8, highlightHue: 40, highlightSat: 10, balance: 0 },
      clarity: 5,
      texture: 5,
      sharpen: { amount: 20, radius: 50, detail: 50 },
    },
  },
  {
    id: 'warm-farm',
    name: 'Warm Farm',
    isBuiltIn: true,
    edits: {
      exposure: 8,
      contrast: 10,
      highlights: -15,
      shadows: 10,
      temp: 18,
      tint: 2,
      vibrance: 15,
      saturation: -5,
      splitTone: { shadowHue: 210, shadowSat: 5, highlightHue: 35, highlightSat: 20, balance: 10 },
      vignette: { amount: 15, midpoint: 60, feather: 50, roundness: 50 },
      grain: { amount: 5, size: 40, roughness: 50 },
      clarity: 8,
      texture: 6,
    },
  },
  {
    id: 'bright-airy',
    name: 'Bright & Airy',
    isBuiltIn: true,
    edits: {
      exposure: 18,
      contrast: -5,
      highlights: -20,
      shadows: 20,
      whites: 5,
      blacks: 10,
      temp: 5,
      vibrance: 5,
      saturation: -10,
      splitTone: { shadowHue: 200, shadowSat: 4, highlightHue: 45, highlightSat: 6, balance: 0 },
      clarity: -5,
      texture: -5,
      sharpen: { amount: 10, radius: 50, detail: 50 },
    },
  },
  {
    id: 'bw-art',
    name: 'B&W Art',
    isBuiltIn: true,
    edits: {
      blackAndWhite: true,
      bwMix: { r: 0.35, g: 0.55, b: 0.1 },
      contrast: 20,
      highlights: -10,
      shadows: 5,
      blacks: -15,
      whites: 5,
      clarity: 15,
      texture: 10,
      grain: { amount: 15, size: 35, roughness: 40 },
      vignette: { amount: 20, midpoint: 55, feather: 45, roundness: 50 },
    },
  },
  {
    id: 'golden-hour-glow',
    name: 'Golden Hour Glow',
    isBuiltIn: true,
    edits: {
      exposure: 5,
      contrast: 12,
      highlights: -25,
      shadows: 15,
      temp: 25,
      tint: -3,
      vibrance: 20,
      saturation: 0,
      splitTone: { shadowHue: 220, shadowSat: 10, highlightHue: 30, highlightSat: 25, balance: 15 },
      vignette: { amount: 20, midpoint: 50, feather: 50, roundness: 50 },
      clarity: 10,
      texture: 5,
    },
  },
  {
    id: 'cool-editorial',
    name: 'Cool Editorial',
    isBuiltIn: true,
    edits: {
      exposure: 4,
      contrast: 15,
      highlights: -10,
      shadows: 5,
      whites: -5,
      blacks: -10,
      temp: -8,
      tint: 2,
      vibrance: -5,
      saturation: -20,
      splitTone: { shadowHue: 210, shadowSat: 12, highlightHue: 200, highlightSat: 6, balance: -10 },
      vignette: { amount: 10, midpoint: 50, feather: 50, roundness: 50 },
      clarity: 12,
      texture: 8,
      sharpen: { amount: 25, radius: 50, detail: 50 },
    },
  },
  {
    id: 'high-contrast-punch',
    name: 'High Contrast Punch',
    isBuiltIn: true,
    edits: {
      exposure: 0,
      contrast: 30,
      highlights: -15,
      shadows: -10,
      whites: 8,
      blacks: -15,
      temp: 5,
      vibrance: 25,
      saturation: 10,
      splitTone: { shadowHue: 210, shadowSat: 10, highlightHue: 35, highlightSat: 15, balance: 0 },
      vignette: { amount: 25, midpoint: 50, feather: 40, roundness: 50 },
      clarity: 20,
      texture: 10,
      sharpen: { amount: 30, radius: 50, detail: 50 },
    },
  },
]
