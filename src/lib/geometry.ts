// Pure math for the S7 Geometry panel — rotate/straighten + crop. Kept
// entirely separate from the GLSL develop pipeline (developShader.ts /
// colorShader.ts / effectsShader.ts): per the plan's locked decision,
// rotate is a Sprite/Container rotation transform and crop is a rectangle
// applied at render/export time, NEVER shader math. This module holds only
// the pure geometry so it can be unit-tested without PixiJS/WebGL.

/** Straighten/rotate slider range, in degrees. Matches the plan's "-45 to
 * +45 for straighten" core ask. Quick-rotate (90-degree increments) is a
 * separate action (see rotateBy90) that is NOT clamped to this range — it
 * wraps freely through the full circle. */
export const ROTATE_MIN_DEG = -45
export const ROTATE_MAX_DEG = 45

/** Clamp a free-angle straighten value into the slider's supported range. */
export function clampRotationDeg(deg: number): number {
  if (Number.isNaN(deg)) return 0
  return Math.max(ROTATE_MIN_DEG, Math.min(ROTATE_MAX_DEG, deg))
}

/** Quick-rotate by +/-90 degrees, wrapping into (-180, 180]. This is
 * independent of the straighten slider's clamp range — a photo can be
 * quick-rotated 90/180/270 and still have its own +/-45 straighten value
 * layered on top (both are just added before being applied as the sprite's
 * rotation transform). */
export function rotateBy90(currentDeg: number, direction: 1 | -1): number {
  let next = currentDeg + direction * 90
  // Normalize into (-180, 180].
  next = ((next + 180) % 360 + 360) % 360 - 180
  if (next === -180) next = 180
  return next
}

/** Degrees -> radians, for feeding PIXI.Sprite/Container.rotation (which is
 * radians). */
export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180
}

/** A crop rectangle normalized 0..1 against the ORIGINAL image dimensions
 * (not pixel coordinates, not display size) — per the plan, this is what
 * survives independent of preview/export resolution and is what's persisted
 * in edit-state (`transform.cropRect`). x/y = top-left corner. */
export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

/** Full-frame (no-op) crop — the entire image, uncropped. */
export function fullFrameCropRect(): CropRect {
  return { x: 0, y: 0, w: 1, h: 1 }
}

const MIN_CROP_DIMENSION = 0.02 // 2% of the image on either axis, minimum

/** Clamp a crop rect so it: (a) has a minimum sane size on each axis, and
 * (b) stays fully inside the 0..1 normalized frame (never negative origin,
 * never extends past the far edge). Order matters — size is clamped first,
 * then the origin is clamped against the (already-sized) rect so the result
 * is always a valid rect fully inside [0,1]x[0,1]. */
export function clampCropRect(rect: CropRect): CropRect {
  const w = Math.max(MIN_CROP_DIMENSION, Math.min(1, rect.w))
  const h = Math.max(MIN_CROP_DIMENSION, Math.min(1, rect.h))
  const x = Math.max(0, Math.min(1 - w, rect.x))
  const y = Math.max(0, Math.min(1 - h, rect.y))
  return { x, y, w, h }
}

/** Named aspect-ratio presets for the crop panel. `null` ratio = "Free"
 * (no aspect lock; drag handles resize width/height independently). Ratio
 * is width/height. */
export interface CropRatioPreset {
  label: string
  ratio: number | null
}

export const CROP_RATIO_PRESETS: CropRatioPreset[] = [
  { label: 'Free', ratio: null },
  { label: '1:1', ratio: 1 },
  { label: '4:5', ratio: 4 / 5 },
  { label: '16:9', ratio: 16 / 9 },
]

/**
 * Given a target width/height aspect ratio (relative to the image's own
 * pixel aspect ratio `imageAspect` = imageWidth/imageHeight), produce the
 * largest centered crop rect (normalized 0..1) matching that ratio.
 *
 * `ratio` is the desired crop's width/height (e.g. 1 for square, 16/9 for
 * widescreen) expressed in the same "real-world" units regardless of the
 * source image's own pixel aspect ratio — so applying "1:1" to a 3:2 photo
 * crops down on the wider axis, not the taller one.
 */
export function centeredCropForRatio(ratio: number, imageAspect: number): CropRect {
  if (!(ratio > 0) || !(imageAspect > 0)) return fullFrameCropRect()

  // Convert the desired real-world ratio into normalized (0..1 image-space)
  // width/height. imageAspect = imgW/imgH (pixels). A crop of real-world
  // ratio R has pixel dimensions (cw, ch) with cw/ch = R. In normalized
  // image-space, nw = cw/imgW, nh = ch/imgH => nw/nh = R * (imgH/imgW) =
  // R / imageAspect.
  const normalizedRatio = ratio / imageAspect

  let w: number
  let h: number
  if (normalizedRatio >= 1) {
    // Crop is normalized-wider than tall: width is the limiting (full 1),
    // scale height down.
    w = 1
    h = 1 / normalizedRatio
    if (h > 1) {
      // Guard: shouldn't happen given the branch, but keep it safe.
      h = 1
      w = normalizedRatio
    }
  } else {
    h = 1
    w = normalizedRatio
  }

  const x = (1 - w) / 2
  const y = (1 - h) / 2
  return clampCropRect({ x, y, w, h })
}

