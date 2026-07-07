import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { sessionStore } from '../store/storeInstance'

type PendingMove = {
  destSession: string
  filenames: string[]
}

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
  const [otherSessions, setOtherSessions] = useState<string[]>([])
  const [pickerMode, setPickerMode] = useState<'move' | 'copy' | null>(null)
  const [pickerTarget, setPickerTarget] = useState('')
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)

  // S9: batch "Export Session" — loops exportPhoto over the active
  // photoOrder (see LocalFsSessionStore.exportSession), reporting progress
  // as "Exporting N/total…" via the onProgress callback.
  const [exporting, setExporting] = useState(false)
  const [exportProgress, setExportProgress] = useState<{ done: number; total: number } | null>(null)
  const [exportMessage, setExportMessage] = useState<string | null>(null)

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

  const openPicker = async (mode: 'move' | 'copy') => {
    setError(null)
    try {
      const all = await sessionStore.listSessions()
      const others = all.map((s) => s.name).filter((n) => n !== sessionName)
      setOtherSessions(others)
      setPickerTarget(others[0] ?? '')
      setPickerMode(mode)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const closePicker = () => {
    setPickerMode(null)
    setPickerTarget('')
  }

  const confirmPicker = async () => {
    if (!pickerMode || !pickerTarget || selected.size === 0) return
    const mode = pickerMode
    const dest = pickerTarget
    const filenames = [...selected]
    setBusy(true)
    setError(null)
    try {
      for (const filename of filenames) {
        await sessionStore.copyPhoto(sessionName, filename, dest)
      }
      closePicker()
      clearSelection()
      setActionMessage(`Copied to ${dest} ✓`)
      if (mode === 'move') {
        setPendingMove({ destSession: dest, filenames })
      }
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const confirmRemoveOriginals = async () => {
    if (!pendingMove) return
    const confirmed = window.confirm(
      `Remove ${pendingMove.filenames.length} original photo(s) from this session? This cannot be undone.`,
    )
    if (!confirmed) return
    setBusy(true)
    setError(null)
    try {
      for (const filename of pendingMove.filenames) {
        await sessionStore.removeMovedPhoto(sessionName, filename)
      }
      setPendingMove(null)
      setActionMessage(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const cancelRemoveOriginals = () => {
    setPendingMove(null)
    setActionMessage(null)
  }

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

  const handleExportSession = async () => {
    if (photoOrder.length === 0) return
    setExporting(true)
    setExportMessage(null)
    setExportProgress({ done: 0, total: photoOrder.length })
    setError(null)
    try {
      await sessionStore.exportSession(sessionName, (done, total) => setExportProgress({ done, total }))
      setExportMessage(`Exported ${photoOrder.length} photo(s) to Cockpit-Export\\ ✓`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setExporting(false)
      setExportProgress(null)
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
      {actionMessage && !pendingMove && <p style={{ color: '#2d6a4f' }}>{actionMessage}</p>}
      {exportProgress && (
        <p style={{ color: '#2d6a4f' }}>
          Exporting {exportProgress.done}/{exportProgress.total}…
        </p>
      )}
      {exportMessage && !exportProgress && <p style={{ color: '#2d6a4f' }}>{exportMessage}</p>}

      {pendingMove && (
        <div
          style={{
            border: '2px solid #2d6a4f',
            background: '#eef7f1',
            padding: 16,
            borderRadius: 6,
            marginBottom: 16,
          }}
        >
          <p style={{ margin: '0 0 8px' }}>
            <strong>Copied to {pendingMove.destSession} ✓</strong>
          </p>
          <p style={{ margin: '0 0 12px' }}>Remove originals from this session?</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={confirmRemoveOriginals} disabled={busy}>
              Remove originals
            </button>
            <button onClick={cancelRemoveOriginals} disabled={busy}>
              Keep originals
            </button>
          </div>
        </div>
      )}

      {pickerMode && (
        <div
          style={{
            border: '1px solid #ccc',
            background: '#f7f7f8',
            padding: 16,
            borderRadius: 6,
            marginBottom: 16,
          }}
        >
          <p style={{ margin: '0 0 8px' }}>
            <strong>{pickerMode === 'move' ? 'Move' : 'Copy'} to session…</strong>
          </p>
          {otherSessions.length === 0 ? (
            <p>No other sessions found.</p>
          ) : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <select value={pickerTarget} onChange={(e) => setPickerTarget(e.target.value)}>
                {otherSessions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <button onClick={confirmPicker} disabled={busy || !pickerTarget}>
                Confirm {pickerMode === 'move' ? 'Move' : 'Copy'}
              </button>
              <button onClick={closePicker} disabled={busy}>
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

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
        <Link
          to={`/session/${encodeURIComponent(sessionName)}/delivery`}
          style={{ marginLeft: 'auto', alignSelf: 'center' }}
        >
          Gallery delivery settings
        </Link>
        <button onClick={handleExportSession} disabled={busy || exporting || photoOrder.length === 0}>
          {exporting ? 'Exporting…' : 'Export Session'}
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
          <button onClick={() => openPicker('move')} disabled={busy}>
            Move to session…
          </button>
          <button onClick={() => openPicker('copy')} disabled={busy}>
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
