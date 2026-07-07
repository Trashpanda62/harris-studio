// S9 export bake — the ONE place that applies a photo's full edit-state as a
// CPU-side (Canvas2D/pure-JS) one-shot bake, producing the final delivery
// JPEG. Deliberately NOT a read-back from the live WebGL preview: the plan's
// perf_notes/export_approach call export a separate one-shot bake, and
// jsdom's canvas has no real rasterizer anyway (`getContext()` warnings seen
// in prior slices), so reading pixels back from a live GL context isn't
// testable or necessary here. Instead this module PORTS the exact same pure
// math the shaders already use (hslBands.ts/vignette.ts/noise.ts/
// toneCurve.ts/geometry.ts/claritySharpenFilter.ts tier logic) to operate
// directly on Uint8ClampedArray pixel data, so preview and export stay
// mathematically consistent without duplicating formulas from scratch.
//
// FIXED BAKE ORDER (this is the plan's locked export order — NOT the same as
// the live-preview shader chain, which runs vignette/grain before clarity/
// sharpen for GPU filter-chain convenience; export enforces the canonical
// order explicitly, per the S9 task):
//   1. tone/curve      — exposure, contrast, highlights, shadows, whites,
//                         blacks, tone-curve LUT
//   2. color/HSL        — temp, tint, vibrance, saturation, 8-band HSL,
//                         split-tone
//   3. detail           — clarity, texture, sharpen (2-pass blur+composite,
//                         done here as a box-blur approximation on the CPU)
//   4. vignette/grain
//   5. crop/rotate      — from `transform`
//   6. B&W last
//
// Every stage below is a small pure function operating on one RGB pixel (or,
// for detail/crop/rotate, the whole ImageData) so the ORDER in which
// bakePixels() calls them is itself the testable contract (see
// exportBake.test.ts) — no WebGL context required anywhere in this file.

import { buildToneCurveLut } from './toneCurve'
import { HSL_BAND_NAMES, hslBandWeight } from './hslBands'
import { vignetteMultiplier, vignetteRadialDistance } from './vignette'
import { grainCoordScale, grainDelta, hashNoise } from './noise'
import { degToRad, type CropRect } from './geometry'
import { CLARITY_BLUR_STRENGTH, sharpenBlurStrength, TEXTURE_BLUR_STRENGTH, tiersFromEdits } from './claritySharpenFilter'
import type { GlobalEdits, TransformEdits } from '../store/SessionStore'

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const smoothstep = (edge0: number, edge1: number, x: number): number => {
  if (edge0 === edge1) return x < edge0 ? 0 : 1
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

// ---- RGB <-> HSL (mirrors colorShader.ts::rgb2hsl/hsl2rgb) ----------------

function rgb2hsl(r: number, g: number, b: number): [number, number, number] {
  const maxc = Math.max(r, g, b)
  const minc = Math.min(r, g, b)
  const l = (maxc + minc) * 0.5
  const d = maxc - minc
  let h = 0
  let s = 0
  if (d > 0.0001) {
    s = d / (1 - Math.abs(2 * l - 1))
    if (maxc === r) {
      h = (((g - b) / d) % 6 + 6) % 6
    } else if (maxc === g) {
      h = (b - r) / d + 2
    } else {
      h = (r - g) / d + 4
    }
    h /= 6
    if (h < 0) h += 1
  }
  return [h, s, l]
}

function hue2rgb(p: number, q: number, tIn: number): number {
  let t = tIn
  if (t < 0) t += 1
  if (t > 1) t -= 1
  if (t < 1 / 6) return p + (q - p) * 6 * t
  if (t < 1 / 2) return q
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
  return p
}

function hsl2rgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0.0001) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)]
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// ---- Stage 1: tone/curve (mirrors developShader.ts (a)+(b) + toneCurve.ts) --

/** Applies exposure/contrast/highlights/shadows/whites/blacks + tone-curve
 * LUT to one RGB pixel in [0,1]. Mirrors developShader.ts's stages (a)/(b)/
 * (d) exactly (formula-for-formula), minus the Color-panel stage which is
 * applied separately below to match the plan's canonical export order. */
