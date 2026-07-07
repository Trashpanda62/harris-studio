import { describe, expect, it } from 'vitest'
import { makeDefaultSessionJson, reconcilePhotoOrder } from './sessionJson'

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
