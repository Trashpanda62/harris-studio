import { useState } from 'react'
import type { GlobalEdits, HslBandAdjustment } from '../store/SessionStore'
import { HSL_BAND_NAMES, type HslBandName } from '../lib/hslBands'

// S5 Color panel UI — sliders for temp/tint/vibrance/saturation, one
// selectable-band control for the 8 HSL bands (hue/sat/lum per band),
// split-tone shadow/highlight hue+sat+balance, and a B&W toggle with
// channel-mix sliders (shown only when B&W is on, matching Lightroom's
// convention of hiding channel-mix until B&W is active).
//
// Follows the same "flat sliders, no extra state management" pattern as the
// Light panel in PhotoEditor.tsx — this component holds only its own local
// UI state (which HSL band is selected), all edit VALUES flow in as props
// and OUT via onChange/onHslBandChange, same as the rest of the editor.

interface ColorPanelProps {
  edits: GlobalEdits
  /** Patch-style update for any non-HSL-band field (temp/tint/vibrance/
   * saturation/splitTone/blackAndWhite/bwMix). */
  onChange: (patch: Partial<GlobalEdits>) => void
  /** Dedicated callback for a single band's adjustment (kept separate from
   * onChange since it needs the band name, not just a GlobalEdits patch). */
  onHslBandChange: (band: HslBandName, adjustment: HslBandAdjustment) => void
}

const BAND_SWATCH_COLOR: Record<HslBandName, string> = {
  red: '#e74c3c',
  orange: '#e67e22',
  yellow: '#f1c40f',
  green: '#2ecc71',
  aqua: '#1abc9c',
  blue: '#3498db',
  purple: '#9b59b6',
  magenta: '#e84393',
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
  const id = `color-slider-${label.replace(/\s+/g, '-').toLowerCase()}`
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

export function ColorPanel({ edits, onChange, onHslBandChange }: ColorPanelProps) {
  const [selectedBand, setSelectedBand] = useState<HslBandName>('red')
  const bandAdjustment = edits.hsl[selectedBand] ?? { hue: 0, saturation: 0, luminance: 0 }

  return (
    <div>
      <h2 style={{ fontSize: 16, marginBottom: 12 }}>Color</h2>

      <Slider label="Temp" value={edits.temp} min={-100} max={100} onChange={(v) => onChange({ temp: v })} />
      <Slider label="Tint" value={edits.tint} min={-100} max={100} onChange={(v) => onChange({ tint: v })} />
      <Slider
        label="Vibrance"
        value={edits.vibrance}
        min={-100}
        max={100}
        onChange={(v) => onChange({ vibrance: v })}
      />
      <Slider
        label="Saturation"
        value={edits.saturation}
        min={-100}
        max={100}
        onChange={(v) => onChange({ saturation: v })}
      />

      <div style={{ marginTop: 24 }}>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>HSL</h3>
        <div style={{ display: 'flex', gap: 4, marginBottom: 12, flexWrap: 'wrap' }}>
          {HSL_BAND_NAMES.map((band) => (
            <button
              key={band}
              type="button"
              onClick={() => setSelectedBand(band)}
              title={band}
              aria-pressed={selectedBand === band}
              style={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                background: BAND_SWATCH_COLOR[band],
                border: selectedBand === band ? '2px solid #fff' : '2px solid transparent',
                cursor: 'pointer',
                padding: 0,
              }}
            />
          ))}
        </div>
        <Slider
          label={`${selectedBand} Hue`}
          value={bandAdjustment.hue}
          min={-100}
          max={100}
          onChange={(v) => onHslBandChange(selectedBand, { ...bandAdjustment, hue: v })}
        />
        <Slider
          label={`${selectedBand} Saturation`}
          value={bandAdjustment.saturation}
          min={-100}
          max={100}
          onChange={(v) => onHslBandChange(selectedBand, { ...bandAdjustment, saturation: v })}
        />
        <Slider
          label={`${selectedBand} Luminance`}
          value={bandAdjustment.luminance}
          min={-100}
          max={100}
          onChange={(v) => onHslBandChange(selectedBand, { ...bandAdjustment, luminance: v })}
        />
      </div>

      <div style={{ marginTop: 24 }}>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Split Tone</h3>
        <Slider
          label="Shadow Hue"
          value={edits.splitTone.shadowHue}
          min={0}
          max={360}
          onChange={(v) => onChange({ splitTone: { ...edits.splitTone, shadowHue: v } })}
        />
        <Slider
          label="Shadow Saturation"
          value={edits.splitTone.shadowSat}
          min={0}
          max={100}
          onChange={(v) => onChange({ splitTone: { ...edits.splitTone, shadowSat: v } })}
        />
        <Slider
          label="Highlight Hue"
          value={edits.splitTone.highlightHue}
          min={0}
          max={360}
          onChange={(v) => onChange({ splitTone: { ...edits.splitTone, highlightHue: v } })}
        />
        <Slider
          label="Highlight Saturation"
          value={edits.splitTone.highlightSat}
          min={0}
          max={100}
          onChange={(v) => onChange({ splitTone: { ...edits.splitTone, highlightSat: v } })}
        />
        <Slider
          label="Balance"
          value={edits.splitTone.balance}
          min={-100}
          max={100}
          onChange={(v) => onChange({ splitTone: { ...edits.splitTone, balance: v } })}
        />
      </div>

      <div style={{ marginTop: 24 }}>
        <label>
          <input
            type="checkbox"
            checked={edits.blackAndWhite}
            onChange={(e) => onChange({ blackAndWhite: e.target.checked })}
          />{' '}
          Black &amp; White
        </label>
        {edits.blackAndWhite && (
          <div style={{ marginTop: 12 }}>
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>Channel Mix</h3>
            <Slider
              label="Red"
              value={edits.bwMix.r}
              min={-1}
              max={2}
              step={0.01}
              onChange={(v) => onChange({ bwMix: { ...edits.bwMix, r: v } })}
            />
            <Slider
              label="Green"
              value={edits.bwMix.g}
              min={-1}
              max={2}
              step={0.01}
              onChange={(v) => onChange({ bwMix: { ...edits.bwMix, g: v } })}
            />
            <Slider
              label="Blue"
              value={edits.bwMix.b}
              min={-1}
              max={2}
              step={0.01}
              onChange={(v) => onChange({ bwMix: { ...edits.bwMix, b: v } })}
            />
          </div>
        )}
      </div>
    </div>
  )
}