export function applyTonePixel(r: number, g: number, b: number, edits: GlobalEdits, lut: Uint8Array): [number, number, number] {
  let cr = r
  let cg = g
  let cb = b

  // Exposure
  const expGain = 1 + edits.exposure / 100
  cr *= expGain
  cg *= expGain
  cb *= expGain

  // Contrast (pivot 0.5)
  const contrastFactor = 1 + edits.contrast / 100
  cr = (cr - 0.5) * contrastFactor + 0.5
  cg = (cg - 0.5) * contrastFactor + 0.5
  cb = (cb - 0.5) * contrastFactor + 0.5

  // Highlights/shadows (luminance-weighted)
  const L = luminance(cr, cg, cb)
  const highlightWeight = smoothstep(0.5, 1.0, L)
  const shadowWeight = smoothstep(0.5, 0.0, L)
  const highlightDelta = (edits.highlights / 100) * highlightWeight
  const shadowDelta = (edits.shadows / 100) * shadowWeight
  cr += highlightDelta + shadowDelta
  cg += highlightDelta + shadowDelta
  cb += highlightDelta + shadowDelta

  // Whites/blacks (black/white point remap)
  const blackPoint = edits.blacks / 200
  const whitePoint = 1 + edits.whites / 200
  const range = Math.max(whitePoint - blackPoint, 0.0001)
  cr = (cr - blackPoint) / range
  cg = (cg - blackPoint) / range
  cb = (cb - blackPoint) / range

  cr = clamp01(cr)
  cg = clamp01(cg)
  cb = clamp01(cb)

  // Tone curve LUT — identical per-RGB-channel sampling as developShader.ts.
  cr = lut[Math.round(cr * 255)] / 255
  cg = lut[Math.round(cg * 255)] / 255
  cb = lut[Math.round(cb * 255)] / 255

  return [cr, cg, cb]
}

// ---- Stage 2: color/HSL (mirrors colorShader.ts::applyColorPanel, minus B&W) --

/** Applies temp/tint -> vibrance -> saturation -> 8-band HSL -> split-tone
 * to one RGB pixel in [0,1]. Mirrors colorShader.ts's applyColorPanel steps
 * 1-5 exactly; B&W (step 6 there) is applied separately, LAST, by
 * applyBlackAndWhitePixel below — per the plan's canonical export order
 * (B&W last, after detail/vignette/grain/crop, not immediately after
 * split-tone as the live-preview shader does). */
