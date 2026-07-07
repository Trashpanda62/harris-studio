// The S6 "clarity/texture + sharpen" 2-PASS PixiJS filter — a genuinely
// separate rendering step from the single-pass develop shader
// (developShader.ts), per the plan's explicit flag that this technique
// (blur -> composite unsharp-mask) is architecturally different from the
// rest of the pipeline. Applied as a SECOND filter in the sprite's filter
// chain (see pixiRenderer.ts: `sprite.filters = [developFilter,
// claritySharpenFilter]`), running after the Light/Color/tone-curve/
// vignette/grain single-pass shader.
//
// Technique (classic unsharp-mask-style local contrast, applied at three
// radius tiers sharing one composite formula — see claritySharpenShader.ts
// for the exact math):
//   1. BLUR pass: PixiJS's own built-in BlurFilter (unmodified) blurs the
//      sprite's current output into an intermediate same-size texture.
//   2. COMPOSITE pass: our own custom Filter samples BOTH the pre-blur
//      texture and the blurred texture, computes detail = original -
//      blurred, and adds detail*strength back into the original.
//
// Three tiers, one shared composite shader, different blur radius + which
// edit-state field maps to `strength`:
//   - clarity (-100..100): broad blur radius (~40px equivalent) -> emphasizes
//     large-scale local contrast ("midtone punch").
//   - texture (-100..100): medium blur radius (~8px) -> emphasizes
//     medium-frequency detail (skin/fabric texture), finer than clarity.
//   - sharpen {amount 0..100, radius, detail}: small blur radius (driven by
//     `radius`, ~0.5..3px) -> classic fine per-pixel unsharp mask; `detail`
//     reshapes how much subtle (vs strong-edge) detail participates (see
//     uDetailCurve in claritySharpenShader.ts).
//
// If all three are at their no-op defaults (clarity=0, texture=0,
// sharpen.amount=0), applyEdits() below skips the filter's blur/composite
// work entirely (early-return no-op) so the common case (no detail editing)
// costs nothing extra beyond the develop shader.

import { BlurFilter, Filter, GlProgram, Texture, TexturePool, UniformGroup } from 'pixi.js'
import type { RenderSurface } from 'pixi.js'
import type { FilterSystem } from 'pixi.js'
import { CLARITY_SHARPEN_FRAGMENT_SRC, CLARITY_SHARPEN_VERTEX_SRC } from './claritySharpenShader'

export interface SharpenSettings {
  amount: number
  radius: number
  detail: number
}

export interface ClaritySharpenEdits {
  clarity: number
  texture: number
  sharpen: SharpenSettings
}

/** Identity (no-op) settings for all three detail controls. */
export function defaultClaritySharpenEdits(): ClaritySharpenEdits {
  return { clarity: 0, texture: 0, sharpen: { amount: 0, radius: 50, detail: 50 } }
}

/** One (blur-radius, strength, detailCurve) tier to composite. Radius is in
 * BlurFilter "strength" units (px-ish blur kernel strength); strength is the
 * signed unsharp-mask push (-1..1 after scaling); detailCurve is 0..1 (see
 * claritySharpenShader.ts uDetailCurve doc). Exported (along with
 * sharpenBlurStrength/tiersFromEdits below) so this pure tier-selection
 * logic is unit-testable without a WebGL context — see
 * claritySharpenFilter.test.ts. */
export interface Tier {
  blurStrength: number
  strength: number
  detailCurve: number
}

export const CLARITY_BLUR_STRENGTH = 24 // broad radius: large-scale local contrast
export const TEXTURE_BLUR_STRENGTH = 6 // medium radius: finer local detail

/** Maps sharpen.radius (0..100) to a small blur-kernel strength (~0.5..4px
 * equivalent), matching classic unsharp-mask's typically-tight radius. */
export function sharpenBlurStrength(radius: number): number {
  const clamped = Math.max(0, Math.min(100, radius))
  return 0.5 + (clamped / 100) * 3.5
}

/** Pure: which blur+composite tiers are active for a given edit-state, and
 * with what parameters. A no-op field (clarity=0/texture=0/sharpen.amount=0)
 * contributes no tier at all, so the filter's apply() does zero blur/
 * composite work for that control. */
export function tiersFromEdits(edits: ClaritySharpenEdits): Tier[] {
  const tiers: Tier[] = []
  if (edits.clarity !== 0) {
    tiers.push({ blurStrength: CLARITY_BLUR_STRENGTH, strength: edits.clarity / 100, detailCurve: 0.5 })
  }
  if (edits.texture !== 0) {
    tiers.push({ blurStrength: TEXTURE_BLUR_STRENGTH, strength: edits.texture / 100, detailCurve: 0.5 })
  }
  if (edits.sharpen.amount !== 0) {
    tiers.push({
      blurStrength: sharpenBlurStrength(edits.sharpen.radius),
      strength: edits.sharpen.amount / 100,
      detailCurve: Math.max(0, Math.min(100, edits.sharpen.detail)) / 100,
    })
  }
  return tiers
}

