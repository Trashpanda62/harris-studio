import type { GlobalEdits, PhotoEdits, RescanResult, SessionDetail, SessionStore, SessionSummary } from './SessionStore'
import { loadRootHandle, saveRootHandle } from './handleDb'
import { DEFAULT_EDITS, diffRescan, makeDefaultSessionJson, reconcilePhotoOrder, type SessionJson } from './sessionJson'
import { BUILTIN_PRESETS, type Preset } from './presets'
import {
  type DeliverySettings,
  deliveryJsonString,
  normalizeDeliverySettings,
} from './deliverySettings'
import { exportFilenameForIndex } from '../lib/exportFilename'
import { bakePhotoToJpegBlob } from '../lib/exportRender'

const EDITS_SUBFOLDER = 'Edits'
const COCKPIT_DIR = '.cockpit'
const SESSION_JSON_FILE = 'session.json'
// S9: export target folder — sibling to Edits\/RAW\/etc, NEVER Edits\ itself
// (which stays the cockpit's read-only source per the locked non-destructive
// rule). See B3 in the plan: Drive's `edits/` folder already expects clean
// web-size JPEGs here, dragged in manually by Steve — no Drive API needed.
const EXPORT_SUBFOLDER = 'Cockpit-Export'
// Per-gallery delivery config the client gallery's Code.gs reads at render
// time. Written alongside the baked JPEGs in Cockpit-Export\ so it travels
// into Drive with the same manual drag Steve already does. See
// src/store/deliverySettings.ts and the harris-gallery repo's deliveryFor_().
const DELIVERY_JSON_FILE = 'delivery.json'
// S8: vault-wide custom-preset store — lives at <Sessions root>\.cockpit\presets.json,
// a SIBLING of the per-session folders (NOT nested inside any one session's
// own .cockpit\session.json), so presets are shared across every session.
const PRESETS_JSON_FILE = 'presets.json'

/** Shape of the root-level `.cockpit/presets.json` file: just the
 * user-saved custom presets. Built-ins are never persisted — they always
 * come from the hardcoded BUILTIN_PRESETS array and are merged in at read
 * time by listPresets(). */
interface PresetsJson {
  schemaVersion: 1
  customPresets: Preset[]
}

function makeDefaultPresetsJson(): PresetsJson {
  return { schemaVersion: 1, customPresets: [] }
}

/** Turn a user-typed preset name into a stable id slug, disambiguating
 * against any existing ids the same way disambiguateFilename does for
 * filenames (append "-2", "-3", ... if needed). */