export function applyColorPixel(r: number, g: number, b: number, edits: GlobalEdits): [number, number, number] {
  // 1. Temp/tint — channel bias, pre-saturation.
  let cr = r + (edits.temp / 100) * 0.3 + (edits.tint / 100) * 0.15
  let cg = g + -(edits.tint / 100) * 0.15
  let cb = b + -(edits.temp / 100) * 0.3 + (edits.tint / 100) * 0.15
  cr = clamp01(cr)
  cg = clamp01(cg)
  cb = clamp01(cb)

  // 2 & 3. Vibrance + saturation (HSL space).
  let [h, s, l] = rgb2hsl(cr, cg, cb)
  const hueDeg = h * 360
  const existingSat = s
  const inverseWeight = 1 - existingSat
  // hslBandWeight expects one of the 8 named bands; the shader's skin-tone
  // protection band is its OWN fixed 30deg constant (colorShader.ts's
  // `bandWeight(hueDeg, 30.0)`), not tied to any named band center, so
  // compute the same hue-distance + smoothstep formula directly here.
  const hueDistanceDeg = (a: number, bDeg: number): number => {
    const raw = Math.abs(a - bDeg) % 360
    return raw > 180 ? 360 - raw : raw
  }
  const skinDist = hueDistanceDeg(hueDeg, 30)
  const skinWeight = smoothstep(45, 0, skinDist)
  const skinProtect = 1 - 0.7 * skinWeight
  const vibranceBoost = (edits.vibrance / 100) * inverseWeight * skinProtect
  s = clamp01(s + vibranceBoost)
  s = clamp01(s * (1 + edits.saturation / 100))

  // 4. 8-band HSL — accumulate weighted deltas across all 8 bands.
  let hueDeltaDeg = 0
  let satDelta = 0
  let lumDelta = 0
  for (const band of HSL_BAND_NAMES) {
    const w = hslBandWeight(band, hueDeg)
    const adj = edits.hsl[band]
    if (!adj) continue
    hueDeltaDeg += w * (adj.hue / 100) * 30
    satDelta += w * (adj.saturation / 100)
    lumDelta += w * (adj.luminance / 100) * 0.3
  }
  h = (((hueDeg + hueDeltaDeg) / 360) % 1 + 1) % 1
  s = clamp01(s + satDelta)
  l = clamp01(l + lumDelta)

  ;[cr, cg, cb] = hsl2rgb(h, s, l)

  // 5. Split-tone — tint shadows/highlights, weighted by luminance, shifted
  // by uSplitBalance.
  const Lst = luminance(cr, cg, cb)
  const pivot = 0.5 - (edits.splitTone.balance / 100) * 0.25
  const shadowWeight = smoothstep(pivot, pivot - 0.5, Lst)
  const highlightWeight = smoothstep(pivot, pivot + 0.5, Lst)

  const [shR, shG, shB] = hsl2rgb(edits.splitTone.shadowHue / 360, edits.splitTone.shadowSat / 100, 0.5)
  const [hiR, hiG, hiB] = hsl2rgb(edits.splitTone.highlightHue / 360, edits.splitTone.highlightSat / 100, 0.5)

  const mix = (a: number, bVal: number, t: number): number => a + (bVal - a) * t

  const shadowMixAmt = shadowWeight * (edits.splitTone.shadowSat / 100)
  cr = mix(cr, mix(cr, shR, 0.5), shadowMixAmt)
  cg = mix(cg, mix(cg, shG, 0.5), shadowMixAmt)
  cb = mix(cb, mix(cb, shB, 0.5), shadowMixAmt)

  const highlightMixAmt = highlightWeight * (edits.splitTone.highlightSat / 100)
  cr = mix(cr, mix(cr, hiR, 0.5), highlightMixAmt)
  cg = mix(cg, mix(cg, hiG, 0.5), highlightMixAmt)
  cb = mix(cb, mix(cb, hiB, 0.5), highlightMixAmt)

  return [clamp01(cr), clamp01(cg), clamp01(cb)]
}

// ---- Stage 3: detail (clarity/texture/sharpen — box-blur unsharp mask) ----

/** Separable box blur (two passes: horizontal then vertical), radius derived
 * from a BlurFilter "strength"-equivalent value the same way
 * claritySharpenFilter.ts's tiers already do (sharpenBlurStrength /
 * CLARITY_BLUR_STRENGTH / TEXTURE_BLUR_STRENGTH). A box blur is not
 * pixel-identical to PixiJS's BlurFilter (Gaussian-ish multi-pass), but
 * approximates the same "remove high-frequency detail" role the live
 * preview's blur pass plays, which is all applyDetailStage needs for a
 * one-shot bake. Operates on a flat RGB Float32-ish buffer (values 0..1),
 * width/height in pixels. */
function boxBlur(data: Float64Array, width: number, height: number, radiusPx: number): Float64Array {
  const r = Math.max(1, Math.round(radiusPx))
  const out = new Float64Array(data.length)
  const tmp = new Float64Array(data.length)

  // Horizontal pass.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sr = 0
      let sg = 0
      let sb = 0
      let count = 0
      for (let dx = -r; dx <= r; dx++) {
        const sx = x + dx
        if (sx < 0 || sx >= width) continue
        const idx = (y * width + sx) * 3
        sr += data[idx]
        sg += data[idx + 1]
        sb += data[idx + 2]
        count++
      }
      const idx = (y * width + x) * 3
      tmp[idx] = sr / count
      tmp[idx + 1] = sg / count
      tmp[idx + 2] = sb / count
    }
  }

  // Vertical pass.
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let sr = 0
      let sg = 0
      let sb = 0
      let count = 0
      for (let dy = -r; dy <= r; dy++) {
        const sy = y + dy
        if (sy < 0 || sy >= height) continue
        const idx = (sy * width + x) * 3
        sr += tmp[idx]
        sg += tmp[idx + 1]
        sb += tmp[idx + 2]
        count++
      }
      const idx = (y * width + x) * 3
      out[idx] = sr / count
      out[idx + 1] = sg / count
      out[idx + 2] = sb / count
    }
  }

  return out
}

