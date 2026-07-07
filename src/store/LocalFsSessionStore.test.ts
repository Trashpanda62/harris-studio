import { describe, expect, it, vi } from 'vitest'
import { LocalFsSessionStore } from './LocalFsSessionStore'
import { MockDirectoryHandle, MockFileHandle } from '../test/mockFs'
import type { GlobalEdits, PhotoEdits } from './SessionStore'
import { DEFAULT_EDITS } from './sessionJson'

/** Test helper: builds a full PhotoEdits (S4's nested {global:...} shape)
 * from just the exposure/contrast values these S1-S3 tests care about,
 * defaulting every other field (Light + Color panel) to identity via the
 * canonical DEFAULT_EDITS. Keeps the pre-existing tests focused on what
 * they're actually asserting. */
function makeEdits(overrides: Partial<GlobalEdits>): PhotoEdits {
  return {
    global: {
      ...DEFAULT_EDITS.global,
      ...overrides,
    },
    transform: { ...DEFAULT_EDITS.transform },
  }
}

function makeSessionDir(): MockDirectoryHandle {
  const root = new MockDirectoryHandle('Sessions')
  const session = root._addDirectory('2026-07-02 Maxfield-Harris Family Day')
  const edits = session._addDirectory('Edits')
  edits._addFile('IMG_003.jpg')
  edits._addFile('IMG_001.jpg')
  edits._addFile('IMG_002.jpg')
  return root
}

const OTHER_SESSION_NAME = '2026-06-15 Smith Wedding'

/** Seeds a second, empty-of-photos destination session alongside the
 * standard source session, both under the same root. */
function makeSessionDirWithDestination(): MockDirectoryHandle {
  const root = makeSessionDir()
  const destSession = root._addDirectory(OTHER_SESSION_NAME)
  destSession._addDirectory('Edits')
  return root
}

function makeStore(root: MockDirectoryHandle): LocalFsSessionStore {
  const store = new LocalFsSessionStore()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store._setRootForTesting(root as any)
  return store
}

const SESSION_NAME = '2026-07-02 Maxfield-Harris Family Day'

describe('LocalFsSessionStore.getSession', () => {
  it('creates .cockpit/session.json with the right shape when none exists, filename-sorted', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    const detail = await store.getSession(SESSION_NAME)

    expect(detail.name).toBe(SESSION_NAME)
    expect(detail.photoOrder).toEqual(['IMG_001.jpg', 'IMG_002.jpg', 'IMG_003.jpg'])

    // Verify the sidecar file was actually written with the expected shape.
    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const cockpitDir = await sessionDir.getDirectoryHandle('.cockpit')
    const fileHandle = await cockpitDir.getFileHandle('session.json')
    const file = await fileHandle.getFile()
    const json = JSON.parse(await file.text())

    expect(json).toMatchObject({
      schemaVersion: 1,
      sessionId: SESSION_NAME,
      sourceSubfolder: 'Edits',
      photoOrder: ['IMG_001.jpg', 'IMG_002.jpg', 'IMG_003.jpg'],
      photos: {},
    })
  })

  it('reads back an existing session.json unchanged (does not clobber existing edits), appends new on-disk files', async () => {
    const root = makeSessionDir()
    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const editsDir = await sessionDir.getDirectoryHandle('Edits')
    // Add a file that isn't in the sidecar's photoOrder yet.
    editsDir._addFile('IMG_004.jpg')

    const cockpitDir = await sessionDir.getDirectoryHandle('.cockpit', { create: true })
    const existingJson = {
      schemaVersion: 1,
      sessionId: SESSION_NAME,
      sourceSubfolder: 'Edits',
      photoOrder: ['IMG_001.jpg', 'IMG_002.jpg', 'IMG_003.jpg'],
      photos: {
        'IMG_001.jpg': { edits: makeEdits({ exposure: 15, contrast: -5 }) },
      },
    }
    const fileHandle = await cockpitDir.getFileHandle('session.json', { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(JSON.stringify(existingJson))
    await writable.close()

    const store = makeStore(root)
    const detail = await store.getSession(SESSION_NAME)

    // New file appended, existing order preserved, nothing removed.
    expect(detail.photoOrder).toEqual(['IMG_001.jpg', 'IMG_002.jpg', 'IMG_003.jpg', 'IMG_004.jpg'])

    // Existing edits were not clobbered.
    const edits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
    expect(edits).toEqual(makeEdits({ exposure: 15, contrast: -5 }))
  })
})

describe('LocalFsSessionStore edits round-trip', () => {
  it('saveEdits followed by getEdits round-trips exposure/contrast through the sidecar', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    await store.getSession(SESSION_NAME) // creates the sidecar first
    await store.saveEdits(SESSION_NAME, 'IMG_001.jpg', makeEdits({ exposure: 42, contrast: -17 }))

    const edits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
    expect(edits).toEqual(makeEdits({ exposure: 42, contrast: -17 }))
  })

  it('getEdits defaults to identity Light-panel values when absent', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    const edits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
    expect(edits).toEqual(makeEdits({}))
  })
})

