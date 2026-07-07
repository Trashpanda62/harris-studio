// Pure math for the S6 vignette effect — factored out of the shader so the
// radial falloff can be unit-tested without a WebGL context. The GLSL in
// effectsShader.ts implements the exact same formula (see its comments) so
// this module doubles as hand-verifiable documentation for that code.
//
// Vignette darkens/brightens the image radially from its center, based on
// normalized distance from center (0 at center, ~0.707 at a corner of a
// square image, up to ~1.0+ at corners of extreme aspect ratios once
// roundness is applied — see below).

/**
 * Radial distance (0 at center, larger toward edges) from a point (u,v) in
 * normalized 0..1 image space to the image center (0.5, 0.5), adjusted by
 * `roundness` to interpolate between an elliptical (roundness=0, follows the
 * image's actual aspect ratio via aspect) and a perfectly circular
 * (roundness=100) falloff shape.
 *
 * - aspect: image width/height (e.g. 1.5 for a 3:2 photo). Only used when
 *   roundness < 100; blended out as roundness approaches 100.
 * - roundness: 0..100. 0 = ellipse hugging the frame (corners reached
 *   sooner on the short axis), 100 = perfect circle (aspect ignored).
 */
export function vignetteRadialDistance(
  u: number,
  v: number,
  aspect: number,
  roundness: number,
): number {
  const dx = u - 0.5
  const dy = v - 0.5
  const r = Math.max(0, Math.min(100, roundness)) / 100
  // At roundness=0, scale dx by 1/aspect so the ellipse matches the frame's
  // aspect ratio (wide images reach the vignette sooner left/right than
  // top/bottom, matching a circular lens projected onto a rectangular
  // sensor). At roundness=1, aspect scaling is fully removed (circle).
  const aspectScale = aspect > 0 ? 1 / aspect : 1
  const effectiveScaleX = aspectScale + (1 - aspectScale) * r
  const scaledDx = dx * effectiveScaleX
  return Math.sqrt(scaledDx * scaledDx + dy * dy)
}

/**
 * Vignette multiplier (0..~1+) for a pixel at normalized radial `distance`
 * from center (see vignetteRadialDistance), given the panel's amount/
 * midpoint/feather controls.
 *
 * - amount: -100..100. Negative = darken toward edges (classic vignette),
 *   positive = brighten toward edges (rare but supported symmetrically).
 *   Magnitude of the multiplier swing at full falloff is |amount|/100.
 * - midpoint: 0..100. Normalized radius (as % of the max corner distance,
 *   ~0.707 for a square) at which falloff BEGINS — below this radius the
 *   multiplier is exactly 1.0 (no effect). Higher midpoint = vignette
 *   effect stays out of the frame's center longer, only kicking in nearer
 *   the edges.
 * - feather: 0..100. How gradually the falloff ramps from the midpoint out
 *   to the corner — 0 = hard edge (instant full effect right past
 *   midpoint), 100 = softest, most gradual ramp all the way to the corner.
 *
 * Falloff uses a smoothstep-style ease (3t^2 - 2t^3) between
 * [midpointRadius, midpointRadius + featherWidth] so the transition is
 * perceptually soft, matching the develop shader's existing use of
 * smoothstep for highlight/shadow falloff (see developShader.ts).
 *
 * multiplier = 1.0 + (amount/100) * falloffT, where falloffT is 0 inside
 * the midpoint radius, ramping smoothly to 1.0 at (midpoint + feather-span).
 */
export function vignetteMultiplier(
  distance: number,
  amount: number,
  midpoint: number,
  feather: number,
): number {
  const CORNER_RADIUS = Math.SQRT1_2 // ~0.707, a square image's corner distance
  const midpointRadius = (Math.max(0, Math.min(100, midpoint)) / 100) * CORNER_RADIUS
  // Feather=0 -> essentially a hard edge (tiny nonzero span to avoid divide
  // by zero); feather=100 -> spans the full remaining distance to the
  // corner (softest possible falloff).
  const remaining = Math.max(CORNER_RADIUS - midpointRadius, 0.0001)
  const featherWidth = Math.max((Math.max(0, Math.min(100, feather)) / 100) * remaining, 0.0001)

  const t = smoothstep01((distance - midpointRadius) / featherWidth)
  return 1.0 + (amount / 100) * t
}

/** Local smoothstep(0,1,x) helper — clamps x to [0,1] then applies the
 * classic 3x^2 - 2x^3 ease, same formula used by hslBands.ts::smoothstep and
 * by GLSL's built-in smoothstep(). */
function smoothstep01(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** Identity (no-op) vignette settings — amount=0 means the multiplier is
 * always 1.0 regardless of midpoint/feather/roundness. */
export interface VignetteSettings {
  amount: number
  midpoint: number
  feather: number
  roundness: number
}

export function defaultVignette(): VignetteSettings {
  return { amount: 0, midpoint: 50, feather: 50, roundness: 50 }
}
