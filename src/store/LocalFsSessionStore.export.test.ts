// S9 export orchestration tests — exportPhoto/exportSession on
// LocalFsSessionStore. Per the S9 task's testing guidance: jsdom's canvas
// has no real rasterizer ("Not implemented: HTMLCanvasElement's
// getContext()", seen in prior slices), so the actual pixel-baking
// (exportRender.bakePhotoToJpegBlob) is mocked here — these tests focus on
// what IS testable without a real canvas: that exportPhoto/exportSession (a)
// write to the correct Cockpit-Export\ location with the correct
// numeric-prefix filename, (b) never touch Edits\ (source stays untouched),
// (c) exportSession covers the full non-deleted photoOrder and skips
// soft-deleted entries, in order. See exportBake.test.ts for the actual bake
// -order/pixel-math pure-function tests, and exportFilename.test.ts for the
// filename-generation tests.

import { describe, expect, it, vi } from 'vitest'
import { LocalFsSessionStore } from './LocalFsSessionStore'
import { MockDirectoryHandle } from '../test/mockFs'
import type { GlobalEdits, PhotoEdits } from './SessionStore'
import { DEFAULT_EDITS } from './sessionJson'

vi.mock('../lib/exportRender', () => ({
  bakePhotoToJpegBlob: vi.fn(async (_sourceBlob: Blob, _edits: PhotoEdits, _quality?: number) => {
    return new Blob(['fake-jpeg-bytes'], { type: 'image/jpeg' })
  }),
}))

function makeEdits(overrides: Partial<GlobalEdits> = {}): PhotoEdits {
  return {
    global: { ...DEFAULT_EDITS.global, ...overrides },
    transform: { ...DEFAULT_EDITS.transform },
  }
}

function makeSessionDir(): MockDirectoryHandle {
  const root = new MockDirectoryHandle('Sessions')
  const session = root._addDirectory('2026-07-02 Maxfield-Harris Family Day')
  const edits = session._addDirectory('Edits')
  edits._addFile('IMG_001.jpg', 'source-bytes-1')
  edits._addFile('IMG_002.jpg', 'source-bytes-2')
  edits._addFile('IMG_003.jpg', 'source-bytes-3')
  return root
}

function makeStore(root: MockDirectoryHandle): LocalFsSessionStore {
  const store = new LocalFsSessionStore()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store._setRootForTesting(root as any)
  return store
}

const SESSION_NAME = '2026-07-02 Maxfield-Harris Family Day'

describe('LocalFsSessionStore.exportPhoto', () => {
  it('writes the baked JPEG into Cockpit-Export\\ with the correct numeric-prefix filename', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME) // seeds the sidecar with sorted order

    await store.exportPhoto(SESSION_NAME, 'IMG_002.jpg')

    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const exportDir = await sessionDir.getDirectoryHandle('Cockpit-Export')
    const fileHandle = await exportDir.getFileHandle('02_IMG_002.jpg')
    const file = await fileHandle.getFile()
    expect(await file.text()).toBe('fake-jpeg-bytes')
  })

  it('creates the Cockpit-Export\\ folder if absent, without touching Edits\\', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    await store.exportPhoto(SESSION_NAME, 'IMG_001.jpg')

    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    // Cockpit-Export now exists...
    await expect(sessionDir.getDirectoryHandle('Cockpit-Export')).resolves.toBeTruthy()
    // ...and the ORIGINAL Edits\ file is completely untouched.
    const editsDir = await sessionDir.getDirectoryHandle('Edits')
    const originalHandle = await editsDir.getFileHandle('IMG_001.jpg')
    const originalFile = await originalHandle.getFile()
    expect(await originalFile.text()).toBe('source-bytes-1')
  })

  it('returns the baked Blob to the caller', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    const blob = await store.exportPhoto(SESSION_NAME, 'IMG_003.jpg')
    expect(blob).toBeInstanceOf(Blob)
    expect(await blob.text()).toBe('fake-jpeg-bytes')
  })

  it('throws if the filename is not in the active photoOrder', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    await expect(store.exportPhoto(SESSION_NAME, 'nonexistent.jpg')).rejects.toThrow()
  })

  it('bakes using the photo\'s saved edits, not defaults, when edits were saved', async () => {
    const { bakePhotoToJpegBlob } = await import('../lib/exportRender')
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)
    await store.saveEdits(SESSION_NAME, 'IMG_001.jpg', makeEdits({ exposure: 42 }))

    vi.mocked(bakePhotoToJpegBlob).mockClear()
    await store.exportPhoto(SESSION_NAME, 'IMG_001.jpg')

    expect(bakePhotoToJpegBlob).toHaveBeenCalledTimes(1)
    const [, editsArg] = vi.mocked(bakePhotoToJpegBlob).mock.calls[0]
    expect(editsArg.global.exposure).toBe(42)
  })
})

describe('LocalFsSessionStore.exportSession', () => {
  it('exports every photo in the active photoOrder, in order', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    await store.exportSession(SESSION_NAME)

    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const exportDir = await sessionDir.getDirectoryHandle('Cockpit-Export')
    const names: string[] = []
    // Only the baked JPEGs — Cockpit-Export\ also holds delivery.json (the
    // gallery config exportSession ships with the photos).
    for await (const [name] of exportDir.entries()) if (name.endsWith('.jpg')) names.push(name)
    expect(names.sort()).toEqual(['01_IMG_001.jpg', '02_IMG_002.jpg', '03_IMG_003.jpg'])
  })

  it('skips soft-deleted photos entirely — they are not exported and do not consume a numeric slot', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)
    await store.deletePhoto(SESSION_NAME, 'IMG_002.jpg')

    await store.exportSession(SESSION_NAME)

    const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
    const exportDir = await sessionDir.getDirectoryHandle('Cockpit-Export')
    const names: string[] = []
    for await (const [name] of exportDir.entries()) if (name.endsWith('.jpg')) names.push(name)
    // Only 2 active photos remain (IMG_001, IMG_003) — numbered 01/02, not
    // 01/03, so the deleted photo leaves no gap in the sequence.
    expect(names.sort()).toEqual(['01_IMG_001.jpg', '02_IMG_003.jpg'])
  })

  it('reports progress via onProgress, once per exported photo, in order', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)

    const progress: Array<{ done: number; total: number }> = []
    await store.exportSession(SESSION_NAME, (done, total) => progress.push({ done, total }))

    expect(progress).toEqual([
      { done: 1, total: 3 },
      { done: 2, total: 3 },
      { done: 3, total: 3 },
    ])
  })

  it('is a no-op that reports nothing when the session has no active photos', async () => {
    const root = new MockDirectoryHandle('Sessions')
    const session = root._addDirectory('Empty Session')
    session._addDirectory('Edits')
    const store = makeStore(root)
    await store.getSession('Empty Session')

    const progress: Array<{ done: number; total: number }> = []
    await store.exportSession('Empty Session', (done, total) => progress.push({ done, total }))

    expect(progress).toEqual([])
  })
})
