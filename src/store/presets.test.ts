import { describe, expect, it } from 'vitest'
import { applyPreset, BUILTIN_PRESETS } from './presets'
import { DEFAULT_EDITS } from './sessionJson'
import type { GlobalEdits } from './SessionStore'

describe('BUILTIN_PRESETS', () => {
  it('has exactly the 7 starter-pack looks, each with a unique id', () => {
    expect(BUILTIN_PRESETS).toHaveLength(7)
    const ids = BUILTIN_PRESETS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(BUILTIN_PRESETS.every((p) => p.isBuiltIn)).toBe(true)
  })

  it('Harris Signature maps to the exact requested field values', () => {
    const preset = BUILTIN_PRESETS.find((p) => p.id === 'harris-signature')
    expect(preset).toBeDefined()
    expect(preset!.edits).toMatchObject({
      exposure: 6,
      contrast: 8,
      highlights: -10,
      shadows: 5,
      whites: -4,
      blacks: -8,
      temp: 8,
      tint: 0,
      vibrance: 10,
      saturation: -15,
      splitTone: { shadowHue: 200, shadowSat: 8, highlightHue: 40, highlightSat: 10, balance: 0 },
      clarity: 5,
      texture: 5,
      sharpen: { amount: 20, radius: 50, detail: 50 },
    })
    // Fields not mentioned in the spec (vignette/grain) must be absent from
    // the partial patch entirely — applyPreset() must leave them untouched.
    expect(preset!.edits.vignette).toBeUndefined()
    expect(preset!.edits.grain).toBeUndefined()
  })
})

describe('applyPreset', () => {
  it('merges a preset partial into an existing edit-state, leaving non-preset fields untouched', () => {
    const current: GlobalEdits = {
      ...DEFAULT_EDITS.global,
      // Simulate the photographer having already tweaked something the
      // preset doesn't mention.
      hsl: {
        ...DEFAULT_EDITS.global.hsl,
        red: { hue: 12, saturation: 0, luminance: 0 },
      },
    }
    const preset = BUILTIN_PRESETS.find((p) => p.id === 'bright-airy')!

    const result = applyPreset(current, preset)

    // Preset fields landed.
    expect(result.exposure).toBe(18)
    expect(result.contrast).toBe(-5)
    expect(result.splitTone).toEqual({ shadowHue: 200, shadowSat: 4, highlightHue: 45, highlightSat: 6, balance: 0 })
    // Untouched field survives the merge exactly.
    expect(result.hsl.red).toEqual({ hue: 12, saturation: 0, luminance: 0 })
    // Fields the preset never mentions stay at whatever `current` had
    // (identity defaults here).
    expect(result.vignette).toEqual(DEFAULT_EDITS.global.vignette)
    expect(result.grain).toEqual(DEFAULT_EDITS.global.grain)
  })

  it('is a one-time merge — applying twice with different current state each time never mutates the preset object', () => {
    const preset = BUILTIN_PRESETS.find((p) => p.id === 'warm-farm')!
    const before = JSON.stringify(preset)

    applyPreset(DEFAULT_EDITS.global, preset)
    applyPreset({ ...DEFAULT_EDITS.global, exposure: 99 }, preset)

    expect(JSON.stringify(preset)).toBe(before)
  })

  it('B&W Art enables blackAndWhite with the requested channel-mix weights', () => {
    const preset = BUILTIN_PRESETS.find((p) => p.id === 'bw-art')!
    const result = applyPreset(DEFAULT_EDITS.global, preset)
    expect(result.blackAndWhite).toBe(true)
    expect(result.bwMix).toEqual({ r: 0.35, g: 0.55, b: 0.1 })
  })
})
