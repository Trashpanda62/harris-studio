import { describe, expect, it, vi } from 'vitest'
import { debounce } from './debounce'

describe('debounce', () => {
  it('collapses rapid calls into a single trailing invocation', () => {
    vi.useFakeTimers()
    try {
      const fn = vi.fn()
      const debounced = debounce(fn, 500)

      debounced(1)
      debounced(2)
      debounced(3)

      expect(fn).not.toHaveBeenCalled()

      vi.advanceTimersByTime(500)

      expect(fn).toHaveBeenCalledTimes(1)
      expect(fn).toHaveBeenCalledWith(3)
    } finally {
      vi.useRealTimers()
    }
  })
})
