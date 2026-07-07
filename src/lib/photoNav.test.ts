import { describe, expect, it } from 'vitest'
import { nextPhotoIndex, previousPhotoIndex } from './photoNav'

// Documented behavior (see photoNav.ts header): WRAPS, not clamps. Next past
// the last photo goes to index 0; Previous before the first goes to the
// last index.

describe('nextPhotoIndex', () => {
  it('advances by one in the middle of the order', () => {
    expect(nextPhotoIndex(1, 5)).toBe(2)
  })

  it('wraps from the last index back to 0', () => {
    expect(nextPhotoIndex(4, 5)).toBe(0)
  })

  it('returns -1 for an empty order', () => {
    expect(nextPhotoIndex(0, 0)).toBe(-1)
  })

  it('wraps a single-photo order back to itself', () => {
    expect(nextPhotoIndex(0, 1)).toBe(0)
  })
})

describe('previousPhotoIndex', () => {
  it('goes back by one in the middle of the order', () => {
    expect(previousPhotoIndex(2, 5)).toBe(1)
  })

  it('wraps from index 0 back to the last index', () => {
    expect(previousPhotoIndex(0, 5)).toBe(4)
  })

  it('returns -1 for an empty order', () => {
    expect(previousPhotoIndex(0, 0)).toBe(-1)
  })

  it('wraps a single-photo order back to itself', () => {
    expect(previousPhotoIndex(0, 1)).toBe(0)
  })
})
