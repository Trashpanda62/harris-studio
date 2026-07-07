import { describe, expect, it } from 'vitest'
import { DEFAULT_EDITS, diffRescan, makeDefaultSessionJson, reconcilePhotoOrder } from './sessionJson'
import { HSL_BAND_NAMES } from '../lib/hslBands'

describe('makeDefaultSessionJson', () => {
  it('sorts photoOrder and starts with an empty photos map', () => {
    const json = makeDefaultSessionJson('my-session', ['b.jpg', 'a.jpg', 'c.jpg'])
    expect(json.photoOrder).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
    expect(json.photos).toEqual({})
    expect(json.schemaVersion).toBe(1)
    expect(json.sourceSubfolder).toBe('Edits')
  })
})

describe('reconcilePhotoOrder', () => {
  it('appends new on-disk files not yet in photoOrder, sorted', () => {
    const result = reconcilePhotoOrder(['a.jpg', 'c.jpg'], ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'])
    expect(result).toEqual(['a.jpg', 'c.jpg', 'b.jpg', 'd.jpg'])
  })

  it('does not remove entries missing from disk', () => {
    const result = reconcilePhotoOrder(['a.jpg', 'ghost.jpg'], ['a.jpg'])
    expect(result).toEqual(['a.jpg', 'ghost.jpg'])
  })

  it('is a no-op when nothing new on disk', () => {
    const result = reconcilePhotoOrder(['a.jpg', 'b.jpg'], ['a.jpg', 'b.jpg'])
    expect(result).toEqual(['a.jpg', 'b.jpg'])
  })
})

describe('diffRescan', () => {
  it('reports on-disk files not yet known as added', () => {
    const result = diffRescan(['a.jpg', 'b.jpg'], ['a.jpg', 'b.jpg', 'c.jpg'])
    expect(result.added).toEqual(['c.jpg'])
    expect(result.missing).toEqual([])
  })

  it('reports known files no longer on disk as missing, without removing them', () => {
    const result = diffRescan(['a.jpg', 'b.jpg'], ['a.jpg'])
    expect(result.added).toEqual([])
    expect(result.missing).toEqual(['b.jpg'])
  })

  it('reports both added and missing simultaneously', () => {
    const result = diffRescan(['a.jpg', 'ghost.jpg'], ['a.jpg', 'new.jpg'])
    expect(result.added).toEqual(['new.jpg'])
    expect(result.missing).toEqual(['ghost.jpg'])
  })

  it('is a no-op when the sets match exactly', () => {
    const result = diffRescan(['a.jpg', 'b.jpg'], ['a.jpg', 'b.jpg'])
    expect(result.added).toEqual([])
    expect(result.missing).toEqual([])
  })
})

describe('DEFAULT_EDITS (S5 Color-panel defaults)', () => {
  it('has every Color-panel numeric slider at its identity value (0)', () => {
    const g = DEFAULT_EDITS.global
    expect(g.temp).toBe(0)
    expect(g.tint).toBe(0)
    expect(g.vibrance).toBe(0)
    expect(g.saturation).toBe(0)
  })

  it('has an identity (all-zero) adjustment for all 8 HSL bands', () => {
    const g = DEFAULT_EDITS.global
    expect(Object.keys(g.hsl).sort()).toEqual([...HSL_BAND_NAMES].sort())
    for (const band of HSL_BAND_NAMES) {
      expect(g.hsl[band]).toEqual({ hue: 0, saturation: 0, luminance: 0 })
    }
  })

  it('has split-tone at a neutral no-op setting', () => {
    expect(DEFAULT_EDITS.global.splitTone).toEqual({
      shadowHue: 0,
      shadowSat: 0,
      highlightHue: 0,
      highlightSat: 0,
      balance: 0,
    })
  })

  it('has black-and-white off by default with a Rec.709-ish channel mix', () => {
    const g = DEFAULT_EDITS.global
    expect(g.blackAndWhite).toBe(false)
    expect(g.bwMix.r + g.bwMix.g + g.bwMix.b).toBeCloseTo(1, 5)
  })

  it('round-trips through JSON.stringify/parse unchanged (sidecar persistence shape)', () => {
    const roundTripped = JSON.parse(JSON.stringify(DEFAULT_EDITS))
    expect(roundTripped).toEqual(DEFAULT_EDITS)
  })
})

describe('DEFAULT_EDITS (S6 Effects-panel defaults)', () => {
  it('has clarity and texture at their identity value (0)', () => {
    const g = DEFAULT_EDITS.global
    expect(g.clarity).toBe(0)
    expect(g.texture).toBe(0)
  })

  it('has vignette at a no-op amount with sane midtone controls', () => {
    const v = DEFAULT_EDITS.global.vignette
    expect(v.amount).toBe(0)
    expect(v.midpoint).toBeGreaterThan(0)
    expect(v.feather).toBeGreaterThan(0)
    expect(v.roundness).toBeGreaterThan(0)
  })

  it('has grain at a no-op amount with sane midtone controls', () => {
    const g = DEFAULT_EDITS.global.grain
    expect(g.amount).toBe(0)
    expect(g.size).toBeGreaterThan(0)
    expect(g.roughness).toBeGreaterThan(0)
  })

  it('has sharpen at a no-op amount', () => {
    expect(DEFAULT_EDITS.global.sharpen.amount).toBe(0)
  })

  it('still round-trips through JSON.stringify/parse unchanged including S6 fields', () => {
    const roundTripped = JSON.parse(JSON.stringify(DEFAULT_EDITS))
    expect(roundTripped).toEqual(DEFAULT_EDITS)
  })
})
