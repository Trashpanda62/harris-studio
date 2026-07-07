import { describe, expect, it } from 'vitest'
import {
  CROP_RATIO_PRESETS,
  centeredCropForRatio,
  clampCropRect,
  clampRotationDeg,
  degToRad,
  fullFrameCropRect,
  moveCropRect,
  resizeCropRect,
  rotateBy90,
  ROTATE_MAX_DEG,
  ROTATE_MIN_DEG,
} from './geometry'

describe('clampRotationDeg', () => {
  it('passes through values already inside the -45..45 range', () => {
    expect(clampRotationDeg(0)).toBe(0)
    expect(clampRotationDeg(10.5)).toBe(10.5)
    expect(clampRotationDeg(-30)).toBe(-30)
  })

  it('clamps values above the max down to ROTATE_MAX_DEG', () => {
    expect(clampRotationDeg(90)).toBe(ROTATE_MAX_DEG)
    expect(clampRotationDeg(45.1)).toBe(ROTATE_MAX_DEG)
  })

  it('clamps values below the min up to ROTATE_MIN_DEG', () => {
    expect(clampRotationDeg(-90)).toBe(ROTATE_MIN_DEG)
    expect(clampRotationDeg(-45.1)).toBe(ROTATE_MIN_DEG)
  })

  it('treats NaN as 0 (identity), never propagating NaN into edit-state', () => {
    expect(clampRotationDeg(NaN)).toBe(0)
  })
})

describe('rotateBy90', () => {
  it('rotates +90 forward from 0', () => {
    expect(rotateBy90(0, 1)).toBe(90)
  })

  it('rotates -90 backward from 0', () => {
    expect(rotateBy90(0, -1)).toBe(-90)
  })

  it('wraps past 180 back around to negative', () => {
    expect(rotateBy90(90, 1)).toBe(180)
    expect(rotateBy90(180, 1)).toBe(-90)
  })

  it('wraps past -180 back around to positive (range is normalized to (-180,180])', () => {
    expect(rotateBy90(-90, -1)).toBe(180)
    expect(rotateBy90(-180, -1)).toBe(90)
  })

  it('round-trips: four quick-rotates in the same direction return to start', () => {
    let deg = 12.5 // an arbitrary straighten value layered on top
    for (let i = 0; i < 4; i++) {
      deg = rotateBy90(deg, 1)
    }
    expect(deg).toBeCloseTo(12.5, 10)
  })

  it('a +90 then -90 is a no-op', () => {
    expect(rotateBy90(rotateBy90(30, 1), -1)).toBeCloseTo(30, 10)
  })
})

describe('degToRad', () => {
  it('converts common angles correctly', () => {
    expect(degToRad(0)).toBe(0)
    expect(degToRad(180)).toBeCloseTo(Math.PI, 10)
    expect(degToRad(90)).toBeCloseTo(Math.PI / 2, 10)
    expect(degToRad(-45)).toBeCloseTo(-Math.PI / 4, 10)
  })
})

