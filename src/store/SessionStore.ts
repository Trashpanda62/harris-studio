// SessionStore — the ONE data-access seam for Harris Studio.
//
// No UI component and no other module should ever touch FileSystemHandle /
// IndexedDB / File System Access API directly. Everything goes through an
// implementation of this interface (S1: LocalFsSessionStore; a future hosted
// multi-tenant version swaps the implementation, not the callers).
//
// S1 scope: connect/list/get/edit. S2 adds reorder, add-photos,
// soft-delete/restore/emptyTrash, rescan. S3 (this file, current) adds
// copyPhoto/removeMovedPhoto (move between sessions, as two separately
// confirmed steps — see their doc comments). Later slices add
// exportPhoto/exportSession, listPresets/savePreset, etc. Do not build those
// yet — this file just shapes the seam so it's obviously extensible without
// a breaking change later.

import type { CurvePoint } from '../lib/toneCurve'

export interface SessionSummary {
  name: string
  photoCount: number
  coverThumbUrl: string | null
  lastModified: string | null
}

export interface SessionDetail {
  name: string
  photoOrder: string[]
  /** Soft-deleted photos, in the same relative order they held in
   * photoOrder before deletion (S2 trash view). */
  trashedPhotoOrder: string[]
}

export interface RescanResult {
  /** Filenames found on disk that weren't yet in photoOrder — appended. */
  added: string[]
  /** Filenames still in photoOrder/sidecar but no longer found on disk —
   * flagged, not removed (S2 never auto-drops sidecar history). */
  missing: string[]
}

/**
 * Global develop-panel edit state for one photo. S4 introduces the `global`
 * nesting (matching the plan's `global.exposure...toneCurve` schema
 * language) and implements the Light-panel controls for real, in a GLSL
 * shader (see src/lib/pixiRenderer.ts). Reserved keys for later slices are
 * typed now (so the sidecar shape is stable going forward) but have NO
 * shader implementation yet — do not wire them up before their slice.
 */
export interface GlobalEdits {
  // --- S4: Light panel (implemented in the shader this slice) ---
  /** -100..100. Multiplicative exposure gain — see pixiRenderer.ts uExposure doc. */
  exposure: number
  /** -100..100. Contrast pivoted around mid-gray — see uContrast doc. */
  contrast: number
  /** -100..100. Luminance-weighted highlight recovery/boost — see uHighlights doc. */
  highlights: number
  /** -100..100. Luminance-weighted shadow lift/crush — see uShadows doc. */
  shadows: number
  /** -100..100. White-point remap — see uWhites doc. */
  whites: number
  /** -100..100. Black-point remap — see uBlacks doc. */
  blacks: number
  /** Tone-curve control points, [x,y] in 0..255, sorted by x. Identity =
   * straight line from (0,0) to (255,255). Regenerated into a 256-entry LUT
   * (src/lib/toneCurve.ts) on point-release, not every drag frame. */
  toneCurve: CurvePoint[]

  // --- Reserved for S5 (Color panel) — TYPE ONLY, no shader logic yet ---
  temp?: number
  tint?: number
  vibrance?: number
  saturation?: number
  /** 8-band HSL adjustments, keyed by band name (red/orange/yellow/green/
   * aqua/blue/purple/magenta), each {hue, saturation, luminance}. */
  hsl?: Record<string, { hue: number; saturation: number; luminance: number }>
  splitTone?: { shadowHue: number; shadowSat: number; highlightHue: number; highlightSat: number; balance: number }
  blackAndWhite?: boolean

  // --- Reserved for S6 (Effects panel) — TYPE ONLY, no shader logic yet ---
  clarity?: number
  texture?: number
  sharpen?: number
  vignette?: number
  grain?: number

  // --- Reserved for S7 (Geometry) — TYPE ONLY, no shader logic yet ---
  rotate?: number
  crop?: { x: number; y: number; width: number; height: number }
}