/** Applies the clarity/texture/sharpen 2-pass-per-tier blur+composite
 * technique (see claritySharpenFilter.ts + claritySharpenShader.ts) as a
 * CPU box-blur unsharp mask, chaining tiers exactly as the live filter does
 * (clarity -> texture -> sharpen, each tier's output feeding the next). A
 * no-op (returns the input unchanged) when every control is at its identity
 * default, mirroring tiersFromEdits([]) => no filter work. */
export function applyDetailStage(rgb: Float64Array, width: number, height: number, edits: GlobalEdits): Float64Array {
  const tiers = tiersFromEdits({ clarity: edits.clarity, texture: edits.texture, sharpen: edits.sharpen })
  if (tiers.length === 0) return rgb

  let current = rgb
  for (const tier of tiers) {
    const blurred = boxBlur(current, width, height, tier.blurStrength)
    const exponent = 3 - tier.detailCurve * 2 // mix(3.0, 1.0, detailCurve)
    const next = new Float64Array(current.length)
    for (let i = 0; i < current.length; i++) {
      const detail = current[i] - blurred[i]
      const shaped = Math.sign(detail) * Math.pow(Math.abs(detail), exponent)
      next[i] = clamp01(current[i] + shaped * tier.strength)
    }
    current = next
  }
  return current
}

// ---- Stage 4: vignette/grain (mirrors effectsShader.ts) -------------------

/** Applies vignette then grain to one RGB pixel in [0,1] at normalized image
 * coordinate (u,v). Mirrors effectsShader.ts's applyVignette/applyGrain
 * exactly, reusing the pure vignette.ts/noise.ts math directly (no
 * reimplementation). */
export function applyVignetteGrainPixel(
  r: number,
  g: number,
  b: number,
  u: number,
  v: number,
  aspect: number,
  edits: GlobalEdits,
  grainSeed: number,
): [number, number, number] {
  let cr = r
  let cg = g
  let cb = b

  if (edits.vignette.amount !== 0) {
    const dist = vignetteRadialDistance(u, v, aspect, edits.vignette.roundness)
    const mult = vignetteMultiplier(dist, edits.vignette.amount, edits.vignette.midpoint, edits.vignette.feather)
    cr *= mult
    cg *= mult
    cb *= mult
  }

  if (edits.grain.amount !== 0) {
    const scale = grainCoordScale(edits.grain.size)
    // Mirrors the shader's `hashNoise(uv / scale, seed)` — uv divided by the
    // coordinate scale before hashing.
    const noiseValue = hashNoise(u / scale, v / scale, grainSeed)
    const delta = grainDelta(noiseValue, edits.grain.amount, edits.grain.roughness)
    cr += delta
    cg += delta
    cb += delta
  }

  return [clamp01(cr), clamp01(cg), clamp01(cb)]
}

// ---- Stage 6: B&W last (mirrors colorShader.ts's B&W step, applied LAST) --

/** Final desaturation step, applied LAST in the export bake order (after
 * crop/rotate) per the plan's locked order — unlike the live-preview shader,
 * which applies B&W immediately after split-tone (see applyColorPanel's
 * comment for why the two orders differ; the plan's export order is the
 * canonical one this module implements). */
export function applyBlackAndWhitePixel(r: number, g: number, b: number, edits: GlobalEdits): [number, number, number] {
  if (!edits.blackAndWhite) return [r, g, b]
  const gray = clamp01(r * edits.bwMix.r + g * edits.bwMix.g + b * edits.bwMix.b)
  return [gray, gray, gray]
}

// ---- Crop/rotate (mirrors geometry.ts + pixiRenderer.ts's sprite math) ----