export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

/**
 * Resize a crop rect by dragging one handle to a new normalized (u,v)
 * point, optionally locking to `aspectRatio` (width/height, in the same
 * normalized-image-space sense as centeredCropForRatio's output — i.e.
 * pass `rect.w/rect.h`-compatible ratios, not the real-world ratio,
 * whenever a preset lock is active pass the ALREADY-normalized ratio of
 * the currently-locked rect so dragging preserves it exactly).
 *
 * The opposite corner/edge is held fixed as the anchor; the dragged
 * handle's point becomes the new free corner, then the result is clamped
 * (min size + in-bounds) and, if locked, corrected back onto the ratio by
 * shrinking whichever axis overshoots.
 */
export function resizeCropRect(
  rect: CropRect,
  handle: CropHandle,
  u: number,
  v: number,
  aspectRatio: number | null,
): CropRect {
  // Determine the fixed anchor point (opposite side/corner from the handle)
  // in the rect's own coordinate space.
  const left = rect.x
  const right = rect.x + rect.w
  const top = rect.y
  const bottom = rect.y + rect.h

  let anchorX: number
  let anchorY: number
  let freeX: number
  let freeY: number

  switch (handle) {
    case 'nw':
      anchorX = right
      anchorY = bottom
      freeX = u
      freeY = v
      break
    case 'n':
      anchorX = left // unused axis; width doesn't change
      anchorY = bottom
      freeX = right
      freeY = v
      break
    case 'ne':
      anchorX = left
      anchorY = bottom
      freeX = u
      freeY = v
      break
    case 'e':
      anchorX = left
      anchorY = top // unused axis; height doesn't change
      freeX = u
      freeY = bottom
      break
    case 'se':
      anchorX = left
      anchorY = top
      freeX = u
      freeY = v
      break
    case 's':
      anchorX = left
      anchorY = top
      freeX = right
      freeY = v
      break
    case 'sw':
      anchorX = right
      anchorY = top
      freeX = u
      freeY = v
      break
    case 'w':
      anchorX = right
      anchorY = top
      freeX = u
      freeY = bottom
      break
  }

  let x = Math.min(anchorX, freeX)
  let w = Math.abs(freeX - anchorX)
  let y = Math.min(anchorY, freeY)
  let h = Math.abs(freeY - anchorY)

  if (aspectRatio && aspectRatio > 0) {
    // Re-derive whichever dimension isn't primarily controlled by this
    // handle so the ratio holds exactly, anchored at the same fixed corner.
    if (handle === 'n' || handle === 's') {
      w = h * aspectRatio
      // Symmetric around the ORIGINAL rect's horizontal center for n/s edges
      // (dragging a top/bottom edge grows/shrinks width evenly on both
      // sides, matching the standard crop-tool convention).
      x = rect.x + (rect.w - w) / 2
    } else if (handle === 'e' || handle === 'w') {
      h = w / aspectRatio
      y = rect.y + (rect.h - h) / 2
    } else {
      // Corner handles: keep the larger implied dimension driving, recompute
      // the other from the ratio, anchored at the fixed corner.
      const impliedHFromW = w / aspectRatio
      const impliedWFromH = h * aspectRatio
      if (impliedHFromW >= h) {
        h = impliedHFromW
      } else {
        w = impliedWFromH
      }
      x = anchorX <= freeX ? anchorX : anchorX - w
      y = anchorY <= freeY ? anchorY : anchorY - h
    }

    // The ratio-derived w/h above can exceed the 0..1 frame (e.g. dragging
    // an edge handle far out grows the OTHER axis past the boundary).
    // clampCropRect alone would clamp w/h independently and silently break
    // the locked ratio, so shrink both dimensions proportionally first if
    // either overflows, keeping the exact aspect ratio intact.
    const maxScale = Math.min(1, w > 0 ? 1 / w : 1, h > 0 ? 1 / h : 1)
    if (maxScale < 1) {
      const centerX = x + w / 2
      const centerY = y + h / 2
      w *= maxScale
      h *= maxScale
      x = centerX - w / 2
      y = centerY - h / 2
    }
  }

  return clampCropRect({ x, y, w, h })
}

/**
 * Move (translate) a crop rect by a normalized (du, dv) delta — used when
 * dragging inside the rectangle rather than on a handle. Clamped so the
 * rect never moves outside the 0..1 frame (size is preserved exactly).
 */
export function moveCropRect(rect: CropRect, du: number, dv: number): CropRect {
  return clampCropRect({ x: rect.x + du, y: rect.y + dv, w: rect.w, h: rect.h })
}
