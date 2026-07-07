import { useCallback, useRef, useState } from 'react'
import type { CurvePoint } from '../lib/toneCurve'

// Minimal draggable-point tone-curve widget — a 256x256 SVG grid with a
// FIXED set of point handles (start: the identity 2-point line). This is
// deliberately not a general Bezier/spline editor (the plan calls for
// "keep it as minimal as correctly works"): points can be dragged, but the
// set of points is fixed at creation. Coordinate space matches the LUT
// domain directly (0..255 on both axes) so no remapping is needed before
// calling buildToneCurveLut.

const SIZE = 256

interface ToneCurveEditorProps {
  points: CurvePoint[]
  /** Called continuously while dragging (cheap — UI-only, no LUT rebuild). */
  onChange: (points: CurvePoint[]) => void
  /** Called once on pointer release — the trigger for LUT regen + save. */
  onRelease: (points: CurvePoint[]) => void
}

export function ToneCurveEditor({ points, onChange, onRelease }: ToneCurveEditorProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null)

  const toSvgY = (y: number) => SIZE - y // flip so y=0 is bottom, y=255 is top

  const clientToPoint = useCallback((clientX: number, clientY: number): CurvePoint => {
    const svg = svgRef.current
    if (!svg) return [0, 0]
    const rect = svg.getBoundingClientRect()
    const x = ((clientX - rect.left) / rect.width) * SIZE
    const y = SIZE - ((clientY - rect.top) / rect.height) * SIZE
    return [Math.round(Math.min(255, Math.max(0, x))), Math.round(Math.min(255, Math.max(0, y)))]
  }, [])

  const handlePointerDown = (index: number) => (e: React.PointerEvent) => {
    e.preventDefault()
    ;(e.target as Element).setPointerCapture(e.pointerId)
    setDraggingIndex(index)
  }

  const handlePointerMove = (e: React.PointerEvent) => {
    if (draggingIndex === null) return
    const [x, y] = clientToPoint(e.clientX, e.clientY)
    const next = points.map((p, i): CurvePoint => {
      if (i !== draggingIndex) return p
      // First/last point stay pinned to x=0 / x=255 (the LUT's edge
      // clamping already flat-extends past whatever the endpoints are, but
      // keeping the endpoints at the domain edges makes the widget's visual
      // behavior match the common Lightroom-style curve UX).
      const isEndpoint = i === 0 || i === points.length - 1
      return isEndpoint ? [p[0], y] : [x, y]
    })
    onChange(next)
  }

  const handlePointerUp = (e: React.PointerEvent) => {
    if (draggingIndex === null) return
    ;(e.target as Element).releasePointerCapture(e.pointerId)
    setDraggingIndex(null)
    onRelease(points)
  }

  const pathD = [...points]
    .sort((a, b) => a[0] - b[0])
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0]} ${toSvgY(p[1])}`)
    .join(' ')

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      width={SIZE}
      height={SIZE}
      style={{ background: '#1a1a1a', borderRadius: 4, touchAction: 'none' }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {/* Diagonal identity reference line */}
      <line x1={0} y1={SIZE} x2={SIZE} y2={0} stroke="#444" strokeDasharray="4 4" />
      {/* Curve itself */}
      <path d={pathD} fill="none" stroke="#4da3ff" strokeWidth={2} />
      {/* Draggable point handles */}
      {points.map((p, i) => (
        <circle
          key={i}
          cx={p[0]}
          cy={toSvgY(p[1])}
          r={6}
          fill={draggingIndex === i ? '#ffffff' : '#4da3ff'}
          stroke="#1a1a1a"
          strokeWidth={1.5}
          style={{ cursor: 'pointer' }}
          onPointerDown={handlePointerDown(i)}
        />
      ))}
    </svg>
  )
}