type CompositeUniformGroup = UniformGroup<{
  uStrength: { value: number; type: 'f32' }
  uDetailCurve: { value: number; type: 'f32' }
}>

/**
 * A multi-pass Filter: for each active tier (clarity/texture/sharpen), runs
 * a BlurFilter pass into a pooled same-size texture, then a composite pass
 * (this filter's own GL program) that reads both the running image and that
 * blurred texture and writes the unsharp-masked result. Chains tiers so each
 * one's output feeds the next tier's input (clarity -> texture -> sharpen),
 * matching how Lightroom's Clarity/Texture/Sharpening stack additively.
 */
export class ClaritySharpenFilter extends Filter {
  private blur: BlurFilter
  private uniformGroup: CompositeUniformGroup
  private tiers: Tier[] = []

  constructor() {
    const compositeGlProgram = GlProgram.from({
      vertex: CLARITY_SHARPEN_VERTEX_SRC,
      fragment: CLARITY_SHARPEN_FRAGMENT_SRC,
      name: 'harris-studio-clarity-sharpen-composite',
    })

    const uniformGroup = new UniformGroup({
      uStrength: { value: 0, type: 'f32' },
      uDetailCurve: { value: 0.5, type: 'f32' },
    })

    super({
      glProgram: compositeGlProgram,
      resources: {
        compositeUniforms: uniformGroup,
        // Placeholder — reassigned to the real per-tier blurred texture's
        // source before each composite pass in apply() below. Must exist at
        // construction time since Shader's resource accessor only defines a
        // getter/setter for keys present in the initial `resources` object.
        uBlurTexture: Texture.WHITE.source,
      },
    })

    this.uniformGroup = uniformGroup
    this.blur = new BlurFilter({ strength: 0, quality: 2 })
  }

  /** Recomputes the active tier list from the current edit-state. Call
   * before render (mirrors updateEdits() on DevelopRenderer). A no-op when
   * every control is at its identity default — apply() then bypasses all
   * blur/composite work. */
  setEdits(edits: ClaritySharpenEdits): void {
    this.tiers = tiersFromEdits(edits)
    this.enabled = this.tiers.length > 0
  }

  apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
    // `enabled` (set in setEdits()) already gates whether PixiJS calls
    // apply() at all for an empty tier list, but stay defensive: an empty
    // tier list here would mean nothing to composite, so just pass through.
    if (this.tiers.length === 0) {
      filterManager.applyFilter(this.blur, input, output, clearMode)
      return
    }

    // `current` tracks the running texture chained tier-to-tier. It starts
    // as `input` (caller-owned — never returned to the pool) and, after the
    // first tier, becomes a pool-owned intermediate texture that we ARE
    // responsible for returning once its tier's output has been consumed.
    let current: Texture = input
    let currentIsPoolOwned = false

    for (let i = 0; i < this.tiers.length; i++) {
      const tier = this.tiers[i]
      const isLast = i === this.tiers.length - 1

      // Pass 1: blur `current` into a same-size pooled texture.
      const blurred = TexturePool.getSameSizeTexture(current)
      this.blur.strength = tier.blurStrength
      this.blur.apply(filterManager, current, blurred, true)

      // Pass 2: composite `current` (sharp) against `blurred`. Binding the
      // blurred texture's `.source` under the `uBlurTexture` resource key
      // mirrors how pixiRenderer.ts binds `uToneCurveLut` — PixiJS derives
      // the sampler2D binding directly from a TextureSource resource keyed
      // by the GLSL uniform's name, no separate style key needed.
      this.uniformGroup.uniforms.uStrength = tier.strength
      this.uniformGroup.uniforms.uDetailCurve = tier.detailCurve
      this.resources.uBlurTexture = blurred.source

      const compositeTarget: Texture | RenderSurface = isLast ? output : TexturePool.getSameSizeTexture(current)
      filterManager.applyFilter(this, current, compositeTarget, isLast ? clearMode : true)

      TexturePool.returnTexture(blurred)
      if (currentIsPoolOwned) TexturePool.returnTexture(current)

      if (!isLast) {
        current = compositeTarget as Texture
        currentIsPoolOwned = true
      }
    }
  }

  override destroy(): void {
    this.blur.destroy()
    super.destroy()
  }
}