function slugifyPresetId(name: string, existingIds: Set<string>): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'preset'
  if (!existingIds.has(base)) return base
  let counter = 2
  let candidate = `${base}-${counter}`
  while (existingIds.has(candidate)) {
    counter += 1
    candidate = `${base}-${counter}`
  }
  return candidate
}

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

    const trashedPhotoOrder = json.photoOrder.filter((f) => json!.photos[f]?.deleted)
    const activePhotoOrder = json.photoOrder.filter((f) => !json!.photos[f]?.deleted)

    return { name: json.sessionId, photoOrder: activePhotoOrder, trashedPhotoOrder }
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

  async saveEdits(
    sessionName: string,
    filename: string,
    edits: PhotoEdits,
    appliedPresetName?: string | null,
  ): Promise<void> {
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
    const existingEntry = json.photos[filename]
    // appliedPresetName undefined => leave existing label untouched;
    // null => explicitly clear; string => set. See the interface doc.
    const nextPresetName =
      appliedPresetName === undefined ? existingEntry?.appliedPresetName : (appliedPresetName ?? undefined)
    json = {
      ...json,
      photos: {
        ...json.photos,
        [filename]: { ...existingEntry, edits: { ...edits }, appliedPresetName: nextPresetName },
      },
    }
    await this.writeSessionJson(sessionDir, json)
  }

  async getAppliedPresetName(sessionName: string, filename: string): Promise<string | null> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const json = await this.readSessionJson(sessionDir)
    return json?.photos[filename]?.appliedPresetName ?? null
  }

  /** Shared read helper: reads the sidecar, falling back to a freshly
   * synthesized default (from the current on-disk filenames) if absent. */
  private async readOrInitSessionJson(sessionDir: FileSystemDirectoryHandle): Promise<SessionJson> {
    const existing = await this.readSessionJson(sessionDir)
    if (existing) return existing
    const editsDir = await sessionDir.getDirectoryHandle(EDITS_SUBFOLDER)
    const filesOnDisk: string[] = []
    for await (const [entryName, entryHandle] of editsDir.entries()) {
      if (entryHandle.kind === 'file' && isImageFile(entryName)) {
        filesOnDisk.push(entryName)
      }
    }
    filesOnDisk.sort()
    return makeDefaultSessionJson(sessionDir.name, filesOnDisk)
  }

  async reorderPhotos(sessionName: string, newOrder: string[]): Promise<void> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const json = await this.readOrInitSessionJson(sessionDir)

    const trashed = json.photoOrder.filter((f) => json.photos[f]?.deleted)
    const currentActive = json.photoOrder.filter((f) => !json.photos[f]?.deleted)

    const currentSet = new Set(currentActive)
    const newSet = new Set(newOrder)
    const isValidPermutation =
      newOrder.length === currentActive.length &&
      currentActive.length === newSet.size &&
      [...currentSet].every((f) => newSet.has(f))
    if (!isValidPermutation) {
      throw new Error('reorderPhotos: newOrder must be a permutation of the current active photoOrder')
    }

    const updated: SessionJson = { ...json, photoOrder: [...newOrder, ...trashed] }
    await this.writeSessionJson(sessionDir, updated)
  }

  async addPhotos(sessionName: string): Promise<string[]> {
    if (!('showOpenFilePicker' in window)) return []
    let picked: FileSystemFileHandle[]
    try {
      picked = await window.showOpenFilePicker({
        multiple: true,
        types: [{ description: 'Images', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } }],
      })
    } catch {
      // User cancelled the picker.
      return []
    }
    if (picked.length === 0) return []

    const sessionDir = await this.getSessionDirHandle(sessionName)
    const editsDir = await sessionDir.getDirectoryHandle(EDITS_SUBFOLDER, { create: true })

    const added: string[] = []
    for (const fileHandle of picked) {
      const file = await fileHandle.getFile()
      if (!isImageFile(file.name)) continue
      const destHandle = await editsDir.getFileHandle(file.name, { create: true })
      const writable = await destHandle.createWritable()
      await writable.write(await file.arrayBuffer())
      await writable.close()
      added.push(file.name)
    }
    if (added.length === 0) return []

    const json = await this.readOrInitSessionJson(sessionDir)
    const known = new Set(json.photoOrder)
    const newEntries = added.filter((f) => !known.has(f)).sort()
    const updated: SessionJson = { ...json, photoOrder: [...json.photoOrder, ...newEntries] }
    await this.writeSessionJson(sessionDir, updated)
    return newEntries
  }

  async deletePhoto(sessionName: string, filename: string): Promise<void> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const json = await this.readOrInitSessionJson(sessionDir)
    const existingEntry = json.photos[filename] ?? { edits: { ...DEFAULT_EDITS } }
    const updated: SessionJson = {
      ...json,
      photos: {
        ...json.photos,
        [filename]: { ...existingEntry, deleted: true },
      },
    }
    await this.writeSessionJson(sessionDir, updated)
  }

  async restorePhoto(sessionName: string, filename: string): Promise<void> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const json = await this.readOrInitSessionJson(sessionDir)
    const existingEntry = json.photos[filename]
    if (!existingEntry) return
    const updated: SessionJson = {
      ...json,
      photos: {
        ...json.photos,
        [filename]: { ...existingEntry, deleted: false },
      },
    }
    await this.writeSessionJson(sessionDir, updated)
  }

  async emptyTrash(sessionName: string): Promise<void> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const editsDir = await sessionDir.getDirectoryHandle(EDITS_SUBFOLDER)
    const json = await this.readOrInitSessionJson(sessionDir)

    const trashedFilenames = json.photoOrder.filter((f) => json.photos[f]?.deleted)
    for (const filename of trashedFilenames) {
      try {
        await editsDir.removeEntry(filename)
      } catch {
        // Already gone on disk — still drop it from the sidecar below.
      }
    }

    const trashedSet = new Set(trashedFilenames)
    const remainingPhotos = { ...json.photos }
    for (const f of trashedFilenames) delete remainingPhotos[f]

    const updated: SessionJson = {
      ...json,
      photoOrder: json.photoOrder.filter((f) => !trashedSet.has(f)),
      photos: remainingPhotos,
    }
    await this.writeSessionJson(sessionDir, updated)
  }

  async rescan(sessionName: string): Promise<RescanResult> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const editsDir = await sessionDir.getDirectoryHandle(EDITS_SUBFOLDER)

    const filesOnDisk: string[] = []
    for await (const [entryName, entryHandle] of editsDir.entries()) {
      if (entryHandle.kind === 'file' && isImageFile(entryName)) {
        filesOnDisk.push(entryName)
      }
    }
    filesOnDisk.sort()

    const json = await this.readOrInitSessionJson(sessionDir)
    const { added, missing } = diffRescan(json.photoOrder, filesOnDisk)

    if (added.length > 0) {
      const updated: SessionJson = { ...json, photoOrder: [...json.photoOrder, ...added] }
      await this.writeSessionJson(sessionDir, updated)
    }

    return { added, missing }
  }

  /** Picks a filename that doesn't already exist in destEditsDir, appending
   * " (2)", " (3)", etc. before the extension if needed. Never overwrites. */
  private async disambiguateFilename(
    destEditsDir: FileSystemDirectoryHandle,
    filename: string,
  ): Promise<string> {
    const exists = async (name: string): Promise<boolean> => {
      try {
        await destEditsDir.getFileHandle(name)
        return true
      } catch {
        return false
      }
    }

    if (!(await exists(filename))) return filename

    const dotIndex = filename.lastIndexOf('.')
    const base = dotIndex === -1 ? filename : filename.slice(0, dotIndex)
    const ext = dotIndex === -1 ? '' : filename.slice(dotIndex)

    let counter = 2
    let candidate = `${base} (${counter})${ext}`
    while (await exists(candidate)) {
      counter += 1
      candidate = `${base} (${counter})${ext}`
    }
    return candidate
  }

  async copyPhoto(sourceSession: string, filename: string, destSession: string): Promise<string> {
    const sourceDir = await this.getSessionDirHandle(sourceSession)
    const sourceEditsDir = await sourceDir.getDirectoryHandle(EDITS_SUBFOLDER)
    const sourceFileHandle = await sourceEditsDir.getFileHandle(filename)
    const sourceFile = await sourceFileHandle.getFile()
    const bytes = await sourceFile.arrayBuffer()

    const destDir = await this.getSessionDirHandle(destSession)
    const destEditsDir = await destDir.getDirectoryHandle(EDITS_SUBFOLDER, { create: true })

    const destFilename = await this.disambiguateFilename(destEditsDir, filename)
    const destFileHandle = await destEditsDir.getFileHandle(destFilename, { create: true })
    const writable = await destFileHandle.createWritable()
    await writable.write(bytes)
    await writable.close()

    // Copy edit-state / preset-ref from the source sidecar into the
    // destination sidecar, under the (possibly disambiguated) dest filename.
    const sourceJson = await this.readOrInitSessionJson(sourceDir)
    const sourceEntry = sourceJson.photos[filename]
    const destJson = await this.readOrInitSessionJson(destDir)

    const copiedEntry: SessionJson['photos'][string] = sourceEntry
      ? { ...sourceEntry, deleted: false }
      : { edits: { ...DEFAULT_EDITS } }

    const updatedDestJson: SessionJson = {
      ...destJson,
      photoOrder: [...destJson.photoOrder, destFilename],
      photos: {
        ...destJson.photos,
        [destFilename]: copiedEntry,
      },
    }
    await this.writeSessionJson(destDir, updatedDestJson)

    return destFilename
  }

  async removeMovedPhoto(sourceSession: string, filename: string): Promise<void> {
    const sourceDir = await this.getSessionDirHandle(sourceSession)
    const sourceEditsDir = await sourceDir.getDirectoryHandle(EDITS_SUBFOLDER)

    try {
      await sourceEditsDir.removeEntry(filename)
    } catch {
      // Already gone on disk — still drop it from the sidecar below.
    }

    const json = await this.readOrInitSessionJson(sourceDir)
    const remainingPhotos = { ...json.photos }
    delete remainingPhotos[filename]

    const updated: SessionJson = {
      ...json,
      photoOrder: json.photoOrder.filter((f) => f !== filename),
      photos: remainingPhotos,
    }
    await this.writeSessionJson(sourceDir, updated)
  }

  /** Root-level (vault-wide) `.cockpit/` — sibling to every session folder,
   * distinct from a session's own `.cockpit\session.json`. Used only for
   * presets.json. */
  private async readPresetsJson(): Promise<PresetsJson> {
    const root = this.requireRoot()
    try {
      const cockpitDir = await root.getDirectoryHandle(COCKPIT_DIR)
      const fileHandle = await cockpitDir.getFileHandle(PRESETS_JSON_FILE)
      const file = await fileHandle.getFile()
      const text = await file.text()
      return JSON.parse(text) as PresetsJson
    } catch {
      return makeDefaultPresetsJson()
    }
  }

  private async writePresetsJson(json: PresetsJson): Promise<void> {
    const root = this.requireRoot()
    const cockpitDir = await root.getDirectoryHandle(COCKPIT_DIR, { create: true })
    const fileHandle = await cockpitDir.getFileHandle(PRESETS_JSON_FILE, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(JSON.stringify(json, null, 2))
    await writable.close()
  }

  async listPresets(): Promise<Preset[]> {
    const { customPresets } = await this.readPresetsJson()
    return [...BUILTIN_PRESETS, ...customPresets]
  }

  async savePreset(name: string, edits: Partial<GlobalEdits>): Promise<Preset> {
    const json = await this.readPresetsJson()
    const existingIds = new Set([...BUILTIN_PRESETS, ...json.customPresets].map((p) => p.id))
    const id = slugifyPresetId(name, existingIds)
    const preset: Preset = { id, name, isBuiltIn: false, edits: { ...edits } }

    const updated: PresetsJson = { ...json, customPresets: [...json.customPresets, preset] }
    await this.writePresetsJson(updated)
    return preset
  }

  /** Shared helper: the ACTIVE (non-deleted) photoOrder for a session, in
   * its persisted order — the same list exportSession() loops and the same
   * list exportPhoto() indexes into for its numeric prefix. */
  private async getActivePhotoOrder(sessionDir: FileSystemDirectoryHandle): Promise<string[]> {
    const json = await this.readOrInitSessionJson(sessionDir)
    return json.photoOrder.filter((f) => !json.photos[f]?.deleted)
  }

  async exportPhoto(sessionName: string, filename: string): Promise<Blob> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const activeOrder = await this.getActivePhotoOrder(sessionDir)
    const index = activeOrder.indexOf(filename)
    if (index === -1) {
      throw new Error(`exportPhoto: ${filename} is not in ${sessionName}'s active photoOrder`)
    }

    const editsDir = await sessionDir.getDirectoryHandle(EDITS_SUBFOLDER)
    const sourceFileHandle = await editsDir.getFileHandle(filename)
    const sourceFile = await sourceFileHandle.getFile()

    const json = await this.readOrInitSessionJson(sessionDir)
    const edits = json.photos[filename]?.edits ?? { ...DEFAULT_EDITS }

    const blob = await bakePhotoToJpegBlob(sourceFile, edits, 0.92)

    const exportDir = await sessionDir.getDirectoryHandle(EXPORT_SUBFOLDER, { create: true })
    const exportFilename = exportFilenameForIndex(index, filename, activeOrder.length)
    const destHandle = await exportDir.getFileHandle(exportFilename, { create: true })
    const writable = await destHandle.createWritable()
    await writable.write(blob)
    await writable.close()

    return blob
  }

  async exportSession(sessionName: string, onProgress?: (done: number, total: number) => void): Promise<void> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const activeOrder = await this.getActivePhotoOrder(sessionDir)
    const total = activeOrder.length
    let done = 0
    for (const filename of activeOrder) {
      await this.exportPhoto(sessionName, filename)
      done += 1
      onProgress?.(done, total)
    }
    // Always ship the current gallery config with the export, so a drag of
    // Cockpit-Export\ into Drive carries the delivery.json the gallery reads.
    const json = await this.readOrInitSessionJson(sessionDir)
    await this.writeDeliveryJsonFile(sessionDir, normalizeDeliverySettings(json.delivery))
  }

  async getDeliverySettings(sessionName: string): Promise<DeliverySettings> {
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const json = await this.readSessionJson(sessionDir)
    return normalizeDeliverySettings(json?.delivery)
  }

  async saveDeliverySettings(sessionName: string, settings: DeliverySettings): Promise<string> {
    const normalized = normalizeDeliverySettings(settings)
    const sessionDir = await this.getSessionDirHandle(sessionName)
    const json = await this.readOrInitSessionJson(sessionDir)
    const updated: SessionJson = { ...json, delivery: normalized }
    await this.writeSessionJson(sessionDir, updated)
    return this.writeDeliveryJsonFile(sessionDir, normalized)
  }

  /** Writes `Cockpit-Export\delivery.json` (creating the folder if absent) and
   * returns the pretty-printed JSON that was written. */
  private async writeDeliveryJsonFile(
    sessionDir: FileSystemDirectoryHandle,
    settings: DeliverySettings,
  ): Promise<string> {
    const text = deliveryJsonString(settings)
    const exportDir = await sessionDir.getDirectoryHandle(EXPORT_SUBFOLDER, { create: true })
    const fileHandle = await exportDir.getFileHandle(DELIVERY_JSON_FILE, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(text)
    await writable.close()
    return text
  }
}
