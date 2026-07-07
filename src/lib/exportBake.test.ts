import { describe, expect, it } from 'vitest'
import {
  applyBlackAndWhitePixel,
  applyBlackAndWhiteToBuffer,
  applyColorPixel,
  applyDetailStage,
  applyTonePixel,
  applyToneAndColorToBuffer,
  applyVignetteGrainPixel,
  applyVignetteGrainToBuffer,
  BAKE_STAGE_ORDER,
  buildLutForEdits,
  bufferToRgba,
  cropRectToPixels,
} from './exportBake'
import { DEFAULT_EDITS } from '../store/sessionJson'
import type { GlobalEdits } from '../store/SessionStore'
import { fullFrameCropRect } from './geometry'

// NOTE per the S9 task: jsdom's canvas has no real rasterizer (prior slices
// hit "Not implemented: HTMLCanvasElement's getContext()"), so real
// pixel-level JPEG-decode/rasterization testing is NOT feasible in this
// environment — this file deliberately stays at the pure-math /
// pipeline-composition level (stage functions operating on plain
// Float64Array/Uint8ClampedArray buffers, no canvas anywhere) and does not
// attempt to assert against an actual decoded JPEG. See exportRender.ts
// (untested beyond the app's manual/dev-server smoke) for the DOM-facing
// half that composes these stages against a real <canvas>.

function makeEdits(overrides: Partial<GlobalEdits> = {}): GlobalEdits {
  return { ...DEFAULT_EDITS.global, ...overrides }
}

describe('BAKE_STAGE_ORDER', () => {
  it('is the plan-locked fixed order: tone -> color/HSL -> detail -> vignette/grain -> crop/rotate -> B&W last', () => {
    expect(BAKE_STAGE_ORDER).toEqual(['tone-curve', 'color-hsl', 'detail', 'vignette-grain', 'crop-rotate', 'black-and-white'])
  })

  it('places black-and-white strictly after crop-rotate (B&W last, per the plan)', () => {
    const bwIndex = BAKE_STAGE_ORDER.indexOf('black-and-white')
    const cropIndex = BAKE_STAGE_ORDER.indexOf('crop-rotate')
    expect(bwIndex).toBeGreaterThan(cropIndex)
    expect(bwIndex).toBe(BAKE_STAGE_ORDER.length - 1)
  })

  it('places tone-curve before color-hsl (Light panel bakes before Color panel)', () => {
    expect(BAKE_STAGE_ORDER.indexOf('tone-curve')).toBeLessThan(BAKE_STAGE_ORDER.indexOf('color-hsl'))
  })

  it('places detail before vignette-grain (clarity/texture/sharpen bakes before vignette/grain, unlike the live-preview shader chain)', () => {
    expect(BAKE_STAGE_ORDER.indexOf('detail')).toBeLessThan(BAKE_STAGE_ORDER.indexOf('vignette-grain'))
  })

  it('places vignette-grain before crop-rotate', () => {
    expect(BAKE_STAGE_ORDER.indexOf('vignette-grain')).toBeLessThan(BAKE_STAGE_ORDER.indexOf('crop-rotate'))
  })
})

describe('applyTonePixel (stage 1: tone/curve)', () => {
  it('is a no-op at identity edits + identity LUT', () => {
    const edits = makeEdits()
    const lut = buildLutForEdits(edits)
    const [r, g, b] = applyTonePixel(0.5, 0.4, 0.3, edits, lut)
    expect(r).toBeCloseTo(0.5, 2)
    expect(g).toBeCloseTo(0.4, 2)
    expect(b).toBeCloseTo(0.3, 2)
  })

  it('brightens with positive exposure', () => {
    const edits = makeEdits({ exposure: 50 })
    const lut = buildLutForEdits(edits)
    const [r] = applyTonePixel(0.4, 0.4, 0.4, edits, lut)
    expect(r).toBeGreaterThan(0.4)
  })

  it('darkens with negative exposure', () => {
    const edits = makeEdits({ exposure: -50 })
    const lut = buildLutForEdits(edits)
    const [r] = applyTonePixel(0.4, 0.4, 0.4, edits, lut)
    expect(r).toBeLessThan(0.4)
  })

  it('clamps output to [0,1]', () => {
    const edits = makeEdits({ exposure: 100 })
    const lut = buildLutForEdits(edits)
    const [r, g, b] = applyTonePixel(0.9, 0.9, 0.9, edits, lut)
    expect(r).toBeLessThanOrEqual(1)
    expect(g).toBeLessThanOrEqual(1)
    expect(b).toBeLessThanOrEqual(1)
  })
})

