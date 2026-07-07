import { describe, expect, it, vi } from 'vitest'
import { LocalFsSessionStore } from './LocalFsSessionStore'
import { MockDirectoryHandle } from '../test/mockFs'

function makeSessionDir(): MockDirectoryHandle {
  const root = new MockDirectoryHandle('Sessions')
  const session = root._addDirectory('2026-07-02 Maxfield-Harris Family Day')
  const edits = session._addDirectory('Edits')
  edits._addFile('IMG_003.jpg')
  edits._addFile('IMG_001.jpg')
  edits._addFile('IMG_002.jpg')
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
        'IMG_001.jpg': { edits: { exposure: 15, contrast: -5 } },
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
    expect(edits).toEqual({ exposure: 15, contrast: -5 })
  })
})

describe('LocalFsSessionStore edits round-trip', () => {
  it('saveEdits followed by getEdits round-trips exposure/contrast through the sidecar', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    await store.getSession(SESSION_NAME) // creates the sidecar first
    await store.saveEdits(SESSION_NAME, 'IMG_001.jpg', { exposure: 42, contrast: -17 })

    const edits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
    expect(edits).toEqual({ exposure: 42, contrast: -17 })
  })

  it('getEdits defaults to {exposure:0, contrast:0} when absent', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)

    const edits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
    expect(edits).toEqual({ exposure: 0, contrast: 0 })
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
        void store.saveEdits(SESSION_NAME, 'IMG_001.jpg', { exposure, contrast })
      }, 500)

      debouncedSave(1, 0)
      debouncedSave(2, 0)
      debouncedSave(3, 0)
      debouncedSave(4, 0)

      expect(writeSpy).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(500)

      expect(writeSpy).toHaveBeenCalledTimes(1)
      const edits = await store.getEdits(SESSION_NAME, 'IMG_001.jpg')
      expect(edits).toEqual({ exposure: 4, contrast: 0 })
    } finally {
      vi.useRealTimers()
    }
  })
})