/** Top-level shape of a photo's persisted edit-state. Currently just the
 * `global` develop-panel block; later slices (presets, local adjustments)
 * add sibling keys here additively. */
export interface PhotoEdits {
  global: GlobalEdits
}

export interface SessionStore {
  /** Reopen a previously-granted directory handle from IndexedDB (if any) and
   * check its permission state. Never prompts — safe to call on page load. */
  init(): Promise<{ connected: boolean }>

  /** Show the directory picker (user-gesture only) and, on grant, persist the
   * handle to IndexedDB. Returns whether access was granted. */
  requestAccess(): Promise<boolean>

  /** List immediate child session folders under the granted root. */
  listSessions(): Promise<SessionSummary[]>

  /** Open one session's Edits\ folder, reconcile against its .cockpit/session.json
   * sidecar (creating the sidecar if absent), and return the reconciled photo order. */
  getSession(name: string): Promise<SessionDetail>

  /** Object URL for displaying one photo from a session's Edits\ folder. */
  getPhotoBlobUrl(sessionName: string, filename: string): Promise<string>

  /** Current edit values for one photo, defaulting to DEFAULT_EDITS (identity —
   * all Light-panel sliders at 0, tone curve = identity line). */
  getEdits(sessionName: string, filename: string): Promise<PhotoEdits>

  /** Persist edit values for one photo (read-modify-write the whole sidecar).
   * Callers should debounce rapid-fire calls (e.g. slider drags) themselves,
   * though an implementation may also debounce internally. */
  saveEdits(sessionName: string, filename: string, edits: PhotoEdits): Promise<void>

  /** Persist a new photo display order (drag-reorder). Only reorders —
   * never adds/removes entries. Throws if newOrder isn't a permutation of
   * the current non-trashed photoOrder. */
  reorderPhotos(sessionName: string, newOrder: string[]): Promise<void>

  /** Show the multi-file picker (user gesture), copy each selected file's
   * bytes into the session's Edits\ folder, and append the new filenames to
   * photoOrder. Returns the filenames actually added (empty if cancelled). */
  addPhotos(sessionName: string): Promise<string[]>

  /** Soft-delete: flags photos[filename].deleted = true. File on disk is
   * untouched. Moves the entry out of the active view into the trash view. */
  deletePhoto(sessionName: string, filename: string): Promise<void>

  /** Reverse of deletePhoto — clears the deleted flag. */
  restorePhoto(sessionName: string, filename: string): Promise<void>

  /** Permanently removes every soft-deleted photo: real removeEntry() on
   * each file plus dropping it from the sidecar. Irreversible — callers must
   * confirm with the user before calling this. */
  emptyTrash(sessionName: string): Promise<void>

  /** Diff the Edits\ directory listing against the sidecar's photoOrder:
   * append any on-disk files not yet known (persisted), and report (without
   * removing) any known files no longer found on disk. */
  rescan(sessionName: string): Promise<RescanResult>

  /** S3 copy primitive (also the first half of "move"): read the source
   * photo's bytes from sourceSession's Edits\, write a copy into
   * destSession's Edits\, copy its edit-state (and any preset reference)
   * into destSession's sidecar photos map, and append the filename to
   * destSession's photoOrder. The source session's photoOrder/sidecar/file
   * are left completely untouched — copy stops there. If a file with the
   * same filename already exists in the destination, it is disambiguated
   * with a numeric suffix so nothing is silently overwritten. Returns the
   * filename actually written in the destination. */
  copyPhoto(sourceSession: string, filename: string, destSession: string): Promise<string>

  /** S3 second half of "move" — a SEPARATE, explicitly-confirmed step. Only
   * call this after the UI has confirmed the copy landed in the destination
   * (e.g. after a successful copyPhoto() and a distinct user confirmation).
   * Removes the filename from sourceSession's photoOrder/sidecar and does a
   * real removeEntry() on the source file — irreversible, like emptyTrash. */
  removeMovedPhoto(sourceSession: string, filename: string): Promise<void>
}