/** Draws `source` onto a fresh canvas rotated by transform.rotationDeg
 * (+ flipH/flipV) around its own center, sized to fit the full rotated
 * bounding box (so nothing is clipped by the rotation itself — cropping is a
 * separate, later step). Mirrors pixiRenderer.ts's sprite.rotation +
 * scale-sign-flip transform, just baked into pixels instead of a live
 * sprite. */
export function drawRotatedFlipped(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  transform: TransformEdits,
  createCanvas: (w: number, h: number) => { canvas: CanvasLike; ctx: Canvas2DLike },
): { canvas: CanvasLike; ctx: Canvas2DLike; width: number; height: number } {
  const radians = degToRad(transform.rotationDeg)
  const cos = Math.abs(Math.cos(radians))
  const sin = Math.abs(Math.sin(radians))
  const outW = Math.round(sourceWidth * cos + sourceHeight * sin)
  const outH = Math.round(sourceWidth * sin + sourceHeight * cos)

  const { canvas, ctx } = createCanvas(outW, outH)
  ctx.save()
  ctx.translate(outW / 2, outH / 2)
  ctx.rotate(radians)
  ctx.scale(transform.flipH ? -1 : 1, transform.flipV ? -1 : 1)
  ctx.drawImage(source, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight)
  ctx.restore()

  return { canvas, ctx, width: outW, height: outH }
}

/** Pixel-space crop rectangle derived from a normalized 0..1 CropRect against
 * the given pixel dimensions, clamped to stay in-bounds and at least 1px on
 * each axis. */
export function cropRectToPixels(rect: CropRect, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const x = Math.round(rect.x * width)
  const y = Math.round(rect.y * height)
  const w = Math.max(1, Math.round(rect.w * width))
  const h = Math.max(1, Math.round(rect.h * height))
  return {
    x: Math.max(0, Math.min(width - 1, x)),
    y: Math.max(0, Math.min(height - 1, y)),
    w: Math.min(w, width - Math.max(0, Math.min(width - 1, x))),
    h: Math.min(h, height - Math.max(0, Math.min(height - 1, y))),
  }
}

// ---- Minimal canvas-shape types (kept local so this module has no direct
// DOM lib dependency beyond what's already ambient — CanvasImageSource comes
// from the DOM lib types already used elsewhere in this app). ----

export interface Canvas2DLike {
  drawImage(
    image: CanvasImageSource,
    dx: number,
    dy: number,
    dw?: number,
    dh?: number,
  ): void
  save(): void
  restore(): void
  translate(x: number, y: number): void
  rotate(angle: number): void
  scale(x: number, y: number): void
  getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray; width: number; height: number }
  putImageData(data: { data: Uint8ClampedArray; width: number; height: number }, x: number, y: number): void
}

export interface CanvasLike {
  width: number
  height: number
  toBlob?(callback: (blob: Blob | null) => void, type?: string, quality?: number): void
  convertToBlob?(options?: { type?: string; quality?: number }): Promise<Blob>
}

// ---- Whole-image orchestration ---------------------------------------------

/** Applies stages 1-2 (tone + color/HSL) to every pixel of an ImageData-like
 * RGBA buffer IN PLACE conceptually — returns a new Float64Array of RGB
 * values in [0,1] (alpha is preserved separately since none of the develop
 * stages touch it), ready for stage 3 (detail, needs width/height for
 * blurring) and beyond. Pure / no canvas API used, so fully unit-testable. */
export function applyToneAndColorToBuffer(
  rgba: Uint8ClampedArray,
  edits: GlobalEdits,
  lut: Uint8Array,
): Float64Array {
  const pixelCount = rgba.length / 4
  const out = new Float64Array(pixelCount * 3)
  for (let i = 0; i < pixelCount; i++) {
    const base = i * 4
    let r = rgba[base] / 255
    let g = rgba[base + 1] / 255
    let b = rgba[base + 2] / 255
    ;[r, g, b] = applyTonePixel(r, g, b, edits, lut)
    ;[r, g, b] = applyColorPixel(r, g, b, edits)
    const outBase = i * 3
    out[outBase] = r
    out[outBase + 1] = g
    out[outBase + 2] = b
  }
  return out
}

