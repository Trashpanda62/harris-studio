import type { PhotoEdits, SessionDetail, SessionStore, SessionSummary } from './SessionStore'
import { loadRootHandle, saveRootHandle } from './handleDb'
import { DEFAULT_EDITS, makeDefaultSessionJson, reconcilePhotoOrder, type SessionJson } from './sessionJson'

const EDITS_SUBFOLDER = 'Edits'
const COCKPIT_DIR = '.cockpit'
const SESSION_JSON_FILE = 'session.json'

function isImageFile(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith('.jpg') || lower.endsWith('.jpeg')
}

/** File System Access API implementation of SessionStore. This is the ONLY
 * module in the app allowed to touch FileSystemHandle / IndexedDB directly. */
export class LocalFsSessionStore implements SessionStore {
  private root: FileSystemDirectoryHandle | null = null

  /** Test-only seam: inject a root handle directly (e.g. a mock) without
   * going through the real directory picker / IndexedDB. Never used by
   * production UI code. */
  _setRootForTesting(handle: FileSystemDirectoryHandle): void {
    this.root = handle
  }

  async init(): Promise<{ connected: boolean }> {
    const handle = await loadRootHandle()
    if (!handle) {
      this.root = null
      return { connected: false }
    }
    const permission = await handle.queryPermission({ mode: 'readwrite' })
    if (permission !== 'granted') {
      // Keep the handle around so a later requestAccess() can re-request
      // permission on it without needing a fresh picker, but report
      // disconnected so the UI shows Reconnect.
      this.root = handle
      return { connected: false }
    }
    this.root = handle
    return { connected: true }
  }

  async requestAccess(): Promise<boolean> {
    // Reconnect path: we already have a handle, just need permission
    // re-granted via a user gesture.
    if (this.root) {
      const result = await this.root.requestPermission({ mode: 'readwrite' })
      if (result === 'granted') return true
    }

    // First-time connect path: prompt for the directory itself.
    if (!('showDirectoryPicker' in window)) return false
    try {
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' })
      const permission = await handle.queryPermission({ mode: 'readwrite' })
      if (permission !== 'granted') {
        const requested = await handle.requestPermission({ mode: 'readwrite' })
        if (requested !== 'granted') return false
      }
      this.root = handle
      await saveRootHandle(handle)
      return true
    } catch {
      // User cancelled the picker, or permission denied.
      return false
    }
  }

  private requireRoot(): FileSystemDirectoryHandle {
    if (!this.root) throw new Error('SessionStore not connected — call requestAccess() first')
    return this.root
  }

  async listSessions(): Promise<SessionSummary[]> {
    const root = this.requireRoot()
    const sessions: SessionSummary[] = []

    for await (const [name, handle] of root.entries()) {
      if (handle.kind !== 'directory') continue

      let editsHandle: FileSystemDirectoryHandle
      try {
        editsHandle = await (handle as FileSystemDirectoryHandle).getDirectoryHandle(EDITS_SUBFOLDER)
      } catch {
        // No Edits\ subfolder — skip this session, don't crash.
        continue
      }

      const filenames: string[] = []
      for await (const [entryName, entryHandle] of editsHandle.entries()) {
        if (entryHandle.kind === 'file' && isImageFile(entryName)) {
          filenames.push(entryName)
        }
      }
      filenames.sort()

      let coverThumbUrl: string | null = null
      let lastModified: string | null = null
      if (filenames.length > 0) {
        try {
          const fileHandle = await editsHandle.getFileHandle(filenames[0])
          const file = await fileHandle.getFile()
          coverThumbUrl = URL.createObjectURL(file)
        } catch {
          coverThumbUrl = null
        }

        // Best-effort max lastModified across files; skip if awkward.
        try {
          let maxMs = 0
          for (const fname of filenames) {
            const fh = await editsHandle.getFileHandle(fname)
            const f = await fh.getFile()
            if (f.lastModified > maxMs) maxMs = f.lastModified
          }
          lastModified = maxMs > 0 ? new Date(maxMs).toISOString() : null
        } catch {
          lastModified = null
        }
      }

      sessions.push({
        name,
        photoCount: filenames.length,
        coverThumbUrl,
        lastModified,
      })
    }

    return sessions
  }

  private async getSessionDirHandle(name: string): Promise<FileSystemDirectoryHandle> {
    const root = this.requireRoot()
    return root.getDirectoryHandle(name)
  }

  private async readSessionJson(sessionDir: FileSystemDirectoryHandle): Promise<SessionJson | null> {
    try {
      const cockpitDir = await sessionDir.getDirectoryHandle(COCKPIT_DIR)
      const fileHandle = await cockpitDir.getFileHandle(SESSION_JSON_FILE)
      const file = await fileHandle.getFile()
      const text = await file.text()
      return JSON.parse(text) as SessionJson
    } catch {
      return null
    }
  }

  private async writeSessionJson(sessionDir: FileSystemDirectoryHandle, json: SessionJson): Promise<void> {
    const cockpitDir = await sessionDir.getDirectoryHandle(COCKPIT_DIR, { create: true })
    const fileHandle = await cockpitDir.getFileHandle(SESSION_JSON_FILE, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(JSON.stringify(json, null, 2))
    await writable.close()
  }

  async getSession(name: string): Promise<SessionDetail> {
    const sessionDir = await this.getSessionDirHandle(name)
    const editsDir = await sessionDir.getDirectoryHandle(EDITS_SUBFOLDER)

    const filesOnDisk: string[] = []
    for await (const [entryName, entryHandle] of editsDir.entries()) {
      if (entryHandle.kind === 'file' && isImageFile(entryName)) {
        filesOnDisk.push(entryName)
      }
    }
    filesOnDisk.sort()

    let json = await this.readSessionJson(sessionDir)
    if (!json) {
      json = makeDefaultSessionJson(name, filesOnDisk)
      await this.writeSessionJson(sessionDir, json)
    } else {
      const reconciled = reconcilePhotoOrder(json.photoOrder, filesOnDisk)
      if (reconciled.length !== json.photoOrder.length) {
        json = { ...json, photoOrder: reconciled }
        await this.writeSessionJson(sessionDir, json)
      }
    }

    return { name: json.sessionId, photoOrder: json.photoOrder }
  }

  async getPhotoBlobUrl(sessionName: string, filename: string): Promise<string> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const editsDir = await sessionDir.getDirectoryHandle(EDITS_SUBFOLDER)
    const fileHandle = await editsDir.getFileHandle(filename)
    const file = await fileHandle.getFile()
    return URL.createObjectURL(file)
  }

  async getEdits(sessionName: string, filename: string): Promise<PhotoEdits> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const json = await this.readSessionJson(sessionDir)
    const entry = json?.photos[filename]
    return entry ? { ...entry.edits } : { ...DEFAULT_EDITS }
  }

  async saveEdits(sessionName: string, filename: string, edits: PhotoEdits): Promise<void> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const editsDir = await sessionDir.getDirectoryHandle(EDITS_SUBFOLDER)
    const filesOnDisk: string[] = []
    for await (const [entryName, entryHandle] of editsDir.entries()) {
      if (entryHandle.kind === 'file' && isImageFile(entryName)) {
        filesOnDisk.push(entryName)
      }
    }
    filesOnDisk.sort()

    let json = await this.readSessionJson(sessionDir)
    if (!json) {
      json = makeDefaultSessionJson(sessionName, filesOnDisk)
    }
    json = {
      ...json,
      photos: {
        ...json.photos,
        [filename]: { edits: { ...edits } },
      },
    }
    await this.writeSessionJson(sessionDir, json)
  }
}
