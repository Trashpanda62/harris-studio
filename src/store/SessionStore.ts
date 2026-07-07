// SessionStore — the ONE data-access seam for Harris Studio.
//
// No UI component and no other module should ever touch FileSystemHandle /
// IndexedDB / File System Access API directly. Everything goes through an
// implementation of this interface (S1: LocalFsSessionStore; a future hosted
// multi-tenant version swaps the implementation, not the callers).
//
// S1 scope: connect/list/get/edit. S2 (this file, current) adds reorder,
// add-photos, soft-delete/restore/emptyTrash, rescan. Later slices (S3+)
// add movePhoto/copyPhoto, exportPhoto/exportSession, listPresets/savePreset,
// etc. Do not build those yet — this file just shapes the seam so it's
// obviously extensible without a breaking change later.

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

export interface PhotoEdits {
  exposure: number
  contrast: number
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

  /** Current edit values for one photo, defaulting to {exposure:0, contrast:0}. */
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
}
