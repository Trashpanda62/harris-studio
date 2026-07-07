// PixiJS v8 renderer for the develop pipeline. One PIXI.Application (WebGL
// canvas), one PIXI.Sprite holding the photo texture, with TWO filters in
// its filter chain:
//   1. one custom PIXI.Filter running the single-pass develop shader
//      (src/lib/developShader.ts) — Light (S4) + Color (S5) + vignette/grain
//      (S6, cheap single-pass additions spliced into the same shader, see
//      effectsShader.ts).
//   2. ClaritySharpenFilter (src/lib/claritySharpenFilter.ts) — the S6
//      clarity/texture/sharpen 2-PASS blur+composite technique, kept as its
//      own distinct filter-chain step per the plan's explicit flag that it's
//      architecturally different from the rest of the (single-pass)
//      pipeline.
//
// S7 Geometry (rotate/straighten + crop) is applied here as a Sprite
// TRANSFORM, deliberately kept OUTSIDE the filter chain / GLSL — per the
// plan's locked decision, crop/rotate are sprite/container math, never
// shader math:
//   - rotate: sprite.pivot set to its own center + sprite.rotation (radians)
//     — rotates the whole photo in place around its center.
//   - crop: NOT applied by moving/cutting the sprite itself (that would
//     fight with rotation/fit-to-preview sizing). Instead a semi-transparent
//     PIXI.Graphics "shade" overlay darkens everything OUTSIDE the
//     normalized crop rect, matching the standard Lightroom/ACR crop-preview
//     convention (uncropped pixels still visible, dimmed, so the crop
//     handles have context to drag against). The actual pixel-level crop is
//     performed at export time (S9, out of scope here) by only baking the
//     rect's pixels into the output canvas.
//
// Live preview renders at a capped display size while dragging (not the full
// source resolution) — see PREVIEW_MAX_DIMENSION. Full-res bake is an export
// (S9) concern, out of scope here.

import { Application, Filter, GlProgram, Graphics, Sprite, Texture, UniformGroup } from 'pixi.js'
import { BufferImageSource } from 'pixi.js'
import { DEVELOP_FRAGMENT_SRC, DEVELOP_VERTEX_SRC } from './developShader'
import { buildToneCurveLut, type CurvePoint } from './toneCurve'
import { HSL_BAND_CENTER_DEG, HSL_BAND_NAMES } from './hslBands'
import { ClaritySharpenFilter } from './claritySharpenFilter'
import { degToRad } from './geometry'
import type { GlobalEdits, TransformEdits } from '../store/SessionStore'

/** Live preview is capped to this on the long edge while editing. Full 2048px
 * (or source) resolution is reserved for export/1:1 view, not built in S4. */
export const PREVIEW_MAX_DIMENSION = 1024

/** Band centers in HSL_BAND_NAMES order — passed to the shader's
 * uHslBandCenters[8] uniform once at creation (fixed, never changes). */
const HSL_BAND_CENTERS_ARRAY: number[] = HSL_BAND_NAMES.map((band) => HSL_BAND_CENTER_DEG[band])

export interface DevelopUniforms {
  uExposure: number
  uContrast: number
  uHighlights: number
  uShadows: number
  uWhites: number
  uBlacks: number
  uTemp: number
  uTint: number
  uVibrance: number
  uSaturation: number
  uHslHue: number[]
  uHslSat: number[]
  uHslLum: number[]
  uSplitShadowHue: number
  uSplitShadowSat: number
  uSplitHighlightHue: number
  uSplitHighlightSat: number
  uSplitBalance: number
  uBlackAndWhite: number
  uMixR: number
  uMixG: number
  uMixB: number
  uAspect: number
  uVignetteAmount: number
  uVignetteMidpoint: number
  uVignetteFeather: number
  uVignetteRoundness: number
  uGrainAmount: number
  uGrainSize: number
  uGrainRoughness: number
  uGrainSeed: number
}