describe('S2: reorderPhotos', () => {
  it('persists a new order across reload (re-reading via getSession)', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    await store.getSession(SESSION_NAME) // seeds sidecar with sorted order
    await store.reorderPhotos(SESSION_NAME, ['IMG_003.jpg', 'IMG_001.jpg', 'IMG_002.jpg'])

    // Simulate reload: fresh store instance reading the same backing tree.
    const reloadedStore = makeStore(root)
    const detail = await reloadedStore.getSession(SESSION_NAME)

    expect(detail.photoOrder).toEqual(['IMG_003.jpg', 'IMG_001.jpg', 'IMG_002.jpg'])
  })

  it('rejects an order that is not a permutation of the current active photoOrder', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    await expect(
      store.reorderPhotos(SESSION_NAME, ['IMG_001.jpg', 'IMG_002.jpg']),
    ).rejects.toThrow()
  })

  it('keeps trashed photos out of the reorderable set and preserves them internally', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)
    await store.deletePhoto(SESSION_NAME, 'IMG_002.jpg')

    await store.reorderPhotos(SESSION_NAME, ['IMG_003.jpg', 'IMG_001.jpg'])

    const detail = await store.getSession(SESSION_NAME)
    expect(detail.photoOrder).toEqual(['IMG_003.jpg', 'IMG_001.jpg'])
    expect(detail.trashedPhotoOrder).toEqual(['IMG_002.jpg'])
  })
})

describe('S2: delete / restore round-trip', () => {
  it('deletePhoto moves a photo to the trash view without touching the file on disk', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    await store.deletePhoto(SESSION_NAME, 'IMG_002.jpg')
    const afterDelete = await store.getSession(SESSION_NAME)

    expect(afterDelete.photoOrder).toEqual(['IMG_001.jpg', 'IMG_003.jpg'])
    expect(afterDelete.trashedPhotoOrder).toEqual(['IMG_002.jpg'])

    // File itself must still exist untouched (soft-delete only).
    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const editsDir = await sessionDir.getDirectoryHandle('Edits')
    await expect(editsDir.getFileHandle('IMG_002.jpg')).resolves.toBeDefined()
  })

  it('restorePhoto reverses a soft-delete, round-tripping back to the active view', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    await store.deletePhoto(SESSION_NAME, 'IMG_002.jpg')
    await store.restorePhoto(SESSION_NAME, 'IMG_002.jpg')

    const detail = await store.getSession(SESSION_NAME)
    expect(detail.photoOrder).toEqual(['IMG_001.jpg', 'IMG_002.jpg', 'IMG_003.jpg'])
    expect(detail.trashedPhotoOrder).toEqual([])
  })

  it('emptyTrash permanently removes soft-deleted files from disk and the sidecar', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)
    await store.deletePhoto(SESSION_NAME, 'IMG_002.jpg')

    await store.emptyTrash(SESSION_NAME)

    const detail = await store.getSession(SESSION_NAME)
    expect(detail.photoOrder).toEqual(['IMG_001.jpg', 'IMG_003.jpg'])
    expect(detail.trashedPhotoOrder).toEqual([])

    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const editsDir = await sessionDir.getDirectoryHandle('Edits')
    await expect(editsDir.getFileHandle('IMG_002.jpg')).rejects.toThrow()
  })
})

