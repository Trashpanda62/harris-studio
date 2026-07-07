// Shape of <SessionFolder>\.cockpit\session.json — the one JSON sidecar per
// session. S1 only reads/writes photoOrder and photos[filename].edits;
// S2 adds photos[filename].deleted (soft-delete flag). S4 extends
// photos[filename].edits from the flat {exposure,contrast} placeholder to
// the full `global` Light-panel block (see PhotoEdits in SessionStore.ts).
// Later slices (appliedPresetName, etc.) extend this shape additively.

import type { PhotoEdits } from './SessionStore'
import { defaultHslBands } from '../lib/hslBands'

export interface PhotoEntry {
  /** Mirrors SessionStore's PhotoEdits shape 1:1 — see src/store/SessionStore.ts
   * for the full field-by-field doc (Light-panel controls implemented in S4,
   * later panels' fields reserved as type-only until their slice). */
  edits: PhotoEdits
  /** Soft-delete flag (S2). File on disk is untouched; only emptyTrash()
   * performs a real removeEntry(). Absent/false = not deleted. */
  deleted?: boolean
}

export interface SessionJson {
  schemaVersion: 1
  sessionId: string
  sourceSubfolder: 'Edits'
  photoOrder: string[]
  photos: Record<string, PhotoEntry>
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
 * its no-op default (S5). */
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
  },
}