function editsToUniforms(edits: GlobalEdits, aspect: number, grainSeed: number): DevelopUniforms {
  return {
    uExposure: edits.exposure,
    uContrast: edits.contrast,
    uHighlights: edits.highlights,
    uShadows: edits.shadows,
    uWhites: edits.whites,
    uBlacks: edits.blacks,
    uTemp: edits.temp,
    uTint: edits.tint,
    uVibrance: edits.vibrance,
    uSaturation: edits.saturation,
    uHslHue: HSL_BAND_NAMES.map((band) => edits.hsl[band]?.hue ?? 0),
    uHslSat: HSL_BAND_NAMES.map((band) => edits.hsl[band]?.saturation ?? 0),
    uHslLum: HSL_BAND_NAMES.map((band) => edits.hsl[band]?.luminance ?? 0),
    uSplitShadowHue: edits.splitTone.shadowHue,
    uSplitShadowSat: edits.splitTone.shadowSat,
    uSplitHighlightHue: edits.splitTone.highlightHue,
    uSplitHighlightSat: edits.splitTone.highlightSat,
    uSplitBalance: edits.splitTone.balance,
    uBlackAndWhite: edits.blackAndWhite ? 1 : 0,
    uMixR: edits.bwMix.r,
    uMixG: edits.bwMix.g,
    uMixB: edits.bwMix.b,
    uAspect: aspect,
    uVignetteAmount: edits.vignette.amount,
    uVignetteMidpoint: edits.vignette.midpoint,
    uVignetteFeather: edits.vignette.feather,
    uVignetteRoundness: edits.vignette.roundness,
    uGrainAmount: edits.grain.amount,
    uGrainSize: edits.grain.size,
    uGrainRoughness: edits.grain.roughness,
    uGrainSeed: grainSeed,
  }
}

type DevelopUniformGroup = UniformGroup<{
  uExposure: { value: number; type: 'f32' }
  uContrast: { value: number; type: 'f32' }
  uHighlights: { value: number; type: 'f32' }
  uShadows: { value: number; type: 'f32' }
  uWhites: { value: number; type: 'f32' }
  uBlacks: { value: number; type: 'f32' }
  uTemp: { value: number; type: 'f32' }
  uTint: { value: number; type: 'f32' }
  uVibrance: { value: number; type: 'f32' }
  uSaturation: { value: number; type: 'f32' }
  uHslBandCenters: { value: number[]; type: 'f32'; size: number }
  uHslHue: { value: number[]; type: 'f32'; size: number }
  uHslSat: { value: number[]; type: 'f32'; size: number }
  uHslLum: { value: number[]; type: 'f32'; size: number }
  uSplitShadowHue: { value: number; type: 'f32' }
  uSplitShadowSat: { value: number; type: 'f32' }
  uSplitHighlightHue: { value: number; type: 'f32' }
  uSplitHighlightSat: { value: number; type: 'f32' }
  uSplitBalance: { value: number; type: 'f32' }
  uBlackAndWhite: { value: number; type: 'f32' }
  uMixR: { value: number; type: 'f32' }
  uMixG: { value: number; type: 'f32' }
  uMixB: { value: number; type: 'f32' }
  uAspect: { value: number; type: 'f32' }
  uVignetteAmount: { value: number; type: 'f32' }
  uVignetteMidpoint: { value: number; type: 'f32' }
  uVignetteFeather: { value: number; type: 'f32' }
  uVignetteRoundness: { value: number; type: 'f32' }
  uGrainAmount: { value: number; type: 'f32' }
  uGrainSize: { value: number; type: 'f32' }
  uGrainRoughness: { value: number; type: 'f32' }
  uGrainSeed: { value: number; type: 'f32' }
}>

/** One fixed pseudo-random seed drawn per DevelopRenderer instance (i.e. per
 * open photo view) so the grain pattern doesn't re-randomize on every
 * slider-drag re-render, but still differs photo-to-photo/session-to-session
 * rather than looking identical on every image. */
function randomGrainSeed(): number {
  return Math.random() * 1000
}

/** Builds a fresh r8unorm 256x1 PIXI.Texture from tone-curve control points. */
function buildLutTexture(points: CurvePoint[]): Texture {
  const lut = buildToneCurveLut(points)
  const source = new BufferImageSource({
    resource: lut,
    width: 256,
    height: 1,
    format: 'r8unorm',
    // Nearest-filter — this is a lookup table, not an image; we want exact
    // per-texel reads, no smoothing between adjacent LUT entries beyond the
    // shader's own linear interpolation already baked into the LUT values.
    scaleMode: 'nearest',
  })
  return new Texture({ source })
}

