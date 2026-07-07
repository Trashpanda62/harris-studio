import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { sessionStore } from '../store/storeInstance'
import { debounce } from '../lib/debounce'
import { DevelopRenderer } from '../lib/pixiRenderer'
import { ToneCurveEditor } from '../components/ToneCurveEditor'
import type { GlobalEdits, HslBandAdjustment, PhotoEdits, TransformEdits } from '../store/SessionStore'
import type { CurvePoint } from '../lib/toneCurve'
import { DEFAULT_EDITS } from '../store/sessionJson'
import type { HslBandName } from '../lib/hslBands'
import { ColorPanel } from '../components/ColorPanel'
import { EffectsPanel } from '../components/EffectsPanel'
import { GeometryPanel } from '../components/GeometryPanel'
import { CropOverlay } from '../components/CropOverlay'
import { PresetsPanel } from '../components/PresetsPanel'
import { applyPreset, type Preset } from '../store/presets'
import { nextPhotoIndex, previousPhotoIndex } from '../lib/photoNav'

// S4: real shader-based Light panel (PixiJS + custom GLSL develop shader —
// see src/lib/pixiRenderer.ts + src/lib/developShader.ts for the pipeline).
// Replaces S1's placeholder Canvas2D brightness()/contrast() renderer.
// S5 adds the Color panel (ColorPanel component) — same renderer, extended
// shader (see colorShader.ts). S6 adds the Effects panel (EffectsPanel
// component) — vignette/grain spliced into the same develop shader (see
// effectsShader.ts), clarity/texture/sharpen via a separate 2-pass filter
// (see claritySharpenFilter.ts). S7 adds the Geometry panel (rotate/
// straighten + crop) — GeometryPanel + CropOverlay components, applied as a
// Sprite/Container TRANSFORM in pixiRenderer.ts, entirely separate from the
// GLSL develop pipeline (see that file's header comment).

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
  const navigate = useNavigate()

  const canvasContainerRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<DevelopRenderer | null>(null)

  const [edits, setEdits] = useState<GlobalEdits>(DEFAULT_GLOBAL_EDITS)
  const [transform, setTransform] = useState<TransformEdits>(DEFAULT_EDITS.transform)
  const [imageAspect, setImageAspect] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // S8: presets (starter pack + custom) + which one (if any) was last
  // clicked-to-apply on THIS photo — label only, see appliedPresetName doc.
  const [presets, setPresets] = useState<Preset[]>([])
  const [appliedPresetName, setAppliedPresetName] = useState<string | null>(null)
  const [presetSaving, setPresetSaving] = useState(false)

  // S9: single-photo export ("bakes the CURRENT edit-state into
  // Cockpit-Export\<NN>_<filename>" — see LocalFsSessionStore.exportPhoto).
  const [exporting, setExporting] = useState(false)
  const [exportMessage, setExportMessage] = useState<string | null>(null)

  // S8: prev/next navigation within the current session's photoOrder —
  // loaded once per sessionName so arrow-key/button nav never needs to
  // return to the grid page. See src/lib/photoNav.ts for the wrap-around
  // index math + its documented rationale.
  const [photoOrder, setPhotoOrder] = useState<string[]>([])

  const debouncedSave = useMemo(
    () =>
      debounce((toSave: PhotoEdits) => {
        sessionStore.saveEdits(sessionName, filename, toSave).catch((err) => {
          setError(err instanceof Error ? err.message : String(err))
        })
      }, 500),
    [sessionName, filename],
  )

  // Load the session's photoOrder once per session (not per photo) so
  // Prev/Next never has to round-trip through the grid page.
  useEffect(() => {
    if (!sessionName) return
    let cancelled = false
    ;(async () => {
      try {
        const detail = await sessionStore.getSession(sessionName)
        if (!cancelled) setPhotoOrder(detail.photoOrder)
      } catch {
        // Non-fatal for the editor itself — Prev/Next simply won't have
        // anywhere to go; the rest of the page still works.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [sessionName])

  // Load presets once (vault-wide, not per-photo) + this photo's applied-
  // preset label whenever the photo changes.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const list = await sessionStore.listPresets()
        if (!cancelled) setPresets(list)
      } catch {
        // Non-fatal — Presets panel just shows empty until reconnect/retry.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!sessionName || !filename) return
    let cancelled = false
    ;(async () => {
      try {
        const label = await sessionStore.getAppliedPresetName(sessionName, filename)
        if (!cancelled) setAppliedPresetName(label)
      } catch {
        if (!cancelled) setAppliedPresetName(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [sessionName, filename])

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
        const initialTransform = savedEdits.transform
        const container = canvasContainerRef.current
        if (!container) return

        renderer = await DevelopRenderer.create(container, initialGlobal, initialTransform)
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
        setTransform(initialTransform)
        setImageAspect(renderer.getImageAspect())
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
    debouncedSave({ global: next, transform })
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
    debouncedSave({ global: next, transform })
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

  // S7 Geometry panel: cheap live-update on every drag tick (rotate slider,
  // crop-handle drag) — pushes the sprite/container transform + local state,
  // but does NOT save (matches handleCurveChange's split from
  // handleCurveRelease — geometry drags are just as chatty as curve drags).
  const handleTransformChange = (patch: Partial<TransformEdits>) => {
    setTransform((prev) => {
      const next = { ...prev, ...patch }
      rendererRef.current?.updateTransform(next)
      return next
    })
  }

  // Fires once on drag release (rotate slider mouseup/keyup, crop-handle
  // pointerup) — the trigger for the debounced sidecar save, same
  // convention as handleCurveRelease.
  const handleTransformRelease = (patch: Partial<TransformEdits>) => {
    setTransform((prev) => {
      const next = { ...prev, ...patch }
      rendererRef.current?.updateTransform(next)
      debouncedSave({ global: edits, transform: next })
      return next
    })
  }

  // The crop overlay's locked aspect ratio needs to be expressed in
  // normalized image-space (rect.w/rect.h terms), not the "real-world" ratio
  // CROP_RATIO_PRESETS uses — derive it from the CURRENT rect whenever a
  // preset is locked, so free-dragging a handle after picking "1:1" keeps
  // that exact ratio rather than re-deriving it from the label.
  const lockedAspectRatio =
    transform.aspectLock && transform.cropRect.h > 0 ? transform.cropRect.w / transform.cropRect.h : null

  // S8: click-to-apply MERGES the preset's partial edits into the CURRENT
  // photo's edit-state (applyPreset() is a pure one-time merge — see
  // presets.ts). Still fully adjustable afterward via any panel; never
  // re-applied automatically, never auto-batch across other photos. Records
  // the preset's name on the sidecar purely as a label (appliedPresetName).
  const handleApplyPreset = (preset: Preset) => {
    const next = applyPreset(edits, preset)
    setEdits(next)
    setAppliedPresetName(preset.name)
    rendererRef.current?.updateEdits(next)
    // Bypass the debounce for this one — applying a preset is a discrete,
    // deliberate click (like a button), not a chatty slider drag, and the
    // label should land in the same write as the merged values.
    sessionStore.saveEdits(sessionName, filename, { global: next, transform }, preset.name).catch((err) => {
      setError(err instanceof Error ? err.message : String(err))
    })
  }

  // S8: "Save current as new preset" — snapshots the CURRENT photo's full
  // global edit-state (every Light/Color/Effects field, not just what a
  // starter preset happened to touch) as a new custom preset, appended to
  // the vault-wide .cockpit/presets.json. Does not touch `transform` —
  // presets are looks/grades, not per-photo geometry.
  const handleSaveCurrentAsPreset = async (name: string) => {
    setPresetSaving(true)
    try {
      const saved = await sessionStore.savePreset(name, { ...edits })
      setPresets((prev) => [...prev, saved])
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPresetSaving(false)
    }
  }

  // S9: export the CURRENT photo (its LAST-SAVED edit-state — export reads
  // from the sidecar, not in-memory `edits`/`transform`, so it always bakes
  // exactly what's persisted; the debounced autosave above means any recent
  // slider drag has almost certainly already landed by the time Steve clicks
  // Export, matching the same "reload survives" contract every other save
  // path relies on).
  const handleExportPhoto = async () => {
    setExporting(true)
    setExportMessage(null)
    setError(null)
    try {
      await sessionStore.exportPhoto(sessionName, filename)
      setExportMessage(`Exported to Cockpit-Export\\ ✓`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setExporting(false)
    }
  }

  // S8 Prev/Next — navigate within the CURRENT session's photoOrder without
  // returning to the grid: just swaps the route param, which re-triggers
  // the photo-load effect above (new image + edit-state, same session).
  const goToOffset = useCallback(
    (indexPicker: (currentIndex: number, orderLength: number) => number) => {
      if (photoOrder.length === 0) return
      const currentIndex = photoOrder.indexOf(filename)
      // If the current photo somehow isn't in photoOrder yet (e.g. still
      // loading), treat it as "before the first" so Next still lands on a
      // sane photo.
      const from = currentIndex === -1 ? -1 : currentIndex
      const nextIndex = indexPicker(from, photoOrder.length)
      if (nextIndex === -1) return
      const nextFilename = photoOrder[nextIndex]
      navigate(`/session/${encodeURIComponent(sessionName)}/photo/${encodeURIComponent(nextFilename)}`)
    },
    [photoOrder, filename, sessionName, navigate],
  )

  const goToPrevious = useCallback(() => goToOffset(previousPhotoIndex), [goToOffset])
  const goToNext = useCallback(() => goToOffset(nextPhotoIndex), [goToOffset])

  // Left/Right arrow keys navigate Prev/Next, as long as focus isn't inside
  // a text input (e.g. the "Save current as new preset" name field) where
  // arrow keys need to move the text cursor instead.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        goToPrevious()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        goToNext()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [goToPrevious, goToNext])

  return (
    <div style={{ padding: 24 }}>
      <p>
        <Link to={`/session/${encodeURIComponent(sessionName)}`}>&larr; {sessionName}</Link>
      </p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button type="button" onClick={goToPrevious} disabled={photoOrder.length === 0} aria-label="Previous photo">
          &larr; Prev
        </button>
        <h1 style={{ margin: 0 }}>{filename}</h1>
        <button type="button" onClick={goToNext} disabled={photoOrder.length === 0} aria-label="Next photo">
          Next &rarr;
        </button>
        <button type="button" onClick={handleExportPhoto} disabled={exporting || loading} style={{ marginLeft: 'auto' }}>
          {exporting ? 'Exporting…' : 'Export'}
        </button>
      </div>
      {error && <p style={{ color: '#c0392b' }}>{error}</p>}
      {exportMessage && <p style={{ color: '#2d6a4f' }}>{exportMessage}</p>}
      {loading && <p>Loading photo…</p>}
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ position: 'relative', width: 640, maxWidth: '100%' }}>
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
          {/* S7 crop free-drag rectangle — a plain DOM overlay stacked on
              top of the PixiJS canvas (see CropOverlay.tsx header comment
              for why it's DOM rather than WebGL hit-testing). Positioned to
              exactly cover the canvas container above. */}
          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            <div style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }}>
              <CropOverlay
                transform={transform}
                onChange={(cropRect) => handleTransformChange({ cropRect })}
                onRelease={(cropRect) => handleTransformRelease({ cropRect })}
                lockedAspectRatio={lockedAspectRatio}
              />
            </div>
          </div>
        </div>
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
          <div style={{ marginTop: 24 }}>
            <GeometryPanel
              transform={transform}
              imageAspect={imageAspect}
              onChange={handleTransformChange}
              onRelease={handleTransformRelease}
            />
          </div>
          <div style={{ marginTop: 24 }}>
            <PresetsPanel
              presets={presets}
              appliedPresetName={appliedPresetName}
              onApply={handleApplyPreset}
              onSaveCurrent={handleSaveCurrentAsPreset}
              saving={presetSaving}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
