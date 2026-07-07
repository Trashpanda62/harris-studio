import { describe, expect, it } from 'vitest'
import { defaultGrain, grainCoordScale, grainDelta, hashNoise } from './noise'

describe('hashNoise', () => {
  it('is deterministic for the same inputs', () => {
    expect(hashNoise(1.23, 4.56, 7)).toBe(hashNoise(1.23, 4.56, 7))
  })

  it('is in [0, 1) across a range of inputs', () => {
    for (let x = 0; x < 10; x++) {
      for (let y = 0; y < 10; y++) {
        const n = hashNoise(x * 0.37, y * 0.51, 3)
        expect(n).toBeGreaterThanOrEqual(0)
        expect(n).toBeLessThan(1)
      }
    }
  })

  it('produces different values for different seeds at the same coordinate', () => {
    const a = hashNoise(5, 5, 1)
    const b = hashNoise(5, 5, 2)
    expect(a).not.toBe(b)
  })

  it('produces different values for different coordinates with the same seed', () => {
    const a = hashNoise(1, 1, 9)
    const b = hashNoise(2, 2, 9)
    expect(a).not.toBe(b)
  })
})

describe('grainCoordScale', () => {
  it('is 1 for size=1 (finest grain, no coordinate downscale)', () => {
    expect(grainCoordScale(1)).toBe(1)
  })

  it('shrinks as size grows (coarser grain -> smaller coordinate scale)', () => {
    expect(grainCoordScale(50)).toBeLessThan(grainCoordScale(10))
    expect(grainCoordScale(100)).toBeLessThan(grainCoordScale(50))
  })

  it('clamps size<=0 to avoid divide-by-zero (falls back to size=1 behavior)', () => {
    expect(grainCoordScale(0)).toBe(1)
    expect(grainCoordScale(-5)).toBe(1)
  })
})

describe('grainDelta', () => {
  it('is exactly 0 when amount=0, regardless of noise/roughness', () => {
    expect(grainDelta(0.9, 0, 100)).toBe(0)
    // grainDelta(0.1, ...) centers to a negative value (0.1 - 0.5 = -0.4),
    // so at amount=0 the product is -0, not +0 — toBeCloseTo treats them as
    // equal (unlike toBe's Object.is semantics), which is what we actually
    // care about here (zero effect), not the IEEE-754 sign bit.
    expect(grainDelta(0.1, 0, 50)).toBeCloseTo(0, 10)
  })

  it('is exactly 0 when noiseValue=0.5 (centered, no deviation)', () => {
    expect(grainDelta(0.5, 100, 100)).toBe(0)
  })

  it('is exactly 0 when roughness=0, regardless of noise/amount', () => {
    expect(grainDelta(0.9, 100, 0)).toBe(0)
    expect(grainDelta(0.1, 100, 0)).toBeCloseTo(0, 10)
  })

  it('is positive when noise > 0.5 and amount/roughness are positive', () => {
    expect(grainDelta(0.9, 100, 100)).toBeGreaterThan(0)
  })

  it('is negative when noise < 0.5 and amount/roughness are positive', () => {
    expect(grainDelta(0.1, 100, 100)).toBeLessThan(0)
  })

  it('scales monotonically with roughness for a fixed noise/amount', () => {
    const low = grainDelta(0.9, 100, 20)
    const high = grainDelta(0.9, 100, 80)
    expect(high).toBeGreaterThan(low)
  })

  it('scales monotonically with amount for a fixed noise/roughness', () => {
    const low = grainDelta(0.9, 20, 100)
    const high = grainDelta(0.9, 80, 100)
    expect(high).toBeGreaterThan(low)
  })

  it('stays within a bounded +/-0.5 range at full amount/roughness', () => {
    const maxPositive = grainDelta(1, 100, 100)
    const maxNegative = grainDelta(0, 100, 100)
    expect(maxPositive).toBeLessThanOrEqual(0.5)
    expect(maxNegative).toBeGreaterThanOrEqual(-0.5)
  })
})

describe('defaultGrain', () => {
  it('is a no-op (amount=0) with sane midtone defaults for size/roughness', () => {
    const g = defaultGrain()
    expect(g.amount).toBe(0)
    expect(g.size).toBeGreaterThan(0)
    expect(g.roughness).toBeGreaterThan(0)
  })
})
