// Hand-rolled in-memory mocks of the File System Access API surface used by
// LocalFsSessionStore. Enough to drive real reconciliation/read-modify-write
// logic under test, without a heavy mocking library.

type Entry = MockFileHandle | MockDirectoryHandle

type FileContent = string | ArrayBuffer | Blob

export class MockFileHandle {
  kind = 'file' as const
  name: string
  private content: FileContent
  private lastModifiedMs: number

  constructor(name: string, content: FileContent = '', lastModifiedMs = Date.now()) {
    this.name = name
    this.content = content
    this.lastModifiedMs = lastModifiedMs
  }

  async getFile(): Promise<File> {
    const blob = new Blob([this.content], { type: 'text/plain' })
    return new File([blob], this.name, { lastModified: this.lastModifiedMs })
  }

  async createWritable(): Promise<{
    write: (data: FileContent) => Promise<void>
    close: () => Promise<void>
  }> {
    let pending: FileContent = ''
    return {
      write: async (data: FileContent) => {
        pending = data
      },
      close: async () => {
        this.content = pending
      },
    }
  }

  /** Test helper — not part of the real API. */
  _getContent(): FileContent {
    return this.content
  }

  /** Test helper — content as text regardless of how it was written. */
  async _getContentText(): Promise<string> {
    const file = await this.getFile()
    return file.text()
  }
}

export class MockDirectoryHandle {
  kind = 'directory' as const
  name: string
  private children = new Map<string, Entry>()

  constructor(name: string) {
    this.name = name
  }

  /** Test helper to seed the tree. */
  _addFile(name: string, content = ''): MockFileHandle {
    const handle = new MockFileHandle(name, content)
    this.children.set(name, handle)
    return handle
  }

  _addDirectory(name: string): MockDirectoryHandle {
    const handle = new MockDirectoryHandle(name)
    this.children.set(name, handle)
    return handle
  }

  async getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<MockDirectoryHandle> {
    const existing = this.children.get(name)
    if (existing && existing.kind === 'directory') return existing
    if (existing && existing.kind === 'file') throw new Error(`${name} is a file, not a directory`)
    if (!opts?.create) {
      const err = new Error(`Directory not found: ${name}`)
      err.name = 'NotFoundError'
      throw err
    }
    return this._addDirectory(name)
  }

  async getFileHandle(name: string, opts?: { create?: boolean }): Promise<MockFileHandle> {
    const existing = this.children.get(name)
    if (existing && existing.kind === 'file') return existing
    if (existing && existing.kind === 'directory') throw new Error(`${name} is a directory, not a file`)
    if (!opts?.create) {
      const err = new Error(`File not found: ${name}`)
      err.name = 'NotFoundError'
      throw err
    }
    return this._addFile(name)
  }

  async *entries(): AsyncGenerator<[string, Entry]> {
    for (const [name, handle] of this.children.entries()) {
      yield [name, handle]
    }
  }

  async removeEntry(name: string): Promise<void> {
    const existing = this.children.get(name)
    if (!existing) {
      const err = new Error(`Entry not found: ${name}`)
      err.name = 'NotFoundError'
      throw err
    }
    this.children.delete(name)
  }

  async queryPermission(): Promise<'granted' | 'denied' | 'prompt'> {
    return 'granted'
  }

  async requestPermission(): Promise<'granted' | 'denied' | 'prompt'> {
    return 'granted'
  }
}

/** Test helper: builds a MockFileHandle exposing an arrayBuffer-capable
 * getFile(), suitable for simulating a showOpenFilePicker() result (used by
 * addPhotos tests). */
export function makeMockPickedFile(name: string, content = 'binary-data'): MockFileHandle {
  return new MockFileHandle(name, content)
}