/** Loads a URL (e.g. a blob: URL from getPhotoBlobUrl) into a real
 * HTMLImageElement and waits for the browser to fully decode it, so its
 * naturalWidth/naturalHeight (and anything derived from them) are guaranteed
 * populated before the caller proceeds. See loadPhoto()'s comment for why
 * this is required instead of handing the raw URL straight to Texture.from. */
function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`))
    img.src = url
  })
}

/** One instance manages the PixiJS Application + Sprite + develop Filter for
 * a single open photo. Callers (PhotoEditor.tsx) create one per photo view,
 * call updateEdits() on every slider change, updateToneCurve() only on curve
 * point release, and destroy() on unmount. */
export class DevelopRenderer {
  private app: Application
  private sprite: Sprite | null = null
  private filter: Filter
  private claritySharpenFilter: ClaritySharpenFilter
  private uniformGroup: DevelopUniformGroup
  private lutTexture: Texture
  /** Aspect ratio (width/height) of the currently-loaded photo — feeds
   * uAspect for the vignette's elliptical falloff shape. Updated on every
   * loadPhoto() call, defaults to 1 (square) before any photo is loaded. */
  private aspect = 1
  /** Fixed per-instance grain seed — see randomGrainSeed() doc. */
  private grainSeed: number
  /** S7: current rotate/crop transform state, so fitToPreview()/resizing can
   * re-apply it without the caller having to re-push it on every reflow. */
  private transform: TransformEdits
  /** S7: darkens everything outside the crop rect (Lightroom-style
   * crop-preview shading) — a plain PIXI.Graphics redrawn on every
   * updateTransform()/resize, never part of the shader filter chain. */
  private cropOverlay: Graphics

  private constructor(
    app: Application,
    filter: Filter,
    claritySharpenFilter: ClaritySharpenFilter,
    uniformGroup: DevelopUniformGroup,
    lutTexture: Texture,
    grainSeed: number,
    initialTransform: TransformEdits,
    cropOverlay: Graphics,
  ) {
    this.app = app
    this.filter = filter
    this.claritySharpenFilter = claritySharpenFilter
    this.uniformGroup = uniformGroup
    this.lutTexture = lutTexture
    this.grainSeed = grainSeed
    this.transform = initialTransform
    this.cropOverlay = cropOverlay
  }

  static async create(
    container: HTMLElement,
    initialEdits: GlobalEdits,
    initialTransform: TransformEdits,
  ): Promise<DevelopRenderer> {
    const app = new Application()
    await app.init({
      backgroundAlpha: 0,
      antialias: false,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      width: PREVIEW_MAX_DIMENSION,
      height: PREVIEW_MAX_DIMENSION,
    })
    container.appendChild(app.canvas)

    const glProgram = GlProgram.from({
      vertex: DEVELOP_VERTEX_SRC,
      fragment: DEVELOP_FRAGMENT_SRC,
      name: 'harris-studio-develop',
    })

    const lutTexture = buildLutTexture(initialEdits.toneCurve)
    const grainSeed = randomGrainSeed()

    const initialUniforms = editsToUniforms(initialEdits, 1, grainSeed)

    // Explicit {value,type} shape (f32 for every Light-panel slider, f32[8]
    // arrays for the 8 HSL bands) so the GL program's uniform types are
    // unambiguous.
    const uniformGroup = new UniformGroup({
      uExposure: { value: initialUniforms.uExposure, type: 'f32' },
      uContrast: { value: initialUniforms.uContrast, type: 'f32' },
      uHighlights: { value: initialUniforms.uHighlights, type: 'f32' },
      uShadows: { value: initialUniforms.uShadows, type: 'f32' },
      uWhites: { value: initialUniforms.uWhites, type: 'f32' },
      uBlacks: { value: initialUniforms.uBlacks, type: 'f32' },
      uTemp: { value: initialUniforms.uTemp, type: 'f32' },
      uTint: { value: initialUniforms.uTint, type: 'f32' },
      uVibrance: { value: initialUniforms.uVibrance, type: 'f32' },
      uSaturation: { value: initialUniforms.uSaturation, type: 'f32' },
      uHslBandCenters: { value: HSL_BAND_CENTERS_ARRAY, type: 'f32', size: 8 },
      uHslHue: { value: initialUniforms.uHslHue, type: 'f32', size: 8 },
      uHslSat: { value: initialUniforms.uHslSat, type: 'f32', size: 8 },
      uHslLum: { value: initialUniforms.uHslLum, type: 'f32', size: 8 },
      uSplitShadowHue: { value: initialUniforms.uSplitShadowHue, type: 'f32' },
      uSplitShadowSat: { value: initialUniforms.uSplitShadowSat, type: 'f32' },
      uSplitHighlightHue: { value: initialUniforms.uSplitHighlightHue, type: 'f32' },
      uSplitHighlightSat: { value: initialUniforms.uSplitHighlightSat, type: 'f32' },
      uSplitBalance: { value: initialUniforms.uSplitBalance, type: 'f32' },
      uBlackAndWhite: { value: initialUniforms.uBlackAndWhite, type: 'f32' },
      uMixR: { value: initialUniforms.uMixR, type: 'f32' },
      uMixG: { value: initialUniforms.uMixG, type: 'f32' },
      uMixB: { value: initialUniforms.uMixB, type: 'f32' },
      uAspect: { value: initialUniforms.uAspect, type: 'f32' },
      uVignetteAmount: { value: initialUniforms.uVignetteAmount, type: 'f32' },
      uVignetteMidpoint: { value: initialUniforms.uVignetteMidpoint, type: 'f32' },
      uVignetteFeather: { value: initialUniforms.uVignetteFeather, type: 'f32' },
      uVignetteRoundness: { value: initialUniforms.uVignetteRoundness, type: 'f32' },
      uGrainAmount: { value: initialUniforms.uGrainAmount, type: 'f32' },
      uGrainSize: { value: initialUniforms.uGrainSize, type: 'f32' },
      uGrainRoughness: { value: initialUniforms.uGrainRoughness, type: 'f32' },
      uGrainSeed: { value: initialUniforms.uGrainSeed, type: 'f32' },
    })

    const filter = new Filter({
      glProgram,
      resources: {
        developUniforms: uniformGroup,
        uToneCurveLut: lutTexture.source,
      },
    })

    const claritySharpenFilter = new ClaritySharpenFilter()
    claritySharpenFilter.setEdits({
      clarity: initialEdits.clarity,
      texture: initialEdits.texture,
      sharpen: initialEdits.sharpen,
    })

    // S7: crop-shade overlay, added ABOVE the sprite in the stage but with
    // no filters of its own — plain 2D shapes, unaffected by the develop
    // shader/clarity-sharpen filter chain.
    const cropOverlay = new Graphics()
    app.stage.addChild(cropOverlay)

    return new DevelopRenderer(
      app,
      filter,
      claritySharpenFilter,
      uniformGroup,
      lutTexture,
      grainSeed,
      initialTransform,
      cropOverlay,
    )
  }

  /** Loads (or replaces) the photo texture and applies the filter/sprite. */
  async loadPhoto(blobUrl: string): Promise<void> {
    // PixiJS v8's Texture.from(url) is NOT guaranteed to wait for the
    // underlying image to actually finish loading — for a raw URL string it
    // can return a texture backed by a still-loading ImageSource, whose
    // width/height (and internals like `.source`) are 0/undefined until the
    // browser finishes decoding. Reading dimensions off that texture right
    // after (line below, and later in fitToPreview/sprite sizing) then
    // throws "Cannot read properties of undefined (reading 'height')" from
    // deep inside Pixi's texture/filter internals. Fix: fully load the image
    // ourselves first (guaranteeing real pixel dimensions), THEN hand the
    // already-loaded HTMLImageElement to Texture.from — Pixi handles an
    // already-loaded image source synchronously and correctly.
    const image = await loadHtmlImage(blobUrl)
    const texture = Texture.from(image)

    if (this.sprite) {
      this.app.stage.removeChild(this.sprite)
      this.sprite.destroy()
    }

    this.aspect = texture.height > 0 ? texture.width / texture.height : 1
    this.uniformGroup.uniforms.uAspect = this.aspect

    const sprite = new Sprite(texture)
    // Filter chain: develop shader (Light/Color/tone-curve/vignette/grain)
    // first, then the 2-pass clarity/texture/sharpen filter — see this
    // file's header comment for why the latter is a separate filter step.
    // S7 rotate is applied as sprite.rotation (below), NOT a filter.
    sprite.filters = [this.filter, this.claritySharpenFilter]
    // Rotate around the sprite's own center, not the canvas's top-left.
    sprite.anchor.set(0.5, 0.5)
    // Insert below the crop overlay so the shading always renders on top.
    this.app.stage.addChildAt(sprite, 0)
    this.sprite = sprite

    this.fitToPreview(texture.width, texture.height)
  }

  /** Resizes the canvas to fit the photo within PREVIEW_MAX_DIMENSION on the
   * long edge, preserving aspect ratio — live-preview sizing, not full-res.
   * Re-applies the current rotate/crop transform afterward since resize
   * changes the canvas dimensions the crop overlay is drawn against. */
  private fitToPreview(sourceWidth: number, sourceHeight: number): void {
    const scale = Math.min(1, PREVIEW_MAX_DIMENSION / Math.max(sourceWidth, sourceHeight))
    const width = Math.max(1, Math.round(sourceWidth * scale))
    const height = Math.max(1, Math.round(sourceHeight * scale))
    this.app.renderer.resize(width, height)
    if (this.sprite) {
      this.sprite.width = width
      this.sprite.height = height
      // anchor=0.5,0.5 means position is the CENTER of the sprite, not its
      // top-left — center it in the (possibly non-square) canvas.
      this.sprite.position.set(width / 2, height / 2)
    }
    this.applyTransform()
  }

  /** S7: re-applies the current rotate/crop transform to the sprite + crop
   * overlay. Called on every updateTransform() and after every resize
   * (fitToPreview), since both rotation and the crop overlay's shading
   * depend on the canvas's current pixel dimensions. */
  private applyTransform(): void {
    if (this.sprite) {
      this.sprite.rotation = degToRad(this.transform.rotationDeg)
      this.sprite.scale.x = Math.abs(this.sprite.scale.x) * (this.transform.flipH ? -1 : 1)
      this.sprite.scale.y = Math.abs(this.sprite.scale.y) * (this.transform.flipV ? -1 : 1)
    }
    this.redrawCropOverlay()
  }

  /** Draws the Lightroom-style crop-preview shading: a semi-transparent dark
   * rectangle covering the full canvas, with the normalized crop rect's
   * region punched out (left uncovered) so cropped-away pixels are visibly
   * dimmed while the kept region reads at full brightness. No-ops (draws
   * nothing) for a full-frame crop rect, so an unedited photo shows no
   * overlay at all. */
  private redrawCropOverlay(): void {
    const { width, height } = this.app.renderer
    this.cropOverlay.clear()
    const rect = this.transform.cropRect
    const isFullFrame = rect.x <= 0 && rect.y <= 0 && rect.w >= 1 && rect.h >= 1
    if (isFullFrame || width <= 0 || height <= 0) return

    const rx = rect.x * width
    const ry = rect.y * height
    const rw = rect.w * width
    const rh = rect.h * height
    const SHADE_ALPHA = 0.55

    // Four rectangles covering everything OUTSIDE [rx,ry,rw,rh] — simpler
    // and more broadly supported across renderer backends than an
    // even-odd/hole-punch fill rule.
    this.cropOverlay.rect(0, 0, width, ry).fill({ color: 0x000000, alpha: SHADE_ALPHA }) // top
    this.cropOverlay
      .rect(0, ry + rh, width, Math.max(0, height - (ry + rh)))
      .fill({ color: 0x000000, alpha: SHADE_ALPHA }) // bottom
    this.cropOverlay.rect(0, ry, rx, rh).fill({ color: 0x000000, alpha: SHADE_ALPHA }) // left
    this.cropOverlay
      .rect(rx + rw, ry, Math.max(0, width - (rx + rw)), rh)
      .fill({ color: 0x000000, alpha: SHADE_ALPHA }) // right
  }

  /** Push a new rotate/crop transform — call on every straighten-slider drag
   * tick and every crop-handle drag tick (cheap: sprite.rotation write +
   * redrawing a handful of Graphics rects, no shader/GPU-texture work). */
  updateTransform(transform: TransformEdits): void {
    this.transform = transform
    this.applyTransform()
  }

  /** Pixel aspect ratio (width/height) of the currently-loaded photo — used
   * by the Geometry panel's crop-ratio-preset math (centeredCropForRatio),
   * which needs the source image's own pixel aspect to convert a
   * "real-world" ratio preset (e.g. 1:1) into the correct normalized crop
   * rect. Defaults to 1 (square) before any photo is loaded. */
  getImageAspect(): number {
    return this.aspect
  }

  /** Cheap per-frame update — call on every slider drag tick. Does NOT touch
   * the tone-curve LUT (see updateToneCurve). Covers the Light-panel (S4),
   * Color-panel (S5), and Effects-panel (S6) uniforms — including pushing
   * clarity/texture/sharpen into the separate ClaritySharpenFilter (which
   * recomputes its active tier list from these, see setEdits() there). */
  updateEdits(edits: GlobalEdits): void {
    const u = editsToUniforms(edits, this.aspect, this.grainSeed)
    const uniforms = this.uniformGroup.uniforms
    uniforms.uExposure = u.uExposure
    uniforms.uContrast = u.uContrast
    uniforms.uHighlights = u.uHighlights
    uniforms.uShadows = u.uShadows
    uniforms.uWhites = u.uWhites
    uniforms.uBlacks = u.uBlacks
    uniforms.uTemp = u.uTemp
    uniforms.uTint = u.uTint
    uniforms.uVibrance = u.uVibrance
    uniforms.uSaturation = u.uSaturation
    uniforms.uHslHue = u.uHslHue
    uniforms.uHslSat = u.uHslSat
    uniforms.uHslLum = u.uHslLum
    uniforms.uSplitShadowHue = u.uSplitShadowHue
    uniforms.uSplitShadowSat = u.uSplitShadowSat
    uniforms.uSplitHighlightHue = u.uSplitHighlightHue
    uniforms.uSplitHighlightSat = u.uSplitHighlightSat
    uniforms.uSplitBalance = u.uSplitBalance
    uniforms.uBlackAndWhite = u.uBlackAndWhite
    uniforms.uMixR = u.uMixR
    uniforms.uMixG = u.uMixG
    uniforms.uMixB = u.uMixB
    uniforms.uAspect = u.uAspect
    uniforms.uVignetteAmount = u.uVignetteAmount
    uniforms.uVignetteMidpoint = u.uVignetteMidpoint
    uniforms.uVignetteFeather = u.uVignetteFeather
    uniforms.uVignetteRoundness = u.uVignetteRoundness
    uniforms.uGrainAmount = u.uGrainAmount
    uniforms.uGrainSize = u.uGrainSize
    uniforms.uGrainRoughness = u.uGrainRoughness
    uniforms.uGrainSeed = u.uGrainSeed

    this.claritySharpenFilter.setEdits({
      clarity: edits.clarity,
      texture: edits.texture,
      sharpen: edits.sharpen,
    })
  }

  /** Regenerates and re-uploads the tone-curve LUT texture. Call this ONLY
   * on curve-point release (pointerup), never on every drag frame — the LUT
   * build + GPU upload is comparatively expensive versus a uniform write. */
  updateToneCurve(points: CurvePoint[]): void {
    const lut = buildToneCurveLut(points)
    const source = this.lutTexture.source
    source.resource = lut
    source.update()
  }

  destroy(): void {
    if (this.sprite) {
      this.sprite.destroy()
      this.sprite = null
    }
    this.lutTexture.destroy(true)
    this.claritySharpenFilter.destroy()
    this.app.destroy(true, { children: true, texture: true })
  }
}