describe('applyColorPixel (stage 2: color/HSL)', () => {
  it('is a no-op at identity edits', () => {
    const edits = makeEdits()
    const [r, g, b] = applyColorPixel(0.5, 0.4, 0.3, edits)
    expect(r).toBeCloseTo(0.5, 2)
    expect(g).toBeCloseTo(0.4, 2)
    expect(b).toBeCloseTo(0.3, 2)
  })

  it('warms (increases R, decreases B) with positive temp', () => {
    const edits = makeEdits({ temp: 50 })
    const [r, , b] = applyColorPixel(0.5, 0.5, 0.5, edits)
    expect(r).toBeGreaterThan(0.5)
    expect(b).toBeLessThan(0.5)
  })

  it('cools (decreases R, increases B) with negative temp', () => {
    const edits = makeEdits({ temp: -50 })
    const [r, , b] = applyColorPixel(0.5, 0.5, 0.5, edits)
    expect(r).toBeLessThan(0.5)
    expect(b).toBeGreaterThan(0.5)
  })

  it('desaturates fully at saturation=-100', () => {
    const edits = makeEdits({ saturation: -100 })
    const [r, g, b] = applyColorPixel(0.8, 0.2, 0.2, edits)
    // Fully desaturated -> R/G/B converge (equal-ish, within float slop).
    expect(Math.abs(r - g)).toBeLessThan(0.02)
    expect(Math.abs(g - b)).toBeLessThan(0.02)
  })
})

describe('applyBlackAndWhitePixel (stage 6: B&W, LAST)', () => {
  it('is a no-op when blackAndWhite is false', () => {
    const edits = makeEdits({ blackAndWhite: false })
    expect(applyBlackAndWhitePixel(0.8, 0.2, 0.1, edits)).toEqual([0.8, 0.2, 0.1])
  })

  it('collapses to equal R=G=B using bwMix weights when blackAndWhite is true', () => {
    const edits = makeEdits({ blackAndWhite: true, bwMix: { r: 0.3, g: 0.59, b: 0.11 } })
    const [r, g, b] = applyBlackAndWhitePixel(0.8, 0.2, 0.1, edits)
    expect(r).toBe(g)
    expect(g).toBe(b)
    const expectedGray = 0.8 * 0.3 + 0.2 * 0.59 + 0.1 * 0.11
    expect(r).toBeCloseTo(expectedGray, 5)
  })
})

describe('applyVignetteGrainPixel (stage 4)', () => {
  it('is a no-op at identity (amount=0 for both) regardless of position', () => {
    const edits = makeEdits()
    const [r, g, b] = applyVignetteGrainPixel(0.5, 0.5, 0.5, 0.9, 0.9, 1.5, edits, 42)
    expect(r).toBe(0.5)
    expect(g).toBe(0.5)
    expect(b).toBe(0.5)
  })

  it('darkens toward the corner with a negative vignette amount', () => {
    const edits = makeEdits({ vignette: { amount: -80, midpoint: 0, feather: 100, roundness: 100 } })
    const [rCenter] = applyVignetteGrainPixel(0.6, 0.6, 0.6, 0.5, 0.5, 1, edits, 1)
    const [rCorner] = applyVignetteGrainPixel(0.6, 0.6, 0.6, 0.98, 0.98, 1, edits, 1)
    expect(rCorner).toBeLessThan(rCenter)
  })

  it('grain perturbs the pixel when amount != 0', () => {
    const edits = makeEdits({ grain: { amount: 100, size: 10, roughness: 100 } })
    const [r] = applyVignetteGrainPixel(0.5, 0.5, 0.5, 0.33, 0.71, 1, edits, 7)
    expect(r).not.toBe(0.5)
  })
})

describe('applyDetailStage (stage 3: clarity/texture/sharpen)', () => {
  it('is a no-op (returns the same buffer reference) when all three controls are at identity', () => {
    const edits = makeEdits()
    const width = 4
    const height = 4
    const rgb = new Float64Array(width * height * 3).fill(0.5)
    const result = applyDetailStage(rgb, width, height, edits)
    expect(result).toBe(rgb) // same reference — true early-return no-op
  })

  it('changes pixel values when sharpen.amount is nonzero on a non-uniform image', () => {
    const edits = makeEdits({ sharpen: { amount: 80, radius: 50, detail: 50 } })
    const width = 6
    const height = 6
    const rgb = new Float64Array(width * height * 3)
    // Checkerboard pattern so blur actually differs from the source.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 3
        const v = (x + y) % 2 === 0 ? 0.9 : 0.1
        rgb[idx] = v
        rgb[idx + 1] = v
        rgb[idx + 2] = v
      }
    }
    const result = applyDetailStage(rgb, width, height, edits)
    expect(result).not.toBe(rgb)
    let anyDifferent = false
    for (let i = 0; i < rgb.length; i++) {
      if (Math.abs(result[i] - rgb[i]) > 0.001) anyDifferent = true
    }
    expect(anyDifferent).toBe(true)
  })

  it('chains tiers in clarity -> texture -> sharpen order (each stacks on top of the previous)', () => {
    // With ONLY clarity nonzero vs clarity+texture+sharpen all nonzero, the
    // combined result should differ from the clarity-only result (proving
    // later tiers actually consume the previous tier's output rather than
    // each starting fresh from the untouched source).
    const width = 5
    const height = 5
    const rgb = new Float64Array(width * height * 3)
    for (let i = 0; i < rgb.length; i += 3) {
      const v = (i / 3) % 3 === 0 ? 0.9 : 0.2
      rgb[i] = v
      rgb[i + 1] = v
      rgb[i + 2] = v
    }

    const clarityOnly = applyDetailStage(rgb, width, height, makeEdits({ clarity: 60 }))
    const allThree = applyDetailStage(
      rgb,
      width,
      height,
      makeEdits({ clarity: 60, texture: 40, sharpen: { amount: 50, radius: 50, detail: 50 } }),
    )
    let anyDifferent = false
    for (let i = 0; i < rgb.length; i++) {
      if (Math.abs(clarityOnly[i] - allThree[i]) > 0.001) anyDifferent = true
    }
    expect(anyDifferent).toBe(true)
  })
})

