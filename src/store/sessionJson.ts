// Shape of <SessionFolder>\.cockpit\session.json — the one JSON sidecar per
// session. S1 only reads/writes photoOrder and photos[filename].edits;
// S2 adds photos[filename].deleted (soft-delete flag). Later slices
// (appliedPresetName, etc.) extend this shape additively.

export interface PhotoEntry {
  edits: {
    exposure: number
    contrast: number
  }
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

export const DEFAULT_EDITS = { exposure: 0, contrast: 0 }
