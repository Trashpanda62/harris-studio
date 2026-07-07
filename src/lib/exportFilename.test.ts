import { describe, expect, it } from 'vitest'
import { exportFilenameForIndex, exportFilenamesForOrder } from './exportFilename'

describe('exportFilenameForIndex', () => {
  it('produces the 01_ numeric-prefix convention matching the existing 10 Best\\ folder, 1-based', () => {
    expect(exportFilenameForIndex(0, 'IMG_6914.jpg', 12)).toBe('01_IMG_6914.jpg')
    expect(exportFilenameForIndex(1, 'IMG_6915.jpg', 12)).toBe('02_IMG_6915.jpg')
    expect(exportFilenameForIndex(11, 'IMG_6925.jpg', 12)).toBe('12_IMG_6925.jpg')
  })

  it('zero-pads to at least 2 digits for small sessions', () => {
    expect(exportFilenameForIndex(0, 'a.jpg', 1)).toBe('01_a.jpg')
    expect(exportFilenameForIndex(4, 'e.jpg', 9)).toBe('05_e.jpg')
  })

  it('widens the padding for sessions with 100+ photos instead of truncating', () => {
    expect(exportFilenameForIndex(0, 'a.jpg', 150)).toBe('001_a.jpg')
    expect(exportFilenameForIndex(99, 'z.jpg', 150)).toBe('100_z.jpg')
    expect(exportFilenameForIndex(149, 'last.jpg', 150)).toBe('150_last.jpg')
  })

  it('preserves the original filename verbatim after the prefix', () => {
    expect(exportFilenameForIndex(2, 'DSC_0042 (2).jpeg', 10)).toBe('03_DSC_0042 (2).jpeg')
  })
})

describe('exportFilenamesForOrder', () => {
  it('maps each photoOrder entry to its 1-based position, in order', () => {
    const order = ['IMG_003.jpg', 'IMG_001.jpg', 'IMG_002.jpg']
    expect(exportFilenamesForOrder(order)).toEqual(['01_IMG_003.jpg', '02_IMG_001.jpg', '03_IMG_002.jpg'])
  })

  it('is collision-free: every exported filename is unique even if source filenames repeat', () => {
    const order = ['same.jpg', 'same.jpg', 'same.jpg']
    const result = exportFilenamesForOrder(order)
    expect(new Set(result).size).toBe(result.length)
    expect(result).toEqual(['01_same.jpg', '02_same.jpg', '03_same.jpg'])
  })

  it('returns an empty array for an empty session', () => {
    expect(exportFilenamesForOrder([])).toEqual([])
  })

  it('pads consistently across the whole list based on the list length', () => {
    const order = Array.from({ length: 120 }, (_, i) => `IMG_${i}.jpg`)
    const result = exportFilenamesForOrder(order)
    expect(result[0]).toBe('001_IMG_0.jpg')
    expect(result[119]).toBe('120_IMG_119.jpg')
  })
})
