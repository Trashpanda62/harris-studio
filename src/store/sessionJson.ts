// Shape of <SessionFolder>\.cockpit\session.json — the one JSON sidecar per
// session. S1 only reads/writes photoOrder and photos[filename].edits;
// S2 adds photos[filename].deleted (soft-delete flag). S4 extends
// photos[filename].edits from the flat {exposure,contrast} placeholder to
// the full `global` Light-panel block (see PhotoEdits in SessionStore.ts).
// Later slices (appliedPresetName, etc.) extend this shape additively.

import type { PhotoEdits } from './SessionStore'
import type { DeliverySettings } from './deliverySettings'
import { defaultHslBands } from '../lib/hslBands'
import { defaultVignette } from '../lib/vignette'
import { defaultGrain } from '../lib/noise'
import { fullFrameCropRect } from '../lib/geometry'

export interface PhotoEntry {
  /** Mirrors SessionStore's PhotoEdits shape 1:1 — see src/store/SessionStore.ts
   * for the full field-by-field doc (Light-panel controls implemented in S4,
   * later panels' fields reserved as type-only until their slice). */
  edits: PhotoEdits
  /** Soft-delete flag (S2). File on disk is untouched; only emptyTrash()
   * performs a real removeEntry(). Absent/false = not deleted. */
  deleted?: boolean
  /** S8: name of the preset last clicked-to-apply on this photo, purely a
   * label for the UI (e.g. "Applied: Warm Farm") — NOT a live binding. The
   * preset's values were merged into `edits` once at apply-time; editing a
   * slider afterward does not clear this label, and re-editing the preset
   * itself (if custom) never retroactively changes this photo. Absent = no
   * preset has ever been applied (or the photo's edits predate S8). */
  appliedPresetName?: string
}

export interface SessionJson {
  schemaVersion: 1
  sessionId: string
  sourceSubfolder: 'Edits'
  photoOrder: string[]
  photos: Record<string, PhotoEntry>
  /** Per-gallery DELIVERY settings (watermark-per-tier policy, print price
   * list, watermark-explainer caption) — the cockpit-editable knobs the
   * client gallery previously hardcoded. Absent = the gallery's own defaults
   * (see defaultDeliverySettings() in deliverySettings.ts); when set, it is
   * also serialized to `Cockpit-Export\delivery.json` for the gallery to
   * read. Optional/additive — sessions predating this feature simply omit it. */
  delivery?: DeliverySettings
}

export function makeDefaultSessionJson(sessionId: string, photoOrder: string[]): SessionJson {
  return {
    schemaVersion: 1,
    sessionId,
    sourceSubfolder: 'Edits',
    photoOrder: [...photoOrder].sort(),
    photos: {},
  }
}

/** Append any on-disk filenames not yet present in photoOrder (S1: never
 * removes entries for files missing from disk — that reconciliation is a
 * later slice). Mutates nothing; returns a new array. */
export function reconcilePhotoOrder(existingOrder: string[], filesOnDisk: string[]): string[] {
  const known = new Set(existingOrder)
  const additions = filesOnDisk.filter((f) => !known.has(f)).sort()
  return [...existingOrder, ...additions]
}

/** S2 rescan diff: which known-order entries are missing from disk, and
 * which on-disk files aren't yet known. Pure — callers apply the result. */
export function diffRescan(
  existingOrder: string[],
  filesOnDisk: string[],
): { added: string[]; missing: string[] } {
  const knownOrder = new Set(existingOrder)
  const onDisk = new Set(filesOnDisk)
  const added = filesOnDisk.filter((f) => !knownOrder.has(f)).sort()
  const missing = existingOrder.filter((f) => !onDisk.has(f))
  return { added, missing }
}

/** Identity edit-state: every Light-panel slider at 0, tone curve = the
 * straight (0,0)->(255,255) line (no-op LUT), every Color-panel control at
 * its no-op default (S5), every Effects-panel control at its no-op default
 * (S6: vignette.amount=0, grain.amount=0, clarity/texture/sharpen.amount=0 —
 * midpoint/feather/roundness/size/roughness/radius/detail defaults only
 * matter once their paired amount is nonzero, but are seeded at sensible
 * Lightroom-like midpoints rather than 0 so first-touch behavior is sane).
 * S7 adds the sibling `transform` block: full-frame crop (uncropped),
 * rotationDeg=0 (no straighten), no flip, no aspect lock — a completely
 * untouched photo geometrically. */
export const DEFAULT_EDITS: PhotoEdits = {
  global: {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    toneCurve: [
      [0, 0],
      [255, 255],
    ],
    temp: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
    hsl: defaultHslBands(),
    splitTone: { shadowHue: 0, shadowSat: 0, highlightHue: 0, highlightSat: 0, balance: 0 },
    blackAndWhite: false,
    bwMix: { r: 0.3, g: 0.59, b: 0.11 },
    clarity: 0,
    texture: 0,
    vignette: defaultVignette(),
    grain: defaultGrain(),
    sharpen: { amount: 0, radius: 50, detail: 50 },
  },
  transform: {
    cropRect: fullFrameCropRect(),
    rotationDeg: 0,
    flipH: false,
    flipV: false,
    aspectLock: null,
  },
}
