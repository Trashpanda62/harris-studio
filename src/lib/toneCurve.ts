// Tone-curve LUT generation — pure math, fully unit-testable (no GPU
// involved). Given a sparse set of [x,y] control points (each in 0..255),
// produces a dense 256-entry lookup table via LINEAR interpolation between
// points (explicitly not a spline/Bezier — the plan calls for "simple and
// correct rather than fancy"). The result is uploaded as a 256x1 PIXI.Texture
// and sampled by the tone-curve stage of the develop shader (see
// pixiRenderer.ts) — regenerated only on curve-point release, never on every
// drag frame (perf note from the plan).

export type CurvePoint = [number, number]

/** Default identity curve: output === input everywhere. */
export const DEFAULT_TONE_CURVE: CurvePoint[] = [
  [0, 0],
  [255, 255],
]

/**
 * Builds a 256-entry 8-bit lookup table from a set of control points.
 *
 * - Points are sorted by x first (input order/duplication is not assumed).
 * - If the first sorted point's x > 0, the curve is flat-extended leftward
 *   using that point's y (clamped, not extrapolated past the given range).
 * - If the last sorted point's x < 255, the curve is flat-extended
 *   rightward using that point's y.
 * - Between two consecutive distinct-x points, output is linearly
 *   interpolated.
 * - Duplicate-x points: the later one (in sorted-stable order) wins for the
 *   interpolation segment that starts there — i.e. we dedupe by keeping the
 *   last y seen for a given x, preserving relative order of distinct x's.
 * - Values are clamped to [0, 255] and rounded to the nearest integer
 *   (Uint8Array does this implicitly on assignment, but we clamp explicitly
 *   first so out-of-range y inputs — e.g. a caller passing y=300 — don't
 *   wrap via the typed-array's modulo truncation behavior).
 * - Empty input falls back to the identity curve.
 */
export function buildToneCurveLut(points: CurvePoint[]): Uint8Array {
  const lut = new Uint8Array(256)
  const src = points.length > 0 ? points : DEFAULT_TONE_CURVE

  // Sort by x (stable sort preserves input order for equal x), then dedupe
  // by x keeping the LAST occurrence for each x value.
  const sorted = [...src].sort((a, b) => a[0] - b[0])
  const deduped: CurvePoint[] = []
  for (const p of sorted) {
    if (deduped.length > 0 && deduped[deduped.length - 1][0] === p[0]) {
      deduped[deduped.length - 1] = p // later duplicate wins
    } else {
      deduped.push(p)
    }
  }

  const clamp255 = (v: number) => Math.min(255, Math.max(0, v))

  if (deduped.length === 1) {
    // Single point: flat line at that y everywhere.
    const y = clamp255(Math.round(deduped[0][1]))
    lut.fill(y)
    return lut
  }

  const first = deduped[0]
  const last = deduped[deduped.length - 1]

  for (let x = 0; x < 256; x++) {
    let y: number
    if (x <= first[0]) {
      y = first[1]
    } else if (x >= last[0]) {
      y = last[1]
    } else {
      // Find the segment [deduped[i], deduped[i+1]] containing x.
      let i = 0
      while (i < deduped.length - 1 && deduped[i + 1][0] < x) i++
      // Now deduped[i][0] <= x, and deduped[i+1][0] >= x (guaranteed since
      // x < last[0] and x > first[0], so i+1 is always in range).
      const [x0, y0] = deduped[i]
      const [x1, y1] = deduped[i + 1]
      if (x1 === x0) {
        y = y1 // degenerate vertical segment — take the later value
      } else {
        const t = (x - x0) / (x1 - x0)
        y = y0 + t * (y1 - y0)
      }
    }
    lut[x] = clamp255(Math.round(y))
  }

  return lut
}
