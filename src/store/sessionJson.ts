// Shape of <SessionFolder>\.cockpit\session.json — the one JSON sidecar per
// session. S1 only reads/writes photoOrder and photos[filename].edits;
// later slices (soft-delete, appliedPresetName, etc.) extend this shape
// additively.

export interface PhotoEntry {
  edits: {
    exposure: number
    contrast: number
  }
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

export const DEFAULT_EDITS = { exposure: 0, contrast: 0 }