describe('S2: rescan', () => {
  it('appends a manually-dropped file found on disk but not yet in photoOrder', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME) // seeds sidecar with IMG_001-003

    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const editsDir = await sessionDir.getDirectoryHandle('Edits')
    editsDir._addFile('IMG_999.jpg') // dropped directly onto disk, bypassing addPhotos

    const result = await store.rescan(SESSION_NAME)

    expect(result.added).toEqual(['IMG_999.jpg'])
    expect(result.missing).toEqual([])

    const detail = await store.getSession(SESSION_NAME)
    expect(detail.photoOrder).toEqual(['IMG_001.jpg', 'IMG_002.jpg', 'IMG_003.jpg', 'IMG_999.jpg'])
  })

  it('flags a manually-removed file as missing without dropping it from the sidecar', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const editsDir = await sessionDir.getDirectoryHandle('Edits')
    await editsDir.removeEntry('IMG_002.jpg') // removed directly on disk, bypassing the app

    const result = await store.rescan(SESSION_NAME)

    expect(result.added).toEqual([])
    expect(result.missing).toEqual(['IMG_002.jpg'])

    // Still present in photoOrder — rescan flags, never silently drops.
    const detail = await store.getSession(SESSION_NAME)
    expect(detail.photoOrder).toContain('IMG_002.jpg')
  })
})

