// PixiJS v8 renderer for the Light-panel develop shader. One PIXI.Application
// (WebGL canvas), one PIXI.Sprite holding the photo texture, one custom
// PIXI.Filter running the shader in src/lib/developShader.ts. Crop/rotate
// are intentionally absent (S7). Color/effects passes (S5/S6) are not built.
//
// Live preview renders at a capped display size while dragging (not the full
// source resolution) — see PREVIEW_MAX_DIMENSION. Full-res bake is an export
// (S9) concern, out of scope here.

import { Application, Filter, GlProgram, Sprite, Texture, UniformGroup } from 'pixi.js'
import { BufferImageSource } from 'pixi.js'
import { DEVELOP_FRAGMENT_SRC, DEVELOP_VERTEX_SRC } from './developShader'
import { buildToneCurveLut, type CurvePoint } from './toneCurve'
import type { GlobalEdits } from '../store/SessionStore'

/** Live preview is capped to this on the long edge while editing. Full 2048px
 * (or source) resolution is reserved for export/1:1 view, not built in S4. */
export const PREVIEW_MAX_DIMENSION = 1024

export interface DevelopUniforms {
  uExposure: number
  uContrast: number
  uHighlights: number
  uShadows: number
  uWhites: number
  uBlacks: number
}

function editsToUniforms(edits: GlobalEdits): DevelopUniforms {
  return {
    uExposure: edits.exposure,
    uContrast: edits.contrast,
    uHighlights: edits.highlights,
    uShadows: edits.shadows,
    uWhites: edits.whites,
    uBlacks: edits.blacks,
  }
}

type DevelopUniformGroup = UniformGroup<{
  uExposure: { value: number; type: 'f32' }
  uContrast: { value: number; type: 'f32' }
  uHighlights: { value: number; type: 'f32' }
  uShadows: { value: number; type: 'f32' }
  uWhites: { value: number; type: 'f32' }
  uBlacks: { value: number; type: 'f32' }
}>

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

/** One instance manages the PixiJS Application + Sprite + develop Filter for
 * a single open photo. Callers (PhotoEditor.tsx) create one per photo view,
 * call updateEdits() on every slider change, updateToneCurve() only on curve
 * point release, and destroy() on unmount. */
export class DevelopRenderer {
  private app: Application
  private sprite: Sprite | null = null
  private filter: Filter
  private uniformGroup: DevelopUniformGroup
  private lutTexture: Texture

  private constructor(app: Application, filter: Filter, uniformGroup: DevelopUniformGroup, lutTexture: Texture) {
    this.app = app
    this.filter = filter
    this.uniformGroup = uniformGroup
    this.lutTexture = lutTexture
  }

  static async create(container: HTMLElement, initialEdits: GlobalEdits): Promise<DevelopRenderer> {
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

    // Explicit {value,type} shape (f32 for every Light-panel slider) so the
    // GL program's uniform types are unambiguous.
    const uniformGroup = new UniformGroup({
      uExposure: { value: initialEdits.exposure, type: 'f32' },
      uContrast: { value: initialEdits.contrast, type: 'f32' },
      uHighlights: { value: initialEdits.highlights, type: 'f32' },
      uShadows: { value: initialEdits.shadows, type: 'f32' },
      uWhites: { value: initialEdits.whites, type: 'f32' },
      uBlacks: { value: initialEdits.blacks, type: 'f32' },
    })

    const filter = new Filter({
      glProgram,
      resources: {
        developUniforms: uniformGroup,
        uToneCurveLut: lutTexture.source,
      },
    })

    return new DevelopRenderer(app, filter, uniformGroup, lutTexture)
  }

  /** Loads (or replaces) the photo texture and applies the filter/sprite. */
  async loadPhoto(blobUrl: string): Promise<void> {
    const texture = await Texture.from(blobUrl)

    if (this.sprite) {
      this.app.stage.removeChild(this.sprite)
      this.sprite.destroy()
    }

    const sprite = new Sprite(texture)
    sprite.filters = [this.filter]
    this.app.stage.addChild(sprite)
    this.sprite = sprite

    this.fitToPreview(texture.width, texture.height)
  }

  /** Resizes the canvas to fit the photo within PREVIEW_MAX_DIMENSION on the
   * long edge, preserving aspect ratio — live-preview sizing, not full-res. */
  private fitToPreview(sourceWidth: number, sourceHeight: number): void {
    const scale = Math.min(1, PREVIEW_MAX_DIMENSION / Math.max(sourceWidth, sourceHeight))
    const width = Math.max(1, Math.round(sourceWidth * scale))
    const height = Math.max(1, Math.round(sourceHeight * scale))
    this.app.renderer.resize(width, height)
    if (this.sprite) {
      this.sprite.width = width
      this.sprite.height = height
    }
  }

  /** Cheap per-frame update — call on every slider drag tick. Does NOT touch
   * the tone-curve LUT (see updateToneCurve). */
  updateEdits(edits: GlobalEdits): void {
    const u = editsToUniforms(edits)
    const uniforms = this.uniformGroup.uniforms
    uniforms.uExposure = u.uExposure
    uniforms.uContrast = u.uContrast
    uniforms.uHighlights = u.uHighlights
    uniforms.uShadows = u.uShadows
    uniforms.uWhites = u.uWhites
    uniforms.uBlacks = u.uBlacks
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
    this.app.destroy(true, { children: true, texture: true })
  }
}
