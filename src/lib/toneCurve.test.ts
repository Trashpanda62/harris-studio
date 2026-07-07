import { describe, expect, it } from 'vitest'
import { buildToneCurveLut, DEFAULT_TONE_CURVE } from './toneCurve'

describe('buildToneCurveLut', () => {
  it('identity curve [[0,0],[255,255]] maps every index to itself', () => {
    const lut = buildToneCurveLut(DEFAULT_TONE_CURVE)
    expect(lut.length).toBe(256)
    for (let i = 0; i < 256; i++) {
      expect(lut[i]).toBe(i)
    }
  })

  it('empty input falls back to the identity curve', () => {
    const lut = buildToneCurveLut([])
    expect(lut[0]).toBe(0)
    expect(lut[128]).toBe(128)
    expect(lut[255]).toBe(255)
  })

  it('exact control-point x values are respected exactly', () => {
    const lut = buildToneCurveLut([
      [0, 0],
      [64, 100],
      [192, 180],
      [255, 255],
    ])
    expect(lut[0]).toBe(0)
    expect(lut[64]).toBe(100)
    expect(lut[192]).toBe(180)
    expect(lut[255]).toBe(255)
  })

  it('linearly interpolates between two control points', () => {
    // Straight line from (0,0) to (100,100) then flat to (255,100)... use a
    // clean midpoint case instead: (0,0) -> (100,200): midpoint x=50 should
    // be y=100 (exact halfway, no rounding ambiguity).
    const lut = buildToneCurveLut([
      [0, 0],
      [100, 200],
      [255, 200],
    ])
    expect(lut[50]).toBe(100)
    expect(lut[25]).toBe(50)
    expect(lut[75]).toBe(150)
  })

  it('a raised-midpoint curve produces a brighter output than input in the midtones (monotonic direction check)', () => {
    // Classic "lift the middle" S-ish curve via 3 points.
    const lut = buildToneCurveLut([
      [0, 0],
      [128, 160], // midtones pushed up
      [255, 255],
    ])
    expect(lut[128]).toBe(160)
    expect(lut[64]).toBeGreaterThan(64) // brighter than identity
    expect(lut[64]).toBeLessThan(160)
  })

  it('a lowered-midpoint curve produces a darker output than input in the midtones', () => {
    const lut = buildToneCurveLut([
      [0, 0],
      [128, 80],
      [255, 255],
    ])
    expect(lut[128]).toBe(80)
    expect(lut[64]).toBeLessThan(64)
  })

  it('flat-extends leftward when the first point does not start at x=0', () => {
    const lut = buildToneCurveLut([
      [50, 30],
      [255, 255],
    ])
    expect(lut[0]).toBe(30)
    expect(lut[25]).toBe(30)
    expect(lut[50]).toBe(30)
  })

  it('flat-extends rightward when the last point does not end at x=255', () => {
    const lut = buildToneCurveLut([
      [0, 0],
      [200, 220],
    ])
    expect(lut[200]).toBe(220)
    expect(lut[230]).toBe(220)
    expect(lut[255]).toBe(220)
  })

  it('handles unsorted input the same as pre-sorted input', () => {
    const sorted = buildToneCurveLut([
      [0, 0],
      [128, 160],
      [255, 255],
    ])
    const unsorted = buildToneCurveLut([
      [255, 255],
      [0, 0],
      [128, 160],
    ])
    expect(unsorted).toEqual(sorted)
  })

  it('duplicate x values: the later-provided point wins', () => {
    const lut = buildToneCurveLut([
      [0, 0],
      [128, 50], // will be overridden by the next [128, ...]
      [128, 200],
      [255, 255],
    ])
    expect(lut[128]).toBe(200)
  })

  it('a single control point produces a flat line at that y', () => {
    const lut = buildToneCurveLut([[100, 77]])
    expect(lut[0]).toBe(77)
    expect(lut[128]).toBe(77)
    expect(lut[255]).toBe(77)
  })

  it('clamps y values outside 0..255', () => {
    const lut = buildToneCurveLut([
      [0, -50],
      [255, 400],
    ])
    expect(lut[0]).toBe(0)
    expect(lut[255]).toBe(255)
  })

  it('output is monotonic non-decreasing for a monotonic control-point set', () => {
    const lut = buildToneCurveLut([
      [0, 10],
      [80, 90],
      [180, 200],
      [255, 250],
    ])
    for (let i = 1; i < 256; i++) {
      expect(lut[i]).toBeGreaterThanOrEqual(lut[i - 1])
    }
  })
})
