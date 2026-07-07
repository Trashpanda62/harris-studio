import {
  CROP_RATIO_PRESETS,
  ROTATE_MAX_DEG,
  ROTATE_MIN_DEG,
  centeredCropForRatio,
  clampRotationDeg,
  fullFrameCropRect,
  rotateBy90,
} from '../lib/geometry'
import type { TransformEdits } from '../store/SessionStore'

// S7 Geometry panel — built as the plan's two explicitly separate steps:
//  1. Rotate/straighten: a free-angle slider (-45..+45) + 90-degree
//     quick-rotate buttons. Sprite/container transform only, no shader.
//  2. Crop: ratio preset buttons (1:1, 4:5, 16:9, Free) that snap the crop
//     rect to a centered ratio-locked rect; the actual free-drag rectangle
//     itself is CropOverlay.tsx (rendered over the canvas in PhotoEditor,
//     not here — this panel only holds the preset buttons + numeric
//     readout, matching the flat "sliders/buttons, no extra state" pattern
//     used by ColorPanel/EffectsPanel).
//
// Flip (flipH/flipV) is a plain toggle button per the plan's "stub is fine"
// allowance — trivial scope beyond the two core asks.

interface GeometryPanelProps {
  transform: TransformEdits
  /** Aspect ratio (width/height) of the currently-loaded photo's PIXELS —
   * needed to convert a real-world ratio preset (e.g. "1:1") into a
   * normalized crop rect via centeredCropForRatio. */
  imageAspect: number
  onChange: (patch: Partial<TransformEdits>) => void
  onRelease: (patch: Partial<TransformEdits>) => void
}

export function GeometryPanel({ transform, imageAspect, onChange, onRelease }: GeometryPanelProps) {
  const handleRotateSlider = (value: number) => {
    onChange({ rotationDeg: clampRotationDeg(value) })
  }

  const handleRotateRelease = (value: number) => {
    onRelease({ rotationDeg: clampRotationDeg(value) })
  }

  const handleQuickRotate = (direction: 1 | -1) => {
    // Quick-rotate is a discrete, single-shot action (not a drag), so
    // change+release both fire immediately, same as a button-driven edit
    // elsewhere in the editor (e.g. B&W toggle in ColorPanel).
    const next = rotateBy90(transform.rotationDeg, direction)
    onChange({ rotationDeg: next })
    onRelease({ rotationDeg: next })
  }

  const handleRatioPreset = (label: string, ratio: number | null) => {
    if (ratio === null) {
      // "Free": unlock the aspect ratio but keep the current rect as-is.
      onChange({ aspectLock: null })
      onRelease({ aspectLock: null })
      return
    }
    const cropRect = centeredCropForRatio(ratio, imageAspect)
    onChange({ cropRect, aspectLock: label })
    onRelease({ cropRect, aspectLock: label })
  }

  const handleResetCrop = () => {
    const cropRect = fullFrameCropRect()
    onChange({ cropRect, aspectLock: null })
    onRelease({ cropRect, aspectLock: null })
  }

  return (
    <div>
      <h2 style={{ fontSize: 16, marginBottom: 12 }}>Geometry</h2>

      <div style={{ marginBottom: 24 }}>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Rotate / Straighten</h3>
        <div style={{ marginBottom: 12 }}>
          <label htmlFor="rotate-slider">Angle ({transform.rotationDeg.toFixed(1)}°)</label>
          <input
            id="rotate-slider"
            type="range"
            min={ROTATE_MIN_DEG}
            max={ROTATE_MAX_DEG}
            step={0.1}
            value={transform.rotationDeg}
            onChange={(e) => handleRotateSlider(Number(e.target.value))}
            onMouseUp={(e) => handleRotateRelease(Number((e.target as HTMLInputElement).value))}
            onTouchEnd={(e) => handleRotateRelease(Number((e.target as HTMLInputElement).value))}
            onKeyUp={(e) => handleRotateRelease(Number((e.target as HTMLInputElement).value))}
            style={{ width: '100%' }}
          />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" onClick={() => handleQuickRotate(-1)}>
            Rotate -90&deg;
          </button>
          <button type="button" onClick={() => handleQuickRotate(1)}>
            Rotate +90&deg;
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button
            type="button"
            aria-pressed={!!transform.flipH}
            onClick={() => {
              const flipH = !transform.flipH
              onChange({ flipH })
              onRelease({ flipH })
            }}
          >
            Flip Horizontal
          </button>
          <button
            type="button"
            aria-pressed={!!transform.flipV}
            onClick={() => {
              const flipV = !transform.flipV
              onChange({ flipV })
              onRelease({ flipV })
            }}
          >
            Flip Vertical
          </button>
        </div>
      </div>

      <div>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Crop</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          {CROP_RATIO_PRESETS.map(({ label, ratio }) => (
            <button
              key={label}
              type="button"
              aria-pressed={
                ratio === null ? transform.aspectLock === null : transform.aspectLock === label
              }
              onClick={() => handleRatioPreset(label, ratio)}
              style={{
                fontWeight: transform.aspectLock === label || (ratio === null && !transform.aspectLock) ? 700 : 400,
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" onClick={handleResetCrop}>
          Reset Crop
        </button>
      </div>
    </div>
  )
}
