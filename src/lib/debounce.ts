/** Simple trailing-edge debounce: only the last call within `waitMs` of
 * silence actually runs. Used to throttle sidecar writes (e.g. slider drags)
 * without hammering disk on every tick. */
export function debounce<Args extends unknown[]>(
  fn: (...args: Args) => void,
  waitMs: number,
): (...args: Args) => void {
  let timer: ReturnType<typeof setTimeout> | undefined

  return (...args: Args) => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      fn(...args)
    }, waitMs)
  }
}