describe('S2: addPhotos', () => {
  it('copies picked file bytes into Edits\\ and appends to photoOrder', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    const pickedHandle = new MockFileHandle('IMG_010.jpg', 'fake-jpeg-bytes')
    const originalPicker = (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker
    ;(window as unknown as { showOpenFilePicker: () => Promise<MockFileHandle[]> }).showOpenFilePicker = async () => [
      pickedHandle,
    ]

    try {
      const added = await store.addPhotos(SESSION_NAME)
      expect(added).toEqual(['IMG_010.jpg'])

      const detail = await store.getSession(SESSION_NAME)
      expect(detail.photoOrder).toContain('IMG_010.jpg')

      const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
      const editsDir = await sessionDir.getDirectoryHandle('Edits')
      const copiedHandle = await editsDir.getFileHandle('IMG_010.jpg')
      const text = await copiedHandle._getContentText()
      expect(text).toBe('fake-jpeg-bytes')
    } finally {
      if (originalPicker === undefined) {
        delete (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker
      } else {
        ;(window as unknown as { showOpenFilePicker: unknown }).showOpenFilePicker = originalPicker
      }
    }
  })

  it('returns an empty array when the picker is cancelled', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    const originalPicker = (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker
    ;(window as unknown as { showOpenFilePicker: () => Promise<MockFileHandle[]> }).showOpenFilePicker = async () => {
      throw new DOMException('cancelled', 'AbortError')
    }

    try {
      const added = await store.addPhotos(SESSION_NAME)
      expect(added).toEqual([])
    } finally {
      if (originalPicker === undefined) {
        delete (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker
      } else {
        ;(window as unknown as { showOpenFilePicker: unknown }).showOpenFilePicker = originalPicker
      }
    }
  })
})

describe('S3: copyPhoto', () => {
  it('copy leaves the source untouched and writes correct bytes + edit-state into the destination', async () => {
    const root = makeSessionDirWithDestination()
    const store = makeStore(root)

    await store.getSession(SESSION_NAME)
    await store.saveEdits(SESSION_NAME, 'IMG_001.jpg', makeEdits({ exposure: 33, contrast: -8 }))

    const destFilename = await store.copyPhoto(SESSION_NAME, 'IMG_001.jpg', OTHER_SESSION_NAME)
    expect(destFilename).toBe('IMG_001.jpg')

    // Source is completely untouched: file still present, photoOrder/edits unchanged.
    const sourceDetail = await store.getSession(SESSION_NAME)
    expect(sourceDetail.photoOrder).toEqual(['IMG_001.jpg', 'IMG_002.jpg', 'IMG_003.jpg'])
    const sourceEdits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
    expect(sourceEdits).toEqual(makeEdits({ exposure: 33, contrast: -8 }))
    const sourceSessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const sourceEditsDir = await sourceSessionDir.getDirectoryHandle('Edits')
    await expect(sourceEditsDir.getFileHandle('IMG_001.jpg')).resolves.toBeDefined()

    // Destination has the file, with correct bytes and copied edit-state.
    const destSessionDir = await root.getDirectoryHandle(OTHER_SESSION_NAME)
    const destEditsDir = await destSessionDir.getDirectoryHandle('Edits')
    const destFileHandle = await destEditsDir.getFileHandle('IMG_001.jpg')
    const destFile = await destFileHandle.getFile()
    const sourceFileHandle = await sourceEditsDir.getFileHandle('IMG_001.jpg')
    const sourceFile = await sourceFileHandle.getFile()
    expect(await destFile.text()).toBe(await sourceFile.text())

    const destDetail = await store.getSession(OTHER_SESSION_NAME)
    expect(destDetail.photoOrder).toContain('IMG_001.jpg')
    const destEdits = await store.getEdits(OTHER_SESSION_NAME, 'IMG_001.jpg')
    expect(destEdits).toEqual(makeEdits({ exposure: 33, contrast: -8 }))
  })

  it('disambiguates the destination filename instead of overwriting an existing file', async () => {
    const root = makeSessionDirWithDestination()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    // Pre-seed a same-named file already sitting in the destination.
    const destSessionDir = await root.getDirectoryHandle(OTHER_SESSION_NAME)
    const destEditsDir = await destSessionDir.getDirectoryHandle('Edits')
    destEditsDir._addFile('IMG_001.jpg', 'unrelated-existing-photo-bytes')

    const destFilename = await store.copyPhoto(SESSION_NAME, 'IMG_001.jpg', OTHER_SESSION_NAME)

    expect(destFilename).toBe('IMG_001 (2).jpg')
    // The pre-existing destination file must be untouched.
    const preExisting = await destEditsDir.getFileHandle('IMG_001.jpg')
    expect(await (await preExisting.getFile()).text()).toBe('unrelated-existing-photo-bytes')
  })

  it('defaults to identity Light-panel values in the destination when the source has no saved edits', async () => {
    const root = makeSessionDirWithDestination()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    await store.copyPhoto(SESSION_NAME, 'IMG_002.jpg', OTHER_SESSION_NAME)

    const destEdits = await store.getEdits(OTHER_SESSION_NAME, 'IMG_002.jpg')
    expect(destEdits).toEqual(makeEdits({}))
  })
})

describe('S3: move (copyPhoto + removeMovedPhoto as separate confirmed steps)', () => {
  it("removeMovedPhoto deletes the original only after the destination copy already exists — never fires atomically with the copy", async () => {
    const root = makeSessionDirWithDestination()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    // Step 1: copy. Source must still have the file at this point — the
    // "move" is not a single atomic action.
    await store.copyPhoto(SESSION_NAME, 'IMG_001.jpg', OTHER_SESSION_NAME)
    const afterCopy = await store.getSession(SESSION_NAME)
    expect(afterCopy.photoOrder).toContain('IMG_001.jpg')

    // Verify destination write actually landed before doing the destructive step.
    const destDetail = await store.getSession(OTHER_SESSION_NAME)
    expect(destDetail.photoOrder).toContain('IMG_001.jpg')

    // Step 2 (separate, explicitly confirmed by the caller): remove the original.
    await store.removeMovedPhoto(SESSION_NAME, 'IMG_001.jpg')

    const afterMove = await store.getSession(SESSION_NAME)
    expect(afterMove.photoOrder).toEqual(['IMG_002.jpg', 'IMG_003.jpg'])

    const sourceSessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const sourceEditsDir = await sourceSessionDir.getDirectoryHandle('Edits')
    await expect(sourceEditsDir.getFileHandle('IMG_001.jpg')).rejects.toThrow()

    // Destination copy remains intact after the source removal.
    const destAfter = await store.getSession(OTHER_SESSION_NAME)
    expect(destAfter.photoOrder).toContain('IMG_001.jpg')
  })

  it('removeMovedPhoto also drops the sidecar entry, not just the file', async () => {
    const root = makeSessionDirWithDestination()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)
    await store.saveEdits(SESSION_NAME, 'IMG_001.jpg', makeEdits({ exposure: 10, contrast: 5 }))

    await store.copyPhoto(SESSION_NAME, 'IMG_001.jpg', OTHER_SESSION_NAME)
    await store.removeMovedPhoto(SESSION_NAME, 'IMG_001.jpg')

    // Re-adding a file of the same name later should not resurrect stale edits.
    const edits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
    expect(edits).toEqual(makeEdits({}))
  })
})

describe('debounced saves', () => {
  it('multiple rapid saveEdits-driven calls result in only one underlying file write', async () => {
    vi.useFakeTimers()
    try {
      const root = makeSessionDir()
      const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
      const cockpitDir = await sessionDir.getDirectoryHandle('.cockpit', { create: true })
      const fileHandle = await cockpitDir.getFileHandle('session.json', { create: true })

      const writeSpy = vi.spyOn(fileHandle, 'createWritable')

      const store = makeStore(root)
      await store.getSession(SESSION_NAME)
      writeSpy.mockClear()

      // Simulate the debounce seam the editor page builds around saveEdits:
      // rapid slider-tick calls collapse to a single underlying write.
      const { debounce } = await import('../lib/debounce')
      const debouncedSave = debounce((exposure: number, contrast: number) => {
        void store.saveEdits(SESSION_NAME, 'IMG_001.jpg', makeEdits({ exposure, contrast }))
      }, 500)

      debouncedSave(1, 0)
      debouncedSave(2, 0)
      debouncedSave(3, 0)
      debouncedSave(4, 0)

      expect(writeSpy).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(500)

      expect(writeSpy).toHaveBeenCalledTimes(1)
      const edits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
      expect(edits).toEqual(makeEdits({ exposure: 4, contrast: 0 }))
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('S8: listPresets/savePreset', () => {
  it('listPresets returns all 7 built-ins with no vault-wide presets.json yet', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    const presets = await store.listPresets()

    expect(presets).toHaveLength(7)
    expect(presets.every((p) => p.isBuiltIn)).toBe(true)
    expect(presets.map((p) => p.id)).toContain('harris-signature')
  })

  it('savePreset appends a custom preset that round-trips via listPresets on a fresh store instance', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    const saved = await store.savePreset('My Look', { exposure: 12, contrast: -3 })
    expect(saved.isBuiltIn).toBe(false)
    expect(saved.name).toBe('My Look')
    expect(saved.edits).toEqual({ exposure: 12, contrast: -3 })

    // Simulate reload: fresh store instance reading the same backing tree.
    const reloadedStore = makeStore(root)
    const presets = await reloadedStore.listPresets()

    expect(presets).toHaveLength(8) // 7 built-ins + 1 custom
    const custom = presets.find((p) => p.name === 'My Look')
    expect(custom).toBeDefined()
    expect(custom!.isBuiltIn).toBe(false)
    expect(custom!.edits).toEqual({ exposure: 12, contrast: -3 })
  })

  it('persists presets.json at the ROOT (vault-wide), not inside any one session folder', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    await store.savePreset('Root Level Look', { saturation: 5 })

    const cockpitDir = await root.getDirectoryHandle('.cockpit')
    const fileHandle = await cockpitDir.getFileHandle('presets.json')
    const file = await fileHandle.getFile()
    const json = JSON.parse(await file.text())

    expect(json.customPresets).toHaveLength(1)
    expect(json.customPresets[0]).toMatchObject({ name: 'Root Level Look', isBuiltIn: false })
  })

  it('disambiguates a custom preset id that collides with an existing one', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    const first = await store.savePreset('Warm Farm', { exposure: 1 }) // collides with built-in id "warm-farm"
    expect(first.id).not.toBe('warm-farm')

    const presets = await store.listPresets()
    expect(presets.filter((p) => p.name === 'Warm Farm')).toHaveLength(2) // built-in + custom
  })
})

describe('S8: saveEdits appliedPresetName label', () => {
  it('setting appliedPresetName on saveEdits persists it, readable via getAppliedPresetName', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    await store.getSession(SESSION_NAME)
    await store.saveEdits(SESSION_NAME, 'IMG_001.jpg', makeEdits({ exposure: 6 }), 'Harris Signature')

    const label = await store.getAppliedPresetName(SESSION_NAME, 'IMG_001.jpg')
    expect(label).toBe('Harris Signature')
  })

  it('a plain saveEdits with no appliedPresetName argument leaves an existing label untouched', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    await store.getSession(SESSION_NAME)
    await store.saveEdits(SESSION_NAME, 'IMG_001.jpg', makeEdits({ exposure: 6 }), 'Harris Signature')
    // Simulate a later plain slider tweak (no preset argument) — label must survive.
    await store.saveEdits(SESSION_NAME, 'IMG_001.jpg', makeEdits({ exposure: 9 }))

    const label = await store.getAppliedPresetName(SESSION_NAME, 'IMG_001.jpg')
    expect(label).toBe('Harris Signature')
    const edits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
    expect(edits.global.exposure).toBe(9)
  })

  it('getAppliedPresetName returns null when no preset has ever been applied', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    await store.getSession(SESSION_NAME)
    const label = await store.getAppliedPresetName(SESSION_NAME, 'IMG_001.jpg')
    expect(label).toBeNull()
  })
})
