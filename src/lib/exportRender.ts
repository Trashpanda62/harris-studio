// S9 export renderer — the DOM/canvas-facing half of the export bake. Splits
// cleanly from exportBake.ts (which holds every stage's PURE pixel math, no
// canvas/DOM dependency, fully unit-testable) so this file is the only place
// that touches a real `<canvas>`/`Image`/`ImageData` — the actual bake-order
// composition (tone -> color/HSL -> detail -> vignette/grain -> crop/rotate
// -> B&W) happens here by calling exportBake.ts's stage functions in the
// FIXED order documented by BAKE_STAGE_ORDER.
//
// Not unit-tested beyond smoke (per the plan's "DO NOT run beyond smoke" —
// jsdom's canvas has no real rasterizer, see this file's callers in
// LocalFsSessionStore for how getContext() failures are surfaced). The
// bake-order CONTRACT itself is unit-tested in exportBake.test.ts against
// the pure stage functions, which this file composes without altering their
// order.

import {
  applyBlackAndWhiteToBuffer,
  applyToneAndColorToBuffer,
  applyDetailStage,
  applyVignetteGrainToBuffer,
  buildLutForEdits,
  bufferToRgba,
  cropRectToPixels,
  drawRotatedFlipped,
  type Canvas2DLike,
  type CanvasLike,
} from './exportBake'
import type { PhotoEdits } from '../store/SessionStore'

/** One fixed pseudo-random grain seed per export bake — export is a one-shot
 * render (unlike the live preview, which keeps one seed for the photo's
 * whole editing session), so a fresh seed here is fine; grain is a texture
 * effect, not something Steve compares export-to-export pixel-for-pixel. */
function exportGrainSeed(): number {
  return Math.random() * 1000
}

/** Decodes `blob` into an `HTMLImageElement`, resolving once it's ready to
 * draw. Rejects on decode failure. */
function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('exportRender: failed to decode source image'))
    }
    img.src = url
  })
}

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('exportRender: 2D canvas context unavailable')
  return { canvas, ctx }
}

/**
 * Bakes `sourceBlob` (the untouched Edits\ JPEG) with `edits` applied in the
 * plan's fixed order, returning the final JPEG as a Blob at the given
 * quality (default 0.92, matching the plan's `convertToBlob` spec).
 *
 * Order (matches BAKE_STAGE_ORDER in exportBake.ts exactly):
 *   1. tone/curve   2. color/HSL   3. detail   4. vignette/grain
 *   5. crop/rotate  6. B&W last
 */
export async function bakePhotoToJpegBlob(sourceBlob: Blob, edits: PhotoEdits, quality = 0.92): Promise<Blob> {
  const img = await loadImage(sourceBlob)
  const sourceWidth = img.naturalWidth
  const sourceHeight = img.naturalHeight

  // Draw the untouched source at full resolution into a plain canvas so we
  // can read its ImageData for the pixel-math stages below.
  const { canvas: sourceCanvas, ctx: sourceCtx } = makeCanvas(sourceWidth, sourceHeight)
  sourceCtx.drawImage(img, 0, 0, sourceWidth, sourceHeight)
  const sourceImageData = sourceCtx.getImageData(0, 0, sourceWidth, sourceHeight)

  // Stages 1-2: tone/curve -> color/HSL, per-pixel, on the full-res buffer.
  const lut = buildLutForEdits(edits.global)
  let rgb = applyToneAndColorToBuffer(sourceImageData.data, edits.global, lut)

  // Stage 3: detail (clarity/texture/sharpen), needs width/height for the
  // blur passes.
  rgb = applyDetailStage(rgb, sourceWidth, sourceHeight, edits.global)

  // Stage 4: vignette/grain, needs width/height for normalized (u,v).
  const grainSeed = exportGrainSeed()
  rgb = applyVignetteGrainToBuffer(rgb, sourceWidth, sourceHeight, edits.global, grainSeed)

  // Write the tone/color/detail/vignette/grain result back into a canvas so
  // stage 5 (crop/rotate) can use drawImage (rotation needs real
  // interpolation, which is impractical to hand-roll in pure pixel math).
  const rgba = bufferToRgba(rgb, sourceImageData.data)
  const bakedImageData = new ImageData(new Uint8ClampedArray(rgba), sourceWidth, sourceHeight)
  sourceCtx.putImageData(bakedImageData, 0, 0)

  // Stage 5: crop/rotate — rotate (+flip) around center into a bounding-box
  // canvas, then crop the normalized rect out of THAT rotated canvas (crop
  // rect is defined in the same normalized 0..1 space pixiRenderer.ts uses,
  // against the rotated frame the user actually sees while cropping).
  const rotated = drawRotatedFlipped(
    sourceCanvas,
    sourceWidth,
    sourceHeight,
    edits.transform,
    (w, h) => makeCanvas(w, h) as unknown as { canvas: CanvasLike; ctx: Canvas2DLike },
  )
  const rotatedCanvas = rotated.canvas as unknown as HTMLCanvasElement
  const rotatedCtx = rotated.ctx as unknown as CanvasRenderingContext2D

  const cropPx = cropRectToPixels(edits.transform.cropRect, rotated.width, rotated.height)
  const croppedImageData = rotatedCtx.getImageData(cropPx.x, cropPx.y, cropPx.w, cropPx.h)

  // Stage 6: B&W, LAST — applied to the final cropped/rotated pixel buffer.
  const finalPixelCount = croppedImageData.data.length / 4
  const finalRgb = new Float64Array(finalPixelCount * 3)
  for (let i = 0; i < finalPixelCount; i++) {
    const base = i * 4
    finalRgb[i * 3] = croppedImageData.data[base] / 255
    finalRgb[i * 3 + 1] = croppedImageData.data[base + 1] / 255
    finalRgb[i * 3 + 2] = croppedImageData.data[base + 2] / 255
  }
  const bwRgb = applyBlackAndWhiteToBuffer(finalRgb, edits.global)
  const finalRgba = bufferToRgba(bwRgb, croppedImageData.data)
  const finalImageData = new ImageData(new Uint8ClampedArray(finalRgba), cropPx.w, cropPx.h)

  const { canvas: outputCanvas, ctx: outputCtx } = makeCanvas(cropPx.w, cropPx.h)
  outputCtx.putImageData(finalImageData, 0, 0)

  // Discard the unused `rotatedCanvas` reference lint-wise — kept only so
  // the intermediate canvas isn't garbage-collected mid-getImageData in
  // engines that eagerly free detached canvases (defensive, cheap).
  void rotatedCanvas

  return new Promise<Blob>((resolve, reject) => {
    outputCanvas.toBlob(
      (blob) => {
        if (blob) resolve(blob)
        else reject(new Error('exportRender: canvas.toBlob produced no blob'))
      },
      'image/jpeg',
      quality,
    )
  })
}