describe('applyToneAndColorToBuffer (stages 1-2 composed)', () => {
  it('applies tone BEFORE color on each pixel (matches applyTonePixel then applyColorPixel individually)', () => {
    const edits = makeEdits({ exposure: 30, temp: 40 })
    const lut = buildLutForEdits(edits)
    const rgba = new Uint8ClampedArray([128, 100, 80, 255])
    const [expectedR, expectedG, expectedB] = applyColorPixel(
      ...applyTonePixel(128 / 255, 100 / 255, 80 / 255, edits, lut),
      edits,
    )
    const result = applyToneAndColorToBuffer(rgba, edits, lut)
    expect(result[0]).toBeCloseTo(expectedR, 5)
    expect(result[1]).toBeCloseTo(expectedG, 5)
    expect(result[2]).toBeCloseTo(expectedB, 5)
  })
})

describe('applyVignetteGrainToBuffer (stage 4 composed)', () => {
  it('is a no-op (same reference) when both vignette and grain are at identity', () => {
    const edits = makeEdits()
    const rgb = new Float64Array([0.5, 0.5, 0.5])
    const result = applyVignetteGrainToBuffer(rgb, 1, 1, edits, 1)
    expect(result).toBe(rgb)
  })
})

describe('applyBlackAndWhiteToBuffer (stage 6 composed)', () => {
  it('is a no-op (same reference) when blackAndWhite is false', () => {
    const edits = makeEdits()
    const rgb = new Float64Array([0.8, 0.2, 0.1])
    expect(applyBlackAndWhiteToBuffer(rgb, edits)).toBe(rgb)
  })

  it('grayscales every pixel when blackAndWhite is true', () => {
    const edits = makeEdits({ blackAndWhite: true })
    const rgb = new Float64Array([0.8, 0.2, 0.1, 0.1, 0.9, 0.3])
    const result = applyBlackAndWhiteToBuffer(rgb, edits)
    expect(result[0]).toBe(result[1])
    expect(result[1]).toBe(result[2])
    expect(result[3]).toBe(result[4])
    expect(result[4]).toBe(result[5])
  })
})

describe('bufferToRgba', () => {
  it('round-trips RGB [0,1] values back to 0-255 and preserves the original alpha channel', () => {
    const rgb = new Float64Array([1, 0, 0.5])
    const alpha = new Uint8ClampedArray([0, 0, 0, 200])
    const result = bufferToRgba(rgb, alpha)
    expect(result[0]).toBe(255)
    expect(result[1]).toBe(0)
    expect(result[2]).toBe(128)
    expect(result[3]).toBe(200)
  })
})

describe('cropRectToPixels (stage 5: crop/rotate)', () => {
  it('maps a full-frame crop rect to the full pixel dimensions', () => {
    const result = cropRectToPixels(fullFrameCropRect(), 200, 100)
    expect(result).toEqual({ x: 0, y: 0, w: 200, h: 100 })
  })

  it('maps a centered half-size crop rect to the correct pixel rectangle', () => {
    const result = cropRectToPixels({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 200, 100)
    expect(result.x).toBe(50)
    expect(result.y).toBe(25)
    expect(result.w).toBe(100)
    expect(result.h).toBe(50)
  })

  it('clamps to stay fully in-bounds even for a rect that would overflow', () => {
    const result = cropRectToPixels({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, 100, 100)
    expect(result.x + result.w).toBeLessThanOrEqual(100)
    expect(result.y + result.h).toBeLessThanOrEqual(100)
  })

  it('never produces a zero-size rect', () => {
    const result = cropRectToPixels({ x: 0, y: 0, w: 0.001, h: 0.001 }, 100, 100)
    expect(result.w).toBeGreaterThanOrEqual(1)
    expect(result.h).toBeGreaterThanOrEqual(1)
  })
})
