import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { sessionStore } from '../store/storeInstance'

export function SessionGrid() {
  const { name } = useParams<{ name: string }>()
  const sessionName = name ? decodeURIComponent(name) : ''
  const [photoOrder, setPhotoOrder] = useState<string[]>([])
  const [trashedOrder, setTrashedOrder] = useState<string[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [showTrash, setShowTrash] = useState(false)
  const [dragFilename, setDragFilename] = useState<string | null>(null)
  const [rescanMessage, setRescanMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!sessionName) return
    setLoading(true)
    setError(null)
    try {
      const detail = await sessionStore.getSession(sessionName)
      setPhotoOrder(detail.photoOrder)
      setTrashedOrder(detail.trashedPhotoOrder)

      const allFilenames = [...detail.photoOrder, ...detail.trashedPhotoOrder]
      const entries = await Promise.all(
        allFilenames.map(async (filename) => {
          const url = await sessionStore.getPhotoBlobUrl(sessionName, filename)
          return [filename, url] as const
        }),
      )
      setUrls(Object.fromEntries(entries))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [sessionName])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      await load()
      if (cancelled) return
    })()
    return () => {
      cancelled = true
    }
  }, [load])

  const toggleSelected = (filename: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(filename)) next.delete(filename)
      else next.add(filename)
      return next
    })
  }

  const clearSelection = () => setSelected(new Set())

  const handleDragStart = (filename: string) => {
    setDragFilename(filename)
  }

  const handleDrop = async (targetFilename: string) => {
    if (!dragFilename || dragFilename === targetFilename) {
      setDragFilename(null)
      return
    }
    const current = [...photoOrder]
    const fromIndex = current.indexOf(dragFilename)
    const toIndex = current.indexOf(targetFilename)
    if (fromIndex === -1 || toIndex === -1) {
      setDragFilename(null)
      return
    }
    current.splice(fromIndex, 1)
    current.splice(toIndex, 0, dragFilename)
    setDragFilename(null)
    setPhotoOrder(current) // optimistic
    try {
      await sessionStore.reorderPhotos(sessionName, current)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      await load() // revert to persisted state on failure
    }
  }

  const handleAddPhotos = async () => {
    setBusy(true)
    setError(null)
    try {
      await sessionStore.addPhotos(sessionName)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteSelected = async () => {
    if (selected.size === 0) return
    setBusy(true)
    setError(null)
    try {
      for (const filename of selected) {
        await sessionStore.deletePhoto(sessionName, filename)
      }
      clearSelection()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRestore = async (filename: string) => {
    setBusy(true)
    setError(null)
    try {
      await sessionStore.restorePhoto(sessionName, filename)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleEmptyTrash = async () => {
    if (trashedOrder.length === 0) return
    const confirmed = window.confirm(
      `Permanently delete ${trashedOrder.length} photo(s) from disk? This cannot be undone.`,
    )
    if (!confirmed) return
    setBusy(true)
    setError(null)
    try {
      await sessionStore.emptyTrash(sessionName)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRescan = async () => {
    setBusy(true)
    setError(null)
    setRescanMessage(null)
    try {
      const result = await sessionStore.rescan(sessionName)
      await load()
      const parts: string[] = []
      if (result.added.length > 0) parts.push(`${result.added.length} added: ${result.added.join(', ')}`)
      if (result.missing.length > 0) parts.push(`${result.missing.length} missing: ${result.missing.join(', ')}`)
      setRescanMessage(parts.length > 0 ? parts.join(' — ') : 'No changes found.')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ padding: 24 }}>
      <p>
        <Link to="/">&larr; Home</Link>
      </p>
      <h1>{sessionName}</h1>
      {error && <p style={{ color: '#c0392b' }}>{error}</p>}
      {rescanMessage && <p style={{ color: '#2d6a4f' }}>{rescanMessage}</p>}

      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        <button onClick={handleAddPhotos} disabled={busy}>
          Add Photos
        </button>
        <button onClick={handleRescan} disabled={busy}>
          Rescan
        </button>
        <button onClick={() => setShowTrash((v) => !v)} disabled={busy}>
          {showTrash ? 'Back to Photos' : `Trash (${trashedOrder.length})`}
        </button>
      </div>

      {selected.size > 0 && !showTrash && (
        <div
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            padding: 12,
            marginBottom: 16,
            border: '1px solid #ccc',
            borderRadius: 6,
            background: '#f7f7f8',
          }}
        >
          <strong>{selected.size} selected</strong>
          <button onClick={handleDeleteSelected} disabled={busy}>
            Delete
          </button>
          {/* Move/Copy are visually present per S2 plan scope but wired for
              real in S3 — no-op stubs here, intentionally disabled. */}
          <button disabled title="Coming in S3">
            Move to session…
          </button>
          <button disabled title="Coming in S3">
            Copy to session…
          </button>
          <button onClick={clearSelection} disabled={busy}>
            Clear selection
          </button>
        </div>
      )}

      {loading ? (
        <p>Loading photos…</p>
      ) : showTrash ? (
        trashedOrder.length === 0 ? (
          <p>Trash is empty.</p>
        ) : (
          <>
            <div style={{ marginBottom: 12 }}>
              <button onClick={handleEmptyTrash} disabled={busy}>
                Empty Trash
              </button>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
                gap: 12,
              }}
            >
              {trashedOrder.map((filename) => (
                <div key={filename} style={{ border: '1px solid #ccc', borderRadius: 4, overflow: 'hidden' }}>
                  <img
                    src={urls[filename]}
                    alt={filename}
                    style={{ width: '100%', height: 160, objectFit: 'cover', opacity: 0.5 }}
                  />
                  <div style={{ padding: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12 }}>{filename}</span>
                    <button onClick={() => handleRestore(filename)} disabled={busy}>
                      Restore
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )
      ) : photoOrder.length === 0 ? (
        <p>No photos found in Edits\.</p>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
            gap: 12,
          }}
        >
          {photoOrder.map((filename) => {
            const isSelected = selected.has(filename)
            return (
              <div
                key={filename}
                draggable
                onDragStart={() => handleDragStart(filename)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDrop(filename)}
                style={{
                  border: isSelected ? '2px solid #2d6a4f' : '1px solid #ccc',
                  borderRadius: 4,
                  overflow: 'hidden',
                  position: 'relative',
                  cursor: 'grab',
                }}
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => toggleSelected(filename)}
                  style={{ position: 'absolute', top: 6, left: 6, zIndex: 1, width: 18, height: 18 }}
                  aria-label={`Select ${filename}`}
                />
                <Link to={`/session/${encodeURIComponent(sessionName)}/photo/${encodeURIComponent(filename)}`}>
                  <img
                    src={urls[filename]}
                    alt={filename}
                    style={{ width: '100%', height: 160, objectFit: 'cover', display: 'block' }}
                  />
                </Link>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
