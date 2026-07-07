import { describe, expect, it } from 'vitest'
import {
  defaultHslBandAdjustment,
  defaultHslBands,
  HSL_BAND_CENTER_DEG,
  HSL_BAND_NAMES,
  hslBandWeight,
  hueDistanceDeg,
  smoothstep,
  totalBandWeight,
} from './hslBands'

describe('hueDistanceDeg', () => {
  it('is 0 for identical hues', () => {
    expect(hueDistanceDeg(30, 30)).toBe(0)
  })

  it('is the plain difference for hues within 180deg', () => {
    expect(hueDistanceDeg(10, 40)).toBe(30)
    expect(hueDistanceDeg(40, 10)).toBe(30)
  })

  it('wraps around 0/360 for the shortest path', () => {
    // 350 and 10 are 20deg apart going through 0/360, not 340deg apart.
    expect(hueDistanceDeg(350, 10)).toBe(20)
    expect(hueDistanceDeg(10, 350)).toBe(20)
  })

  it('caps at 180 for opposite hues', () => {
    expect(hueDistanceDeg(0, 180)).toBe(180)
  })
})

describe('smoothstep', () => {
  it('returns 0 at or before edge0 and 1 at or after edge1 (ascending)', () => {
    expect(smoothstep(0, 10, -5)).toBe(0)
    expect(smoothstep(0, 10, 0)).toBe(0)
    expect(smoothstep(0, 10, 10)).toBe(1)
    expect(smoothstep(0, 10, 15)).toBe(1)
  })

  it('is 0.5 at the exact midpoint', () => {
    expect(smoothstep(0, 10, 5)).toBe(0.5)
  })

  it('supports descending edges (edge0 > edge1), as used for band falloff', () => {
    // hslBandWeight relies on smoothstep(45, 0, dist) — edge0 > edge1.
    expect(smoothstep(45, 0, 0)).toBe(1)
    expect(smoothstep(45, 0, 45)).toBe(0)
    expect(smoothstep(45, 0, 22.5)).toBe(0.5)
  })

  it('is monotonic between the edges', () => {
    const values = [0, 2, 4, 6, 8, 10].map((x) => smoothstep(0, 10, x))
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1])
    }
  })
})

describe('HSL_BAND_CENTER_DEG', () => {
  it('has all 8 bands spaced exactly 45deg apart starting at red=0', () => {
    HSL_BAND_NAMES.forEach((band, i) => {
      expect(HSL_BAND_CENTER_DEG[band]).toBe(i * 45)
    })
  })
})

describe('hslBandWeight', () => {
  it('is 1.0 exactly at a band center', () => {
    expect(hslBandWeight('red', 0)).toBe(1)
    expect(hslBandWeight('blue', 225)).toBe(1)
  })

  it('is 0.0 exactly at a neighboring band center (45deg away)', () => {
    expect(hslBandWeight('red', 45)).toBe(0) // orange's center
    expect(hslBandWeight('orange', 0)).toBe(0) // red's center
  })

  it('is 0.0 far away from the band (opposite side of the wheel)', () => {
    expect(hslBandWeight('red', 180)).toBe(0)
  })

  it('handles wraparound correctly for the red band (center=0)', () => {
    // 350deg is 10deg away from red's center (0/360), same as 10deg.
    expect(hslBandWeight('red', 350)).toBeCloseTo(hslBandWeight('red', 10), 10)
  })

  it('is symmetric around the band center', () => {
    const below = hslBandWeight('yellow', 90 - 15)
    const above = hslBandWeight('yellow', 90 + 15)
    expect(below).toBeCloseTo(above, 10)
  })
})

describe('totalBandWeight (partition of unity)', () => {
  it('sums to ~1.0 at every band center', () => {
    for (const band of HSL_BAND_NAMES) {
      expect(totalBandWeight(HSL_BAND_CENTER_DEG[band])).toBeCloseTo(1, 5)
    }
  })

  it('sums to ~1.0 at the midpoint between two adjacent bands', () => {
    // Midpoint between red (0) and orange (45) is 22.5deg.
    expect(totalBandWeight(22.5)).toBeCloseTo(1, 5)
  })

  it('sums to ~1.0 at an arbitrary hue', () => {
    expect(totalBandWeight(137)).toBeCloseTo(1, 5)
  })
})

describe('defaultHslBandAdjustment', () => {
  it('is the identity adjustment (all zeros)', () => {
    expect(defaultHslBandAdjustment()).toEqual({ hue: 0, saturation: 0, luminance: 0 })
  })
})

describe('defaultHslBands', () => {
  it('has an identity entry for all 8 bands', () => {
    const bands = defaultHslBands()
    expect(Object.keys(bands).sort()).toEqual([...HSL_BAND_NAMES].sort())
    for (const band of HSL_BAND_NAMES) {
      expect(bands[band]).toEqual({ hue: 0, saturation: 0, luminance: 0 })
    }
  })
})
