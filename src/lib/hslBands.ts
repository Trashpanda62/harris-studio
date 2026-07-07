// Pure math for the S5 8-band HSL adjustment — factored out of the shader so
// the hue-distance weighting can be unit-tested without a WebGL context. The
// GLSL in colorShader.ts implements the exact same formula (see its comments)
// so this module doubles as hand-verifiable documentation for that code.
//
// The 8 bands are centered on evenly-spaced hues around the color wheel
// (0-360deg), each 45deg apart, matching Lightroom's red/orange/yellow/green/
// aqua/blue/purple/magenta HSL panel.

export const HSL_BAND_NAMES = [
  'red',
  'orange',
  'yellow',
  'green',
  'aqua',
  'blue',
  'purple',
  'magenta',
] as const

export type HslBandName = (typeof HSL_BAND_NAMES)[number]

/** Center hue (degrees, 0..360) for each band — evenly spaced 45deg apart,
 * starting at red=0. */
export const HSL_BAND_CENTER_DEG: Record<HslBandName, number> = {
  red: 0,
  orange: 45,
  yellow: 90,
  green: 135,
  aqua: 180,
  blue: 225,
  purple: 270,
  magenta: 315,
}

/** Shortest angular distance between two hues on a 360deg wheel, always in
 * [0, 180]. E.g. distance(10, 350) = 20, not 340. */
export function hueDistanceDeg(a: number, b: number): number {
  const raw = Math.abs(a - b) % 360
  return raw > 180 ? 360 - raw : raw
}

/** Smoothstep(edge0, edge1, x) — same formula as GLSL's built-in, reimplemented
 * here so the shader and this pure module share identical semantics. Clamps x
 * to [edge0, edge1] first, then applies the classic 3x^2 - 2x^3 ease curve. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** HALF_WIDTH_DEG: each band's influence fades to zero at 45deg from its
 * center (i.e. exactly at the neighboring band's center), so adjacent bands
 * cross over at weight 0.5 with no gaps and no hard edges. */
const HALF_WIDTH_DEG = 45

/**
 * Weight (0..1) of how much a pixel at `hueDeg` falls under `band`'s
 * influence. 1.0 exactly at the band's center hue, smoothly falling to 0.0 at
 * +/-45deg away (the neighboring bands' centers), via smoothstep for a soft
 * (not linear, not hard-cutoff) falloff — matching the shader's per-band
 * weighting used for hue/saturation/luminance band adjustments.
 */
export function hslBandWeight(band: HslBandName, hueDeg: number): number {
  const dist = hueDistanceDeg(hueDeg, HSL_BAND_CENTER_DEG[band])
  // smoothstep(45, 0, dist): weight=1 at dist=0, weight=0 at dist>=45.
  return smoothstep(HALF_WIDTH_DEG, 0, dist)
}

/** Sum of every band's weight at a given hue should be ~1.0 everywhere (a
 * partition of unity), since neighboring bands' smoothstep ramps are mirror
 * images of each other across their shared midpoint. Exposed for tests /
 * sanity-checking, not used by the shader itself. */
export function totalBandWeight(hueDeg: number): number {
  return HSL_BAND_NAMES.reduce((sum, band) => sum + hslBandWeight(band, hueDeg), 0)
}

/** Identity (no-op) adjustment for a single HSL band. */
export function defaultHslBandAdjustment(): { hue: number; saturation: number; luminance: number } {
  return { hue: 0, saturation: 0, luminance: 0 }
}

/** Identity (no-op) adjustment map for all 8 bands — the default `hsl` value
 * on a fresh GlobalEdits. */
export function defaultHslBands(): Record<HslBandName, { hue: number; saturation: number; luminance: number }> {
  const result = {} as Record<HslBandName, { hue: number; saturation: number; luminance: number }>
  for (const band of HSL_BAND_NAMES) {
    result[band] = defaultHslBandAdjustment()
  }
  return result
}
