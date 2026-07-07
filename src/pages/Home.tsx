import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { sessionStore } from '../store/storeInstance'
import type { SessionSummary } from '../store/SessionStore'

const FSAA_SUPPORTED = typeof window !== 'undefined' && 'showDirectoryPicker' in window

type ConnectionState = 'checking' | 'never-connected' | 'reconnect-needed' | 'connected'

export function Home() {
  const [state, setState] = useState<ConnectionState>('checking')
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [everConnected, setEverConnected] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refreshSessions = useCallback(async () => {
    try {
      const list = await sessionStore.listSessions()
      setSessions(list)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    if (!FSAA_SUPPORTED) return
    let cancelled = false
    ;(async () => {
      const { connected } = await sessionStore.init()
      if (cancelled) return
      if (connected) {
        setEverConnected(true)
        setState('connected')
        await refreshSessions()
      } else {
        setState('never-connected')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [refreshSessions])

  const handleConnect = async () => {
    setError(null)
    const wasEverConnected = everConnected
    const granted = await sessionStore.requestAccess()
    if (granted) {
      setEverConnected(true)
      setState('connected')
      await refreshSessions()
    } else if (wasEverConnected) {
      setState('reconnect-needed')
    } else {
      setState('never-connected')
    }
  }

  if (!FSAA_SUPPORTED) {
    return (
      <div style={{ padding: 24, maxWidth: 480 }}>
        <h1>Harris Studio</h1>
        <p>Harris Studio requires Chrome or Edge on desktop (File System Access API).</p>
      </div>
    )
  }

  if (state === 'checking') {
    return (
      <div style={{ padding: 24 }}>
        <h1>Harris Studio</h1>
        <p>Checking connection…</p>
      </div>
    )
  }

  if (state === 'never-connected' || state === 'reconnect-needed') {
    const isReconnect = state === 'reconnect-needed'
    return (
      <div style={{ padding: 24, maxWidth: 480 }}>
        <h1>Harris Studio</h1>
        {isReconnect ? (
          <div
            style={{
              border: '2px solid #c0392b',
              background: '#fdecea',
              padding: 16,
              borderRadius: 6,
              marginBottom: 16,
            }}
          >
            <strong>Reconnect needed</strong>
            <p>Permission to your Photos folder has lapsed since last time. Reconnect to continue.</p>
            <button onClick={handleConnect}>Reconnect Photos Folder</button>
          </div>
        ) : (
          <div style={{ marginBottom: 16 }}>
            <p>Connect your Sessions folder to get started.</p>
            <button onClick={handleConnect}>Connect Photos Folder</button>
          </div>
        )}
        {error && <p style={{ color: '#c0392b' }}>{error}</p>}
      </div>
    )
  }

  return (
    <div style={{ padding: 24 }}>
      <h1>Harris Studio</h1>
      {error && <p style={{ color: '#c0392b' }}>{error}</p>}
      {sessions.length === 0 ? (
        <p>No sessions found (no folders with an Edits\ subfolder).</p>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
            gap: 16,
          }}
        >
          {sessions.map((s) => (
            <Link
              key={s.name}
              to={`/session/${encodeURIComponent(s.name)}`}
              style={{
                border: '1px solid #ccc',
                borderRadius: 6,
                padding: 12,
                textDecoration: 'none',
                color: 'inherit',
                display: 'block',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: 140,
                  background: '#eee',
                  marginBottom: 8,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  borderRadius: 4,
                }}
              >
                {s.coverThumbUrl ? (
                  <img
                    src={s.coverThumbUrl}
                    alt={s.name}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <span style={{ color: '#999' }}>No preview</span>
                )}
              </div>
              <div style={{ fontWeight: 600 }}>{s.name}</div>
              <div style={{ color: '#666', fontSize: 14 }}>{s.photoCount} photos</div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
