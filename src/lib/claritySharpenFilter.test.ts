import { describe, expect, it } from 'vitest'
import {
  CLARITY_BLUR_STRENGTH,
  defaultClaritySharpenEdits,
  sharpenBlurStrength,
  TEXTURE_BLUR_STRENGTH,
  tiersFromEdits,
} from './claritySharpenFilter'

describe('defaultClaritySharpenEdits', () => {
  it('is a no-op (all amounts 0) with a sane midtone radius/detail for sharpen', () => {
    const edits = defaultClaritySharpenEdits()
    expect(edits.clarity).toBe(0)
    expect(edits.texture).toBe(0)
    expect(edits.sharpen.amount).toBe(0)
    expect(edits.sharpen.radius).toBeGreaterThan(0)
    expect(edits.sharpen.detail).toBeGreaterThan(0)
  })
})

describe('sharpenBlurStrength', () => {
  it('is smallest at radius=0 and largest at radius=100', () => {
    expect(sharpenBlurStrength(0)).toBeLessThan(sharpenBlurStrength(100))
  })

  it('is monotonic across the full radius range', () => {
    const values = [0, 25, 50, 75, 100].map(sharpenBlurStrength)
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThan(values[i - 1])
    }
  })

  it('clamps out-of-range radius values', () => {
    expect(sharpenBlurStrength(-50)).toBe(sharpenBlurStrength(0))
    expect(sharpenBlurStrength(200)).toBe(sharpenBlurStrength(100))
  })
})

describe('tiersFromEdits', () => {
  it('produces no tiers when everything is at its identity default', () => {
    expect(tiersFromEdits(defaultClaritySharpenEdits())).toEqual([])
  })

  it('produces exactly one tier when only clarity is nonzero', () => {
    const tiers = tiersFromEdits({ clarity: 50, texture: 0, sharpen: { amount: 0, radius: 50, detail: 50 } })
    expect(tiers).toHaveLength(1)
    expect(tiers[0].blurStrength).toBe(CLARITY_BLUR_STRENGTH)
    expect(tiers[0].strength).toBeCloseTo(0.5, 10)
  })

  it('produces exactly one tier when only texture is nonzero, with a finer blur radius than clarity', () => {
    const tiers = tiersFromEdits({ clarity: 0, texture: -30, sharpen: { amount: 0, radius: 50, detail: 50 } })
    expect(tiers).toHaveLength(1)
    expect(tiers[0].blurStrength).toBe(TEXTURE_BLUR_STRENGTH)
    expect(tiers[0].blurStrength).toBeLessThan(CLARITY_BLUR_STRENGTH)
    expect(tiers[0].strength).toBeCloseTo(-0.3, 10)
  })

  it('produces exactly one tier when only sharpen is nonzero, using sharpenBlurStrength(radius)', () => {
    const tiers = tiersFromEdits({ clarity: 0, texture: 0, sharpen: { amount: 80, radius: 25, detail: 10 } })
    expect(tiers).toHaveLength(1)
    expect(tiers[0].blurStrength).toBeCloseTo(sharpenBlurStrength(25), 10)
    expect(tiers[0].strength).toBeCloseTo(0.8, 10)
    expect(tiers[0].detailCurve).toBeCloseTo(0.1, 10)
  })

  it('produces all three tiers, in clarity -> texture -> sharpen order, when all are active', () => {
    const tiers = tiersFromEdits({ clarity: 10, texture: 20, sharpen: { amount: 30, radius: 50, detail: 50 } })
    expect(tiers).toHaveLength(3)
    expect(tiers[0].blurStrength).toBe(CLARITY_BLUR_STRENGTH)
    expect(tiers[1].blurStrength).toBe(TEXTURE_BLUR_STRENGTH)
    expect(tiers[2].blurStrength).toBeCloseTo(sharpenBlurStrength(50), 10)
  })

  it('negative clarity/texture values produce a negative strength (softening, not sharpening)', () => {
    const tiers = tiersFromEdits({ clarity: -40, texture: 0, sharpen: { amount: 0, radius: 50, detail: 50 } })
    expect(tiers[0].strength).toBeLessThan(0)
  })
})
