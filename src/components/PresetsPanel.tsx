import { useState } from 'react'
import type { Preset } from '../store/presets'

// S8 Presets drawer — lists built-in + custom presets by name; click-to-apply
// fires onApply(preset) which the caller (PhotoEditor) merges into the
// current photo's edit-state via applyPreset() — a ONE-TIME merge, never a
// live binding, never auto-reapplied. "Save current as new preset" prompts
// for a name and fires onSaveCurrent(name), which the caller snapshots the
// full current global edit-state into. Same "flat controls, no extra state
// beyond its own UI concerns" pattern as ColorPanel/EffectsPanel/
// GeometryPanel — this component holds only the "name being typed" state.

interface PresetsPanelProps {
  presets: Preset[]
  /** Name of the preset most recently applied to the CURRENT photo (label
   * only — see appliedPresetName doc in sessionJson.ts), or null/undefined
   * if none has been applied yet. */
  appliedPresetName?: string | null
  onApply: (preset: Preset) => void
  onSaveCurrent: (name: string) => void
  saving?: boolean
}

export function PresetsPanel({ presets, appliedPresetName, onApply, onSaveCurrent, saving }: PresetsPanelProps) {
  const [newName, setNewName] = useState('')

  const builtIns = presets.filter((p) => p.isBuiltIn)
  const customs = presets.filter((p) => !p.isBuiltIn)

  const handleSave = () => {
    const trimmed = newName.trim()
    if (!trimmed) return
    onSaveCurrent(trimmed)
    setNewName('')
  }

  return (
    <div>
      <h2 style={{ fontSize: 16, marginBottom: 12 }}>Presets</h2>
      {appliedPresetName && (
        <p style={{ fontSize: 13, opacity: 0.8, marginBottom: 12 }}>Applied: {appliedPresetName}</p>
      )}

      <div style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Starter Pack</h3>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {builtIns.map((preset) => (
            <li key={preset.id} style={{ marginBottom: 6 }}>
              <button
                type="button"
                onClick={() => onApply(preset)}
                aria-pressed={appliedPresetName === preset.name}
                style={{ width: '100%', textAlign: 'left' }}
              >
                {preset.name}
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Custom</h3>
        {customs.length === 0 ? (
          <p style={{ fontSize: 13, opacity: 0.7 }}>No custom presets saved yet.</p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {customs.map((preset) => (
              <li key={preset.id} style={{ marginBottom: 6 }}>
                <button
                  type="button"
                  onClick={() => onApply(preset)}
                  aria-pressed={appliedPresetName === preset.name}
                  style={{ width: '100%', textAlign: 'left' }}
                >
                  {preset.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Save Current As New Preset</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Preset name"
            aria-label="New preset name"
            style={{ flex: 1 }}
          />
          <button type="button" onClick={handleSave} disabled={!newName.trim() || saving}>
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
