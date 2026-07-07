// S8 prev/next navigation — pure index math over a session's `photoOrder`,
// factored out so it's unit-testable without React/router.
//
// Design choice (documented per the plan's "your call whether it wraps or
// clamps" ask): WRAPS around. Next past the last photo goes to the first;
// Previous before the first goes to the last. Rationale: this matches how a
// photographer actually works a session end-to-end in one sitting (arrow
// past the last photo to loop back and re-check the first, rather than
// hitting a dead stop) and how Lightroom's filmstrip next/prev behaves.

/** Index of the next photo, wrapping from the last back to 0. Returns -1 for
 * an empty order (nothing to navigate to). */
export function nextPhotoIndex(currentIndex: number, orderLength: number): number {
  if (orderLength <= 0) return -1
  return (currentIndex + 1) % orderLength
}

/** Index of the previous photo, wrapping from 0 back to the last. Returns -1
 * for an empty order. */
export function previousPhotoIndex(currentIndex: number, orderLength: number): number {
  if (orderLength <= 0) return -1
  return (currentIndex - 1 + orderLength) % orderLength
}