describe('fullFrameCropRect', () => {
  it('is the entire normalized frame (no-op crop)', () => {
    expect(fullFrameCropRect()).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('clampCropRect', () => {
  it('passes through an already-valid rect unchanged', () => {
    const rect = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }
    expect(clampCropRect(rect)).toEqual(rect)
  })

  it('clamps width/height to a minimum sane size', () => {
    const result = clampCropRect({ x: 0.5, y: 0.5, w: 0.001, h: 0.001 })
    expect(result.w).toBeGreaterThan(0.001)
    expect(result.h).toBeGreaterThan(0.001)
  })

  it('clamps width/height to a maximum of 1 (never exceeds the frame)', () => {
    const result = clampCropRect({ x: 0, y: 0, w: 5, h: 5 })
    expect(result.w).toBe(1)
    expect(result.h).toBe(1)
  })

  it('clamps a negative origin to 0', () => {
    const result = clampCropRect({ x: -0.5, y: -0.2, w: 0.3, h: 0.3 })
    expect(result.x).toBe(0)
    expect(result.y).toBe(0)
  })

  it('clamps origin so the rect never extends past the far (1.0) edge', () => {
    const result = clampCropRect({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 })
    expect(result.x + result.w).toBeLessThanOrEqual(1.0001)
    expect(result.y + result.h).toBeLessThanOrEqual(1.0001)
  })

  it('always returns a rect fully inside [0,1]x[0,1]', () => {
    const inputs = [
      { x: 2, y: 2, w: 3, h: 3 },
      { x: -1, y: -1, w: 0.2, h: 0.2 },
      { x: 0.99, y: 0.01, w: 0.5, h: 0.1 },
    ]
    for (const input of inputs) {
      const r = clampCropRect(input)
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.y).toBeGreaterThanOrEqual(0)
      expect(r.x + r.w).toBeLessThanOrEqual(1.0001)
      expect(r.y + r.h).toBeLessThanOrEqual(1.0001)
    }
  })
})

describe('CROP_RATIO_PRESETS', () => {
  it('includes Free (null ratio) plus 1:1, 4:5, 16:9', () => {
    const labels = CROP_RATIO_PRESETS.map((p) => p.label)
    expect(labels).toEqual(['Free', '1:1', '4:5', '16:9'])
    expect(CROP_RATIO_PRESETS.find((p) => p.label === 'Free')?.ratio).toBeNull()
    expect(CROP_RATIO_PRESETS.find((p) => p.label === '1:1')?.ratio).toBe(1)
  })
})

describe('centeredCropForRatio', () => {
  it('a 1:1 crop on a square (aspect=1) image is the full frame', () => {
    const rect = centeredCropForRatio(1, 1)
    expect(rect.w).toBeCloseTo(1, 5)
    expect(rect.h).toBeCloseTo(1, 5)
    expect(rect.x).toBeCloseTo(0, 5)
    expect(rect.y).toBeCloseTo(0, 5)
  })

  it('a 1:1 crop on a wide (3:2) image crops down the width, keeping full height', () => {
    const rect = centeredCropForRatio(1, 3 / 2)
    expect(rect.h).toBeCloseTo(1, 5)
    expect(rect.w).toBeLessThan(1)
    // Result crop's pixel ratio should be 1:1: (w * imgAspect) / h ~= 1
    expect((rect.w * (3 / 2)) / rect.h).toBeCloseTo(1, 5)
  })

  it('a 1:1 crop on a tall (2:3) image crops down the height, keeping full width', () => {
    const rect = centeredCropForRatio(1, 2 / 3)
    expect(rect.w).toBeCloseTo(1, 5)
    expect(rect.h).toBeLessThan(1)
  })

  it('is centered (equal margin on both sides of the cropped axis)', () => {
    const rect = centeredCropForRatio(1, 3 / 2)
    const leftMargin = rect.x
    const rightMargin = 1 - (rect.x + rect.w)
    expect(leftMargin).toBeCloseTo(rightMargin, 10)
  })

  it('a 16:9 crop on a 3:2 image produces the expected pixel-space ratio', () => {
    const ratio = 16 / 9
    const imageAspect = 3 / 2
    const rect = centeredCropForRatio(ratio, imageAspect)
    const resultRatio = (rect.w * imageAspect) / rect.h
    expect(resultRatio).toBeCloseTo(ratio, 5)
  })

  it('falls back to full-frame for invalid (non-positive) inputs', () => {
    expect(centeredCropForRatio(0, 1)).toEqual(fullFrameCropRect())
    expect(centeredCropForRatio(1, 0)).toEqual(fullFrameCropRect())
    expect(centeredCropForRatio(-1, 1)).toEqual(fullFrameCropRect())
  })
})

describe('resizeCropRect', () => {
  const start = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } // centered square-ish rect

  it('dragging the se handle outward grows the rect, anchored at nw', () => {
    const result = resizeCropRect(start, 'se', 0.9, 0.9, null)
    expect(result.x).toBeCloseTo(0.25, 5)
    expect(result.y).toBeCloseTo(0.25, 5)
    expect(result.w).toBeCloseTo(0.65, 5)
    expect(result.h).toBeCloseTo(0.65, 5)
  })

  it('dragging the nw handle inward shrinks the rect, anchored at se', () => {
    const result = resizeCropRect(start, 'nw', 0.4, 0.4, null)
    expect(result.x).toBeCloseTo(0.4, 5)
    expect(result.y).toBeCloseTo(0.4, 5)
    // se corner (0.75, 0.75) stays fixed
    expect(result.x + result.w).toBeCloseTo(0.75, 5)
    expect(result.y + result.h).toBeCloseTo(0.75, 5)
  })

  it('dragging the e handle only changes width, not height/y', () => {
    const result = resizeCropRect(start, 'e', 0.9, 0.5, null)
    expect(result.h).toBeCloseTo(start.h, 5)
    expect(result.y).toBeCloseTo(start.y, 5)
    expect(result.x).toBeCloseTo(start.x, 5)
  })

  it('dragging the s handle only changes height, not width/x', () => {
    const result = resizeCropRect(start, 's', 0.5, 0.9, null)
    expect(result.w).toBeCloseTo(start.w, 5)
    expect(result.x).toBeCloseTo(start.x, 5)
    expect(result.y).toBeCloseTo(start.y, 5)
  })

  it('with an aspect lock, a corner drag preserves the ratio exactly', () => {
    const aspectRatio = 1 // square
    const result = resizeCropRect(start, 'se', 0.95, 0.6, aspectRatio)
    expect(result.w / result.h).toBeCloseTo(aspectRatio, 5)
  })

  it('with an aspect lock on the n/s edge handle, width is derived from height', () => {
    const aspectRatio = 2 // wide
    const result = resizeCropRect(start, 's', 0.5, 0.8, aspectRatio)
    expect(result.w / result.h).toBeCloseTo(aspectRatio, 5)
  })

  it('with an aspect lock on the e/w edge handle, height is derived from width', () => {
    const aspectRatio = 0.5 // tall
    const result = resizeCropRect(start, 'e', 0.9, 0.5, aspectRatio)
    expect(result.w / result.h).toBeCloseTo(aspectRatio, 5)
  })

  it('never produces a rect outside the normalized 0..1 frame', () => {
    const result = resizeCropRect(start, 'se', 5, 5, null)
    expect(result.x + result.w).toBeLessThanOrEqual(1.0001)
    expect(result.y + result.h).toBeLessThanOrEqual(1.0001)
  })
})

describe('moveCropRect', () => {
  it('translates the rect by the given delta, preserving size', () => {
    const rect = { x: 0.2, y: 0.2, w: 0.3, h: 0.3 }
    const result = moveCropRect(rect, 0.1, -0.05)
    expect(result.w).toBeCloseTo(0.3, 5)
    expect(result.h).toBeCloseTo(0.3, 5)
    expect(result.x).toBeCloseTo(0.3, 5)
    expect(result.y).toBeCloseTo(0.15, 5)
  })

  it('clamps so the moved rect never leaves the frame', () => {
    const rect = { x: 0.8, y: 0.8, w: 0.15, h: 0.15 }
    const result = moveCropRect(rect, 0.5, 0.5)
    expect(result.x + result.w).toBeLessThanOrEqual(1.0001)
    expect(result.y + result.h).toBeLessThanOrEqual(1.0001)
    // Size preserved even though position was clamped.
    expect(result.w).toBeCloseTo(0.15, 5)
    expect(result.h).toBeCloseTo(0.15, 5)
  })

  it('a zero delta is a no-op', () => {
    const rect = { x: 0.3, y: 0.4, w: 0.2, h: 0.2 }
    expect(moveCropRect(rect, 0, 0)).toEqual(rect)
  })
})
