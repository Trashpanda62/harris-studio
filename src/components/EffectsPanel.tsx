import type { GlobalEdits } from '../store/SessionStore'

// S6 Effects panel UI — vignette (amount/midpoint/feather/roundness), grain
// (amount/size/roughness), clarity + texture sliders, and sharpen
// (amount/radius/detail). Same "flat sliders, no extra state management"
// pattern as ColorPanel.tsx — this component holds no local state at all,
// every edit VALUE flows in as a prop and OUT via onChange, matching the
// rest of the editor's patch-style update convention.

interface EffectsPanelProps {
  edits: GlobalEdits
  /** Patch-style update for any Effects-panel field (clarity/texture/
   * vignette/grain/sharpen). */
  onChange: (patch: Partial<GlobalEdits>) => void
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
}) {
  const id = `effects-slider-${label.replace(/\s+/g, '-').toLowerCase()}`
  return (
    <div style={{ marginBottom: 16 }}>
      <label htmlFor={id}>
        {label} ({value})
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: '100%' }}
      />
    </div>
  )
}

export function EffectsPanel({ edits, onChange }: EffectsPanelProps) {
  return (
    <div>
      <h2 style={{ fontSize: 16, marginBottom: 12 }}>Effects</h2>

      <div style={{ marginBottom: 24 }}>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Detail</h3>
        <Slider
          label="Clarity"
          value={edits.clarity}
          min={-100}
          max={100}
          onChange={(v) => onChange({ clarity: v })}
        />
        <Slider
          label="Texture"
          value={edits.texture}
          min={-100}
          max={100}
          onChange={(v) => onChange({ texture: v })}
        />
        <Slider
          label="Sharpen Amount"
          value={edits.sharpen.amount}
          min={0}
          max={100}
          onChange={(v) => onChange({ sharpen: { ...edits.sharpen, amount: v } })}
        />
        <Slider
          label="Sharpen Radius"
          value={edits.sharpen.radius}
          min={0}
          max={100}
          onChange={(v) => onChange({ sharpen: { ...edits.sharpen, radius: v } })}
        />
        <Slider
          label="Sharpen Detail"
          value={edits.sharpen.detail}
          min={0}
          max={100}
          onChange={(v) => onChange({ sharpen: { ...edits.sharpen, detail: v } })}
        />
      </div>

      <div style={{ marginBottom: 24 }}>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Vignette</h3>
        <Slider
          label="Amount"
          value={edits.vignette.amount}
          min={-100}
          max={100}
          onChange={(v) => onChange({ vignette: { ...edits.vignette, amount: v } })}
        />
        <Slider
          label="Midpoint"
          value={edits.vignette.midpoint}
          min={0}
          max={100}
          onChange={(v) => onChange({ vignette: { ...edits.vignette, midpoint: v } })}
        />
        <Slider
          label="Feather"
          value={edits.vignette.feather}
          min={0}
          max={100}
          onChange={(v) => onChange({ vignette: { ...edits.vignette, feather: v } })}
        />
        <Slider
          label="Roundness"
          value={edits.vignette.roundness}
          min={0}
          max={100}
          onChange={(v) => onChange({ vignette: { ...edits.vignette, roundness: v } })}
        />
      </div>

      <div>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Grain</h3>
        <Slider
          label="Amount"
          value={edits.grain.amount}
          min={0}
          max={100}
          onChange={(v) => onChange({ grain: { ...edits.grain, amount: v } })}
        />
        <Slider
          label="Size"
          value={edits.grain.size}
          min={1}
          max={100}
          onChange={(v) => onChange({ grain: { ...edits.grain, size: v } })}
        />
        <Slider
          label="Roughness"
          value={edits.grain.roughness}
          min={0}
          max={100}
          onChange={(v) => onChange({ grain: { ...edits.grain, roughness: v } })}
        />
      </div>
    </div>
  )
}
