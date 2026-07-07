import { useCallback, useRef, useState } from 'react'
import type { CropHandle } from '../lib/geometry'
import { moveCropRect, resizeCropRect } from '../lib/geometry'
import type { TransformEdits } from '../store/SessionStore'

// S7 crop UI — the free-drag rectangle overlay + interactive handles. This
// is a plain absolutely-positioned DOM layer stacked on top of the PixiJS
// canvas container (not drawn inside the WebGL canvas itself): the canvas
// already shows the Lightroom-style crop SHADING (see pixiRenderer.ts's
// cropOverlay Graphics), and this component adds the draggable
// rectangle/handles on top in plain HTML, which is far simpler to build
// correct pointer-drag interaction for than WebGL hit-testing.
//
// Coordinates: the crop rect is stored normalized 0..1 against the ORIGINAL
// image (see CropRect in geometry.ts). This component positions everything
// with CSS percentages, so it never needs to know the actual pixel size of
// the canvas — it just needs to know it's absolutely positioned over an
// element with the same aspect ratio as the photo.

const HANDLE_SIZE = 14

interface HandleSpec {
  handle: CropHandle
  style: React.CSSProperties
  cursor: string
}

const HANDLES: HandleSpec[] = [
  { handle: 'nw', style: { left: '0%', top: '0%' }, cursor: 'nwse-resize' },
  { handle: 'n', style: { left: '50%', top: '0%' }, cursor: 'ns-resize' },
  { handle: 'ne', style: { left: '100%', top: '0%' }, cursor: 'nesw-resize' },
  { handle: 'e', style: { left: '100%', top: '50%' }, cursor: 'ew-resize' },
  { handle: 'se', style: { left: '100%', top: '100%' }, cursor: 'nwse-resize' },
  { handle: 's', style: { left: '50%', top: '100%' }, cursor: 'ns-resize' },
  { handle: 'sw', style: { left: '0%', top: '100%' }, cursor: 'nesw-resize' },
  { handle: 'w', style: { left: '0%', top: '50%' }, cursor: 'ew-resize' },
]

interface CropOverlayProps {
  transform: TransformEdits
  /** Fires continuously while dragging (handle resize or body move) — cheap
   * state + preview update, matching the rest of the editor's live-drag
   * convention. */
  onChange: (cropRect: TransformEdits['cropRect']) => void
  /** Fires once on drag release — the trigger for the debounced sidecar
   * save, matching handleCurveRelease's convention in PhotoEditor.tsx. */
  onRelease: (cropRect: TransformEdits['cropRect']) => void
  /** Locked aspect ratio (normalized image-space w/h, i.e. rect.w/rect.h
   * form) to hold while resizing via handles, or null when free. */
  lockedAspectRatio: number | null
}

type DragState =
  | { kind: 'handle'; handle: CropHandle }
  | { kind: 'move'; startPointerU: number; startPointerV: number; startRect: TransformEdits['cropRect'] }

export function CropOverlay({ transform, onChange, onRelease, lockedAspectRatio }: CropOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const rect = transform.cropRect

  const clientToUv = useCallback((clientX: number, clientY: number): [number, number] => {
    const el = containerRef.current
    if (!el) return [0, 0]
    const box = el.getBoundingClientRect()
    const u = box.width > 0 ? (clientX - box.left) / box.width : 0
    const v = box.height > 0 ? (clientY - box.top) / box.height : 0
    return [u, v]
  }, [])

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag) return
    const [u, v] = clientToUv(e.clientX, e.clientY)
    if (drag.kind === 'handle') {
      onChange(resizeCropRect(rect, drag.handle, u, v, lockedAspectRatio))
    } else {
      const du = u - drag.startPointerU
      const dv = v - drag.startPointerV
      onChange(moveCropRect(drag.startRect, du, dv))
    }
  }

  const endDrag = (e: React.PointerEvent) => {
    if (!drag) return
    ;(e.target as Element).releasePointerCapture(e.pointerId)
    setDrag(null)
    onRelease(rect)
  }

  const startHandleDrag = (handle: CropHandle) => (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    ;(e.target as Element).setPointerCapture(e.pointerId)
    setDrag({ kind: 'handle', handle })
  }

  const startMoveDrag = (e: React.PointerEvent) => {
    e.preventDefault()
    const [u, v] = clientToUv(e.clientX, e.clientY)
    ;(e.target as Element).setPointerCapture(e.pointerId)
    setDrag({ kind: 'move', startPointerU: u, startPointerV: v, startRect: rect })
  }

  return (
    <div
      ref={containerRef}
      data-testid="crop-overlay"
      style={{ position: 'absolute', inset: 0, touchAction: 'none' }}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {/* The draggable rectangle body — moves the whole crop rect. */}
      <div
        role="button"
        aria-label="Move crop rectangle"
        onPointerDown={startMoveDrag}
        style={{
          position: 'absolute',
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.w * 100}%`,
          height: `${rect.h * 100}%`,
          border: '1.5px solid #ffffff',
          boxShadow: '0 0 0 1px rgba(0,0,0,0.6)',
          cursor: 'move',
          boxSizing: 'border-box',
        }}
      >
        {/* Rule-of-thirds guide lines, purely visual. */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            gridTemplateColumns: '1fr 1fr 1fr',
            gridTemplateRows: '1fr 1fr 1fr',
            pointerEvents: 'none',
          }}
        >
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} style={{ border: '0.5px solid rgba(255,255,255,0.35)' }} />
          ))}
        </div>

        {HANDLES.map(({ handle, style, cursor }) => (
          <div
            key={handle}
            role="button"
            aria-label={`Resize crop rectangle (${handle})`}
            onPointerDown={startHandleDrag(handle)}
            style={{
              position: 'absolute',
              ...style,
              width: HANDLE_SIZE,
              height: HANDLE_SIZE,
              marginLeft: -HANDLE_SIZE / 2,
              marginTop: -HANDLE_SIZE / 2,
              background: '#ffffff',
              border: '1.5px solid #1a1a1a',
              borderRadius: 2,
              cursor,
            }}
          />
        ))}
      </div>
    </div>
  )
}
