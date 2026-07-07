import { describe, expect, it } from 'vitest'
import { defaultVignette, vignetteMultiplier, vignetteRadialDistance } from './vignette'

describe('vignetteRadialDistance', () => {
  it('is 0 exactly at the image center', () => {
    expect(vignetteRadialDistance(0.5, 0.5, 1, 50)).toBe(0)
  })

  it('is larger at a corner than at an edge midpoint (square image)', () => {
    const corner = vignetteRadialDistance(1, 1, 1, 100)
    const edgeMid = vignetteRadialDistance(1, 0.5, 1, 100)
    expect(corner).toBeGreaterThan(edgeMid)
  })

  it('at roundness=100 (perfect circle), distance is symmetric regardless of aspect', () => {
    const wide = vignetteRadialDistance(1, 0.5, 2, 100)
    const square = vignetteRadialDistance(1, 0.5, 1, 100)
    expect(wide).toBeCloseTo(square, 10)
  })

  it('at roundness=0, a wide image reaches the same normalized dx sooner (aspect-scaled)', () => {
    const wideRoundnessZero = vignetteRadialDistance(0.75, 0.5, 2, 0)
    const squareRoundnessZero = vignetteRadialDistance(0.75, 0.5, 1, 0)
    // aspect=2 scales dx by 1/2, so distance should be smaller than the
    // square (aspect=1, no scaling) case for the same raw dx.
    expect(wideRoundnessZero).toBeLessThan(squareRoundnessZero)
  })

  it('is symmetric across the center on both axes', () => {
    const a = vignetteRadialDistance(0.2, 0.3, 1.5, 40)
    const b = vignetteRadialDistance(0.8, 0.7, 1.5, 40)
    expect(a).toBeCloseTo(b, 10)
  })
})

describe('vignetteMultiplier', () => {
  it('is exactly 1.0 (no-op) at the center for any amount, since distance=0 is always inside the midpoint radius', () => {
    expect(vignetteMultiplier(0, -100, 50, 50)).toBe(1)
    expect(vignetteMultiplier(0, 100, 0, 0)).toBeCloseTo(1, 5)
  })

  it('is exactly 1.0 everywhere when amount=0', () => {
    expect(vignetteMultiplier(0.5, 0, 10, 90)).toBe(1)
    expect(vignetteMultiplier(0.9, 0, 0, 0)).toBe(1)
  })

  it('darkens (multiplier < 1) toward the corner for negative amount', () => {
    const mult = vignetteMultiplier(0.7, -100, 20, 50)
    expect(mult).toBeLessThan(1)
  })

  it('brightens (multiplier > 1) toward the corner for positive amount', () => {
    const mult = vignetteMultiplier(0.7, 100, 20, 50)
    expect(mult).toBeGreaterThan(1)
  })

  it('reaches close to the full 1 + amount/100 swing well past midpoint+feather', () => {
    const mult = vignetteMultiplier(0.9, -100, 0, 0)
    expect(mult).toBeCloseTo(0, 1)
  })

  it('is monotonic (increasingly dark) as distance grows, for a fixed negative amount', () => {
    const distances = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]
    const values = distances.map((d) => vignetteMultiplier(d, -80, 10, 60))
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeLessThanOrEqual(values[i - 1])
    }
  })

  it('a higher midpoint delays the falloff onset (multiplier stays 1.0 longer)', () => {
    const distance = 0.3
    const lowMidpoint = vignetteMultiplier(distance, -100, 10, 50)
    const highMidpoint = vignetteMultiplier(distance, -100, 80, 50)
    // With a higher midpoint, the falloff hasn't started as much yet at the
    // same distance, so the multiplier should be closer to 1 (less dark).
    expect(highMidpoint).toBeGreaterThan(lowMidpoint)
  })
})

describe('defaultVignette', () => {
  it('is a no-op (amount=0) with sane midtone defaults for the other controls', () => {
    const v = defaultVignette()
    expect(v.amount).toBe(0)
    expect(v.midpoint).toBeGreaterThan(0)
    expect(v.feather).toBeGreaterThan(0)
    expect(v.roundness).toBeGreaterThan(0)
  })
})
