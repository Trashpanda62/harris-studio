import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { sessionStore } from '../store/storeInstance'

interface PhotoThumb {
  filename: string
  url: string
}

export function SessionGrid() {
  const { name } = useParams<{ name: string }>()
  const sessionName = name ? decodeURIComponent(name) : ''
  const [photos, setPhotos] = useState<PhotoThumb[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!sessionName) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const detail = await sessionStore.getSession(sessionName)
        const thumbs: PhotoThumb[] = []
        for (const filename of detail.photoOrder) {
          const url = await sessionStore.getPhotoBlobUrl(sessionName, filename)
          thumbs.push({ filename, url })
        }
        if (!cancelled) setPhotos(thumbs)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [sessionName])

  return (
    <div style={{ padding: 24 }}>
      <p>
        <Link to="/">&larr; Home</Link>
      </p>
      <h1>{sessionName}</h1>
      {error && <p style={{ color: '#c0392b' }}>{error}</p>}
      {loading ? (
        <p>Loading photos…</p>
      ) : photos.length === 0 ? (
        <p>No photos found in Edits\.</p>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
            gap: 12,
          }}
        >
          {photos.map((p) => (
            <Link
              key={p.filename}
              to={`/session/${encodeURIComponent(sessionName)}/photo/${encodeURIComponent(p.filename)}`}
              style={{ display: 'block', border: '1px solid #ccc', borderRadius: 4, overflow: 'hidden' }}
            >
              <img src={p.url} alt={p.filename} style={{ width: '100%', height: 160, objectFit: 'cover' }} />
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
