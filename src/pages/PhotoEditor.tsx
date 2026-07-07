import { useEffect, useRef, useState, useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { sessionStore } from '../store/storeInstance'
import { debounce } from '../lib/debounce'

// Maps a -100..100 slider value to a CSS/Canvas2D brightness() multiplier
// (1.0 = no change). This is a simple approximation, not color-accurate —
// S1 is proving the wiring, not the real editing engine (that's S4+).
function exposureToBrightness(value: number): number {
  return 1 + value / 100
}

// Maps a -100..100 slider value to a contrast() multiplier (1.0 = no change).
function contrastToMultiplier(value: number): number {
  return 1 + value / 100
}

export function PhotoEditor() {
  const { name, id } = useParams<{ name: string; id: string }>()
  const sessionName = name ? decodeURIComponent(name) : ''
  const filename = id ? decodeURIComponent(id) : ''

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [exposure, setExposure] = useState(0)
  const [contrast, setContrast] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const debouncedSave = useMemo(
    () =>
      debounce((exp: number, con: number) => {
        sessionStore.saveEdits(sessionName, filename, { exposure: exp, contrast: con }).catch((err) => {
          setError(err instanceof Error ? err.message : String(err))
        })
      }, 500),
    [sessionName, filename],
  )

  const draw = (exp: number, con: number) => {
    const canvas = canvasRef.current
    const img = imageRef.current
    if (!canvas || !img) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight

    const brightness = exposureToBrightness(exp)
    const contrastMult = contrastToMultiplier(con)
    ctx.filter = `brightness(${brightness}) contrast(${contrastMult})`
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0)
    ctx.filter = 'none'
  }

  useEffect(() => {
    if (!sessionName || !filename) return
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const [url, edits] = await Promise.all([
          sessionStore.getPhotoBlobUrl(sessionName, filename),
          sessionStore.getEdits(sessionName, filename),
        ])
        if (cancelled) return

        const img = new Image()
        img.onload = () => {
          if (cancelled) return
          imageRef.current = img
          setExposure(edits.exposure)
          setContrast(edits.contrast)
          draw(edits.exposure, edits.contrast)
          setLoading(false)
        }
        img.src = url
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err))
          setLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionName, filename])

  const handleExposureChange = (value: number) => {
    setExposure(value)
    draw(value, contrast)
    debouncedSave(value, contrast)
  }

  const handleContrastChange = (value: number) => {
    setContrast(value)
    draw(exposure, value)
    debouncedSave(exposure, value)
  }

  return (
    <div style={{ padding: 24 }}>
      <p>
        <Link to={`/session/${encodeURIComponent(sessionName)}`}>&larr; {sessionName}</Link>
      </p>
      <h1>{filename}</h1>
      {error && <p style={{ color: '#c0392b' }}>{error}</p>}
      {loading && <p>Loading photo…</p>}
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <canvas
          ref={canvasRef}
          style={{ maxWidth: '100%', width: 640, background: '#000', borderRadius: 4 }}
        />
        <div style={{ minWidth: 240 }}>
          <div style={{ marginBottom: 16 }}>
            <label htmlFor="exposure-slider">Exposure ({exposure})</label>
            <input
              id="exposure-slider"
              type="range"
              min={-100}
              max={100}
              value={exposure}
              onChange={(e) => handleExposureChange(Number(e.target.value))}
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <label htmlFor="contrast-slider">Contrast ({contrast})</label>
            <input
              id="contrast-slider"
              type="range"
              min={-100}
              max={100}
              value={contrast}
              onChange={(e) => handleContrastChange(Number(e.target.value))}
              style={{ width: '100%' }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
