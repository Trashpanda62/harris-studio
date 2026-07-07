// SessionStore — the ONE data-access seam for Harris Studio.
//
// No UI component and no other module should ever touch FileSystemHandle /
// IndexedDB / File System Access API directly. Everything goes through an
// implementation of this interface (S1: LocalFsSessionStore; a future hosted
// multi-tenant version swaps the implementation, not the callers).
//
// S1 scope: only the methods below are implemented. Later slices (S2-S11)
// add reorderPhotos, addPhotos, deletePhoto/restorePhoto, emptyTrash,
// movePhoto/copyPhoto, exportPhoto/exportSession, listPresets/savePreset,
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
}
