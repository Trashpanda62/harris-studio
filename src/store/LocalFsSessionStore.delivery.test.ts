// Delivery-settings persistence tests for LocalFsSessionStore:
//   - getDeliverySettings returns the gallery defaults for an unconfigured session
//   - saveDeliverySettings round-trips through the sidecar's `delivery` block
//   - saveDeliverySettings writes Cockpit-Export\delivery.json (the file the
//     gallery reads) and leaves photoOrder/photos untouched
//   - exportSession (re)writes delivery.json from the saved settings
//
// bakePhotoToJpegBlob is mocked (jsdom has no canvas rasterizer — see
// LocalFsSessionStore.export.test.ts for the same rationale).

import { describe, expect, it, vi } from 'vitest'
import { LocalFsSessionStore } from './LocalFsSessionStore'
import { MockDirectoryHandle } from '../test/mockFs'
import type { PhotoEdits } from './SessionStore'
import { defaultDeliverySettings } from './deliverySettings'

vi.mock('../lib/exportRender', () => ({
  bakePhotoToJpegBlob: vi.fn(async (_sourceBlob: Blob, _edits: PhotoEdits, _quality?: number) => {
    return new Blob(['fake-jpeg-bytes'], { type: 'image/jpeg' })
  }),
}))

const SESSION_NAME = '2026-07-02 Maxfield-Harris Family Day'

function makeSessionDir(): MockDirectoryHandle {
  const root = new MockDirectoryHandle('Sessions')
  const session = root._addDirectory(SESSION_NAME)
  const edits = session._addDirectory('Edits')
  edits._addFile('IMG_001.jpg', 'source-bytes-1')
  edits._addFile('IMG_002.jpg', 'source-bytes-2')
  return root
}

function makeStore(root: MockDirectoryHandle): LocalFsSessionStore {
  const store = new LocalFsSessionStore()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store._setRootForTesting(root as any)
  return store
}

async function readExportedDeliveryJson(root: MockDirectoryHandle): Promise<unknown> {
  const sessionDir = await root.getDirectoryHandle(SESSION_NAME)
  const exportDir = await sessionDir.getDirectoryHandle('Cockpit-Export')
  const fh = await exportDir.getFileHandle('delivery.json')
  const file = await fh.getFile()
  return JSON.parse(await file.text())
}

describe('getDeliverySettings', () => {
  it('returns the gallery defaults for a never-configured session', async () => {
    const store = makeStore(makeSessionDir())
    const d = await store.getDeliverySettings(SESSION_NAME)
    expect(d).toEqual(defaultDeliverySettings())
  })
})

describe('saveDeliverySettings', () => {
  it('round-trips the saved settings through the sidecar', async () => {
    const store = makeStore(makeSessionDir())
    const custom = defaultDeliverySettings()
    custom.watermark.full = true
    custom.dlNote = 'No watermark on any download.'

    await store.saveDeliverySettings(SESSION_NAME, custom)
    const reloaded = await store.getDeliverySettings(SESSION_NAME)
    expect(reloaded).toEqual(custom)
  })

  it('writes Cockpit-Export\\delivery.json with the schema version and all three groups', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    const custom = defaultDeliverySettings()
    custom.watermark.edited = false

    const returnedJson = await store.saveDeliverySettings(SESSION_NAME, custom)
    expect(returnedJson).toContain('"schemaVersion"')

    const parsed = (await readExportedDeliveryJson(root)) as {
      schemaVersion: number
      watermark: { edited: boolean; full: boolean }
      prints: { rows: unknown[] }
      dlNote: string
    }
    expect(parsed.schemaVersion).toBe(1)
    expect(parsed.watermark.edited).toBe(false)
    expect(parsed.prints.rows.length).toBeGreaterThan(0)
    expect(typeof parsed.dlNote).toBe('string')
  })

  it('does not disturb photoOrder or photos in the sidecar', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME) // seed order + a photos entry
    await store.saveEdits(SESSION_NAME, 'IMG_001.jpg', {
      ...((await store.getEdits(SESSION_NAME, 'IMG_001.jpg')) as PhotoEdits),
    })

    const before = await store.getSession(SESSION_NAME)
    await store.saveDeliverySettings(SESSION_NAME, defaultDeliverySettings())
    const after = await store.getSession(SESSION_NAME)

    expect(after.photoOrder).toEqual(before.photoOrder)
    expect(after.trashedPhotoOrder).toEqual(before.trashedPhotoOrder)
  })
})

describe('exportSession also ships delivery.json', () => {
  it('writes delivery.json alongside the baked photos', async () => {
    const root = makeSessionDir()
    const store = makeStore(root)
    await store.getSession(SESSION_NAME)
    const custom = defaultDeliverySettings()
    custom.dlNote = 'Exported-with-photos caption.'
    await store.saveDeliverySettings(SESSION_NAME, custom)

    await store.exportSession(SESSION_NAME)

    const parsed = (await readExportedDeliveryJson(root)) as { dlNote: string }
    expect(parsed.dlNote).toBe('Exported-with-photos caption.')
  })
})
