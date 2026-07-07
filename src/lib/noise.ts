// Pure math for the S6 procedural grain effect — factored out of the shader
// so the hash-noise function can be unit-tested without a WebGL context (and
// without any texture asset, per the plan's "no texture asset" requirement).
// The GLSL in effectsShader.ts implements the exact same hash formula (see
// its comments) so this module doubles as hand-verifiable documentation for
// that code, and gives the shader's grain a testable analog.
//
// Standard GLSL "cheap hash" pattern (fract(sin(dot(...)) * large-constant)):
// deterministic per-pixel pseudo-random noise, no lookup texture required.

/**
 * Deterministic pseudo-random value in [0,1) for a given (x,y,seed) triple.
 * Mirrors the shader's `hashNoise` function exactly (see effectsShader.ts):
 *   fract(sin(dot(vec3(x,y,seed), vec3(12.9898,78.233,37.719))) * 43758.5453)
 *
 * Not cryptographically random — a classic cheap GPU noise hash. Used here
 * purely so the seed/coordinate math (not the actual sin() distribution) can
 * be unit-tested for determinism and range.
 */
export function hashNoise(x: number, y: number, seed: number): number {
  const dot = x * 12.9898 + y * 78.233 + seed * 37.719
  const s = Math.sin(dot) * 43758.5453
  return s - Math.floor(s)
}

/** Grain "size" control (1..100, larger = coarser/bigger grain clumps) maps
 * to a coordinate-space divisor applied before hashing — larger size means
 * nearby pixels share the same noise cell (coarser grain), matching how the
 * shader scales vTextureCoord by 1/size before calling hashNoise. Clamped to
 * avoid divide-by-zero on size<=0. */
export function grainCoordScale(size: number): number {
  return 1 / Math.max(1, size)
}

/**
 * Final per-pixel grain delta to ADD to a color channel (or luminance), in
 * roughly [-amountFraction, +amountFraction] range.
 *
 * - noiseValue: output of hashNoise(...), in [0,1).
 * - amount: 0..100. Overall grain strength; amount=100 -> full +/-0.5 swing
 *   before the roughness scale below.
 * - roughness: 0..100. Blends between a smooth/fine-grained look (low
 *   roughness -> noise pulled toward 0.5, i.e. a softer/lower-contrast
 *   grain) and a harsh/high-contrast look (high roughness -> noise used at
 *   full contrast, more like coarse film grain). Implemented as a lerp of
 *   the noise value toward 0.5 by (1 - roughness/100).
 *
 * delta = ((noiseValue - 0.5) * (roughness/100)) * (amount/100)
 */
export function grainDelta(noiseValue: number, amount: number, roughness: number): number {
  const centered = noiseValue - 0.5
  const roughnessScale = Math.max(0, Math.min(100, roughness)) / 100
  const amountScale = amount / 100
  return centered * roughnessScale * amountScale
}

export interface GrainSettings {
  amount: number
  size: number
  roughness: number
}

/** Identity (no-op) grain settings — amount=0 means grainDelta is always 0
 * regardless of size/roughness. */
export function defaultGrain(): GrainSettings {
  return { amount: 0, size: 25, roughness: 50 }
}