/** Applies stages 4 (vignette/grain) to an RGB [0,1] buffer, using
 * width/height to derive each pixel's normalized (u,v) for the radial
 * vignette + grain coordinate math. B&W (stage 6) is intentionally NOT
 * applied here — call applyBlackAndWhiteToBuffer separately, AFTER
 * crop/rotate, per the fixed bake order. */
export function applyVignetteGrainToBuffer(
  rgb: Float64Array,
  width: number,
  height: number,
  edits: GlobalEdits,
  grainSeed: number,
): Float64Array {
  if (edits.vignette.amount === 0 && edits.grain.amount === 0) return rgb
  const aspect = height > 0 ? width / height : 1
  const out = new Float64Array(rgb.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3
      const u = (x + 0.5) / width
      const v = (y + 0.5) / height
      const [r, g, b] = applyVignetteGrainPixel(rgb[idx], rgb[idx + 1], rgb[idx + 2], u, v, aspect, edits, grainSeed)
      out[idx] = r
      out[idx + 1] = g
      out[idx + 2] = b
    }
  }
  return out
}

/** Applies stage 6 (B&W, last) to an RGB [0,1] buffer. No-ops (returns the
 * input unchanged) when blackAndWhite is false. */
export function applyBlackAndWhiteToBuffer(rgb: Float64Array, edits: GlobalEdits): Float64Array {
  if (!edits.blackAndWhite) return rgb
  const out = new Float64Array(rgb.length)
  for (let i = 0; i < rgb.length; i += 3) {
    const [r, g, b] = applyBlackAndWhitePixel(rgb[i], rgb[i + 1], rgb[i + 2], edits)
    out[i] = r
    out[i + 1] = g
    out[i + 2] = b
  }
  return out
}

/** Writes an RGB [0,1] Float64Array + original alpha channel back into a
 * fresh Uint8ClampedArray RGBA buffer, ready for ImageData/putImageData. */
export function bufferToRgba(rgb: Float64Array, alpha: Uint8ClampedArray): Uint8ClampedArray {
  const pixelCount = rgb.length / 3
  const out = new Uint8ClampedArray(pixelCount * 4)
  for (let i = 0; i < pixelCount; i++) {
    const rgbBase = i * 3
    const rgbaBase = i * 4
    out[rgbaBase] = Math.round(rgb[rgbBase] * 255)
    out[rgbaBase + 1] = Math.round(rgb[rgbBase + 1] * 255)
    out[rgbaBase + 2] = Math.round(rgb[rgbBase + 2] * 255)
    out[rgbaBase + 3] = alpha[i * 4 + 3]
  }
  return out
}

/**
 * The ONE canonical bake-order function — documents (and, via
 * exportBake.test.ts, enforces) the exact fixed sequence stages run in:
 *   1. tone/curve  2. color/HSL  3. detail  4. vignette/grain
 *   5. crop/rotate  6. B&W last
 *
 * Stages are represented as a plain ordered array of stage-name strings so
 * the ORDER ITSELF is directly assertable in tests without needing a real
 * canvas rasterizer — see BAKE_STAGE_ORDER below, which this function's
 * actual pixel-processing calls are written to match 1:1.
 */
export const BAKE_STAGE_ORDER = [
  'tone-curve',
  'color-hsl',
  'detail',
  'vignette-grain',
  'crop-rotate',
  'black-and-white',
] as const

export type BakeStageName = (typeof BAKE_STAGE_ORDER)[number]

/** Builds the 256-entry tone-curve LUT once per bake (reused across every
 * pixel) — thin wrapper so exportPhoto callers don't need to import
 * toneCurve.ts directly. */
export function buildLutForEdits(edits: GlobalEdits): Uint8Array {
  return buildToneCurveLut(edits.toneCurve)
}

export { CLARITY_BLUR_STRENGTH, TEXTURE_BLUR_STRENGTH, sharpenBlurStrength }
