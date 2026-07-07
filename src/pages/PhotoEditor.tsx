import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { sessionStore } from '../store/storeInstance'
import { debounce } from '../lib/debounce'
import { DevelopRenderer } from '../lib/pixiRenderer'
import { ToneCurveEditor } from '../components/ToneCurveEditor'
import type { GlobalEdits, HslBandAdjustment, PhotoEdits } from '../store/SessionStore'
import type { CurvePoint } from '../lib/toneCurve'
import { DEFAULT_EDITS } from '../store/sessionJson'
import type { HslBandName } from '../lib/hslBands'
import { ColorPanel } from '../components/ColorPanel'
import { EffectsPanel } from '../components/EffectsPanel'

// S4: real shader-based Light panel (PixiJS + custom GLSL develop shader —
// see src/lib/pixiRenderer.ts + src/lib/developShader.ts for the pipeline).
// Replaces S1's placeholder Canvas2D brightness()/contrast() renderer.
// S5 adds the Color panel (ColorPanel component) — same renderer, extended
// shader (see colorShader.ts). S6 adds the Effects panel (EffectsPanel
// component) — vignette/grain spliced into the same develop shader (see
// effectsShader.ts), clarity/texture/sharpen via a separate 2-pass filter
// (see claritySharpenFilter.ts).

// Reuse the one canonical identity edit-state (sessionJson.ts) instead of
// duplicating field-by-field defaults here.
const DEFAULT_GLOBAL_EDITS: GlobalEdits = DEFAULT_EDITS.global

/** The six Light-panel numeric sliders. Typed as an explicit union (not
 * `keyof GlobalEdits`) so it can never accidentally widen to include the
 * reserved S6/S7 fields, which have no shader implementation yet. */
type LightSliderKey = 'exposure' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks'

const SLIDER_CONTROLS: { key: LightSliderKey; label: string }[] = [
  { key: 'exposure', label: 'Exposure' },
  { key: 'contrast', label: 'Contrast' },
  { key: 'highlights', label: 'Highlights' },
  { key: 'shadows', label: 'Shadows' },
  { key: 'whites', label: 'Whites' },
  { key: 'blacks', label: 'Blacks' },
]

export function PhotoEditor() {
  const { name, id } = useParams<{ name: string; id: string }>()
  const sessionName = name ? decodeURIComponent(name) : ''
  const filename = id ? decodeURIComponent(id) : ''

  const canvasContainerRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<DevelopRenderer | null>(null)

  const [edits, setEdits] = useState<GlobalEdits>(DEFAULT_GLOBAL_EDITS)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const debouncedSave = useMemo(
    () =>
      debounce((toSave: GlobalEdits) => {
        const payload: PhotoEdits = { global: toSave }
        sessionStore.saveEdits(sessionName, filename, payload).catch((err) => {
          setError(err instanceof Error ? err.message : String(err))
        })
      }, 500),
    [sessionName, filename],
  )

  // Create the PixiJS renderer once per photo view; destroy on unmount.
  useEffect(() => {
    if (!sessionName || !filename) return
    let cancelled = false
    let renderer: DevelopRenderer | null = null

    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const [url, savedEdits] = await Promise.all([
          sessionStore.getPhotoBlobUrl(sessionName, filename),
          sessionStore.getEdits(sessionName, filename),
        ])
        if (cancelled) return

        const initialGlobal = savedEdits.global
        const container = canvasContainerRef.current
        if (!container) return

        renderer = await DevelopRenderer.create(container, initialGlobal)
        if (cancelled) {
          renderer.destroy()
          return
        }
        await renderer.loadPhoto(url)
        if (cancelled) {
          renderer.destroy()
          return
        }

        rendererRef.current = renderer
        setEdits(initialGlobal)
        setLoading(false)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err))
          setLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
      if (renderer) renderer.destroy()
      rendererRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionName, filename])

  const applyEdits = (next: GlobalEdits) => {
    setEdits(next)
    rendererRef.current?.updateEdits(next)
    debouncedSave(next)
  }

  const handleSliderChange = (key: LightSliderKey, value: number) => {
    applyEdits({ ...edits, [key]: value })
  }

  // Cheap: update local state + shader uniforms every drag frame. The tone
  // curve doesn't have its own shader uniform per-point though — the curve
  // only affects rendering via the LUT texture, which we deliberately do
  // NOT regenerate here (perf: regen only on release, see below).
  const handleCurveChange = (points: CurvePoint[]) => {
    setEdits((prev) => ({ ...prev, toneCurve: points }))
  }

  // Expensive-ish: regenerate + re-upload the LUT texture, then debounce-save
  // to the sidecar. Only fires on pointer release, not every drag frame.
  const handleCurveRelease = (points: CurvePoint[]) => {
    const next = { ...edits, toneCurve: points }
    setEdits(next)
    rendererRef.current?.updateToneCurve(points)
    debouncedSave(next)
  }

  // S5 Color panel: a single "patch" applier so ColorPanel doesn't need to
  // know about the renderer/debounce plumbing — same live-update + debounced
  // -save pattern as handleSliderChange above.
  const handleColorChange = (patch: Partial<GlobalEdits>) => {
    applyEdits({ ...edits, ...patch })
  }

  const handleHslBandChange = (band: HslBandName, adjustment: HslBandAdjustment) => {
    applyEdits({ ...edits, hsl: { ...edits.hsl, [band]: adjustment } })
  }

  // S6 Effects panel: same single "patch" applier pattern as
  // handleColorChange — EffectsPanel doesn't need to know about the
  // renderer/debounce plumbing.
  const handleEffectsChange = (patch: Partial<GlobalEdits>) => {
    applyEdits({ ...edits, ...patch })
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
        <div
          ref={canvasContainerRef}
          style={{
            maxWidth: '100%',
            width: 640,
            minHeight: 400,
            background: '#000',
            borderRadius: 4,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        />
        <div style={{ minWidth: 260 }}>
          <h2 style={{ fontSize: 16, marginBottom: 12 }}>Light</h2>
          {SLIDER_CONTROLS.map(({ key, label }) => (
            <div key={key} style={{ marginBottom: 16 }}>
              <label htmlFor={`${key}-slider`}>
                {label} ({edits[key]})
              </label>
              <input
                id={`${key}-slider`}
                type="range"
                min={-100}
                max={100}
                value={edits[key]}
                onChange={(e) => handleSliderChange(key, Number(e.target.value))}
                style={{ width: '100%' }}
              />
            </div>
          ))}
          <div style={{ marginTop: 24 }}>
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>Tone Curve</h3>
            <ToneCurveEditor points={edits.toneCurve} onChange={handleCurveChange} onRelease={handleCurveRelease} />
          </div>
          <div style={{ marginTop: 24 }}>
            <ColorPanel edits={edits} onChange={handleColorChange} onHslBandChange={handleHslBandChange} />
          </div>
          <div style={{ marginTop: 24 }}>
            <EffectsPanel edits={edits} onChange={handleEffectsChange} />
          </div>
        </div>
      </div>
    </div>
  )
}
