// SessionStore — the ONE data-access seam for Harris Studio.
//
// No UI component and no other module should ever touch FileSystemHandle /
// IndexedDB / File System Access API directly. Everything goes through an
// implementation of this interface (S1: LocalFsSessionStore; a future hosted
// multi-tenant version swaps the implementation, not the callers).
//
// S1 scope: connect/list/get/edit. S2 adds reorder, add-photos,
// soft-delete/restore/emptyTrash, rescan. S3 (this file, current) adds
// copyPhoto/removeMovedPhoto (move between sessions, as two separately
// confirmed steps — see their doc comments). Later slices add
// exportPhoto/exportSession, listPresets/savePreset, etc. Do not build those
// yet — this file just shapes the seam so it's obviously extensible without
// a breaking change later.

import type { CurvePoint } from '../lib/toneCurve'
import type { Preset } from './presets'
import type { DeliverySettings } from './deliverySettings'

export interface SessionSummary {
  name: string
  photoCount: number
  coverThumbUrl: string | null
  lastModified: string | null
}

export interface SessionDetail {
  name: string
  photoOrder: string[]
  /** Soft-deleted photos, in the same relative order they held in
   * photoOrder before deletion (S2 trash view). */
  trashedPhotoOrder: string[]
}

export interface RescanResult {
  /** Filenames found on disk that weren't yet in photoOrder — appended. */
  added: string[]
  /** Filenames still in photoOrder/sidecar but no longer found on disk —
   * flagged, not removed (S2 never auto-drops sidecar history). */
  missing: string[]
}

/** One 8-band HSL band's hue/saturation/luminance adjustment, all -100..100.
 * See src/lib/hslBands.ts for the hue-distance-weighting math and
 * src/lib/colorShader.ts for the shader-side application. */
export interface HslBandAdjustment {
  hue: number
  saturation: number
  luminance: number
}

/** Split-tone: shadow/highlight hue (0..360deg) + sat (0..100) + a balance
 * slider (-100..100) shifting the shadow/highlight luminance crossover. */
export interface SplitToneSettings {
  shadowHue: number
  shadowSat: number
  highlightHue: number
  highlightSat: number
  balance: number
}

/** S6 Effects panel: vignette (radial falloff multiplier). See
 * src/lib/vignette.ts for the pure falloff math and src/lib/effectsShader.ts
 * for the GLSL that mirrors it exactly. */
export interface VignetteSettings {
  /** -100..100. Negative darkens toward edges (classic vignette), positive
   * brightens toward edges. */
  amount: number
  /** 0..100. Normalized radius (as % of the corner distance) at which
   * falloff begins — below this radius the multiplier is exactly 1.0. */
  midpoint: number
  /** 0..100. How gradually falloff ramps from midpoint to the corner; 0 =
   * hard edge, 100 = softest/most gradual. */
  feather: number
  /** 0..100. 0 = elliptical (follows the image's aspect ratio), 100 =
   * perfectly circular falloff. */
  roundness: number
}

/** S6 Effects panel: procedural hash-noise grain (no texture asset). See
 * src/lib/noise.ts for the pure hash math and src/lib/effectsShader.ts for
 * the GLSL that mirrors it exactly. */
export interface GrainSettings {
  /** 0..100. Overall grain strength; 0 = no grain (shader no-ops). */
  amount: number
  /** 1..100. Larger = coarser/bigger grain clumps (coordinate-space
   * downscale before hashing). */
  size: number
  /** 0..100. Blends between a soft/low-contrast grain (low) and a
   * harsh/high-contrast film-like grain (high). */
  roughness: number
}

/** S6 Effects panel: sharpen (fine unsharp-mask). See
 * src/lib/claritySharpenFilter.ts for the 2-pass blur+composite technique. */
export interface SharpenSettings {
  /** 0..100. Overall sharpen strength; 0 = no sharpening (filter skips this
   * tier entirely). */
  amount: number
  /** 0..100. Maps to the blur pass's kernel size — larger radius affects a
   * wider neighborhood per pixel (see sharpenBlurStrength in
   * claritySharpenFilter.ts). */
  radius: number
  /** 0..100. Reshapes how much subtle (vs strong-edge) detail participates;
   * 0 = only strong edges sharpen, 100 = even faint texture sharpens. */
  detail: number
}

/**
 * Global develop-panel edit state for one photo. S4 introduced the `global`
 * nesting (matching the plan's `global.exposure...toneCurve` schema
 * language) and implemented the Light-panel controls in a GLSL shader (see
 * src/lib/pixiRenderer.ts). S5 implemented the Color panel for real (see
 * src/lib/colorShader.ts) — temp/tint/vibrance/saturation/8-band HSL/
 * split-tone/B&W are real fields with shader logic. S6 (this slice)
 * implements the Effects panel for real: vignette + grain are cheap
 * single-pass shader additions (see src/lib/effectsShader.ts), while
 * clarity/texture/sharpen are a genuine 2-pass blur+composite filter (see
 * src/lib/claritySharpenFilter.ts), kept as its own filter-chain step rather
 * than folded into this single-pass shader. Reserved keys for S7 remain
 * type-only until that slice.
 */
export interface GlobalEdits {
  // --- S4: Light panel ---
  /** -100..100. Multiplicative exposure gain — see pixiRenderer.ts uExposure doc. */
  exposure: number
  /** -100..100. Contrast pivoted around mid-gray — see uContrast doc. */
  contrast: number
  /** -100..100. Luminance-weighted highlight recovery/boost — see uHighlights doc. */
  highlights: number
  /** -100..100. Luminance-weighted shadow lift/crush — see uShadows doc. */
  shadows: number
  /** -100..100. White-point remap — see uWhites doc. */
  whites: number
  /** -100..100. Black-point remap — see uBlacks doc. */
  blacks: number
  /** Tone-curve control points, [x,y] in 0..255, sorted by x. Identity =
   * straight line from (0,0) to (255,255). Regenerated into a 256-entry LUT
   * (src/lib/toneCurve.ts) on point-release, not every drag frame. */
  toneCurve: CurvePoint[]

  // --- S5: Color panel (implemented in the shader this slice) ---
  /** -100..100. Channel bias applied pre-saturation — see colorShader.ts uTemp doc. */
  temp: number
  /** -100..100. Channel bias applied pre-saturation — see colorShader.ts uTint doc. */
  tint: number
  /** -100..100. Saturation boost weighted inversely by existing saturation +
   * skin-tone hue protection — see colorShader.ts uVibrance doc. */
  vibrance: number
  /** -100..100. Uniform HSL saturation scale — see colorShader.ts uSaturation doc. */
  saturation: number
  /** 8-band HSL adjustments, keyed by band name (see HSL_BAND_NAMES in
   * hslBands.ts: red/orange/yellow/green/aqua/blue/purple/magenta). */
  hsl: Record<string, HslBandAdjustment>
  splitTone: SplitToneSettings
  /** Final desaturation step (last in the Color-panel pipeline, before
   * grain/vignette in the eventual full export order). */
  blackAndWhite: boolean
  /** Channel-mix weights used for the B&W grayscale conversion when
   * blackAndWhite is true. Default ~Rec.709-ish (0.3/0.59/0.11) rather than
   * an even 1/3 split, so the default B&W look matches perceptual luminance. */
  bwMix: { r: number; g: number; b: number }

  // --- S6: Effects panel (implemented this slice) ---
  /** -100..100. Broad-radius local-contrast push via the 2-pass
   * blur+composite unsharp-mask technique — see claritySharpenFilter.ts.
   * Negative softens local contrast, positive punches it up. */
  clarity: number
  /** -100..100. Medium-radius local-contrast push, same technique as
   * clarity but a finer blur radius (skin/fabric-scale detail). */
  texture: number
  /** Radial vignette (amount/midpoint/feather/roundness) — cheap
   * single-pass shader addition, see effectsShader.ts. */
  vignette: VignetteSettings
  /** Procedural hash-noise grain (amount/size/roughness), no texture asset
   * — cheap single-pass shader addition, see effectsShader.ts. */
  grain: GrainSettings
  /** Fine unsharp-mask sharpening (amount/radius/detail) — the smallest
   * blur-radius tier of the 2-pass clarity/texture/sharpen filter, see
   * claritySharpenFilter.ts. */
  sharpen: SharpenSettings

  // S7 Geometry lives in the sibling `transform` block below, NOT here —
  // rotate/crop are a Sprite/Container transform applied outside the GLSL
  // develop pipeline, so they were deliberately kept off GlobalEdits (the
  // shader-uniform-mirroring block) rather than reserved fields on it.
}

/** S7 Geometry: crop/rotate, applied as a Sprite/Container transform — NOT
 * shader math (see src/lib/pixiRenderer.ts + src/lib/geometry.ts for the
 * pure math this mirrors). Kept as its own top-level `PhotoEdits.transform`
 * block, sibling to `global`, since it's a different kind of edit entirely
 * (geometry, not color/tone) and the plan's locked schema calls it out as
 * `transform: {cropRect, rotationDeg, flipH?, flipV?, aspectLock}`. */
export interface TransformEdits {
  /** Crop rectangle normalized 0..1 against the ORIGINAL image dimensions
   * (not pixel coords, not display size) — see CropRect in geometry.ts.
   * Full-frame (uncropped) = {x:0,y:0,w:1,h:1}. */
  cropRect: { x: number; y: number; w: number; h: number }
  /** Free-angle straighten, in degrees, clamped to
   * [ROTATE_MIN_DEG, ROTATE_MAX_DEG] (see geometry.ts) plus any 90-degree
   * quick-rotate increments already folded in by rotateBy90(). Applied as
   * the sprite/container's rotation transform, never shader math. */
  rotationDeg: number
  /** Horizontal flip. Optional/simple stub per the plan (rotate+crop are
   * the two core asks) — a plain boolean toggle, sprite.scale.x sign flip. */
  flipH?: boolean
  /** Vertical flip — sprite.scale.y sign flip. */
  flipV?: boolean
  /** Name of the currently-locked crop ratio preset (see CROP_RATIO_PRESETS
   * in geometry.ts), or null when unlocked ("Free" — independent
   * width/height handle dragging). */
  aspectLock: string | null
}

/** Top-level shape of a photo's persisted edit-state: the `global`
 * develop-panel block (S4-S6) plus the `transform` Geometry block (S7).
 * Later slices (presets, local adjustments) add sibling keys here
 * additively. */
export interface PhotoEdits {
  global: GlobalEdits
  transform: TransformEdits
}

export interface SessionStore {
  /** Reopen a previously-granted directory handle from IndexedDB (if any) and
   * check its permission state. Never prompts — safe to call on page load. */
  init(): Promise<{ connected: boolean }>

  /** Show the directory picker (user-gesture only) and, on grant, persist the
   * handle to IndexedDB. Returns whether access was granted. */
  requestAccess(): Promise<boolean>

  /** List immediate child session folders under the granted root. */
  listSessions(): Promise<SessionSummary[]>

  /** Open one session's Edits\ folder, reconcile against its .cockpit/session.json
   * sidecar (creating the sidecar if absent), and return the reconciled photo order. */
  getSession(name: string): Promise<SessionDetail>

  /** Object URL for displaying one photo from a session's Edits\ folder. */
  getPhotoBlobUrl(sessionName: string, filename: string): Promise<string>

  /** Current edit values for one photo, defaulting to DEFAULT_EDITS (identity —
   * all Light-panel sliders at 0, tone curve = identity line). */
  getEdits(sessionName: string, filename: string): Promise<PhotoEdits>

  /** Persist edit values for one photo (read-modify-write the whole sidecar).
   * Callers should debounce rapid-fire calls (e.g. slider drags) themselves,
   * though an implementation may also debounce internally.
   *
   * `appliedPresetName` (S8, optional): when provided, also sets the
   * photo's sidecar `appliedPresetName` label (see PhotoEntry in
   * sessionJson.ts) — purely a UI label for "which preset was last
   * clicked-to-apply here," never a live binding. Pass `null` to explicitly
   * clear the label (not currently done by any caller, but supported);
   * omit the argument entirely to leave the existing label untouched (the
   * common case — every plain slider-drag save must NOT clear a
   * previously-applied preset's label). */
  saveEdits(
    sessionName: string,
    filename: string,
    edits: PhotoEdits,
    appliedPresetName?: string | null,
  ): Promise<void>

  /** S8: the photo's current `appliedPresetName` label (see PhotoEntry doc),
   * or null if none has ever been applied. Label only — never re-applies
   * the preset's values. */
  getAppliedPresetName(sessionName: string, filename: string): Promise<string | null>

  /** Persist a new photo display order (drag-reorder). Only reorders —
   * never adds/removes entries. Throws if newOrder isn't a permutation of
   * the current non-trashed photoOrder. */
  reorderPhotos(sessionName: string, newOrder: string[]): Promise<void>

  /** Show the multi-file picker (user gesture), copy each selected file's
   * bytes into the session's Edits\ folder, and append the new filenames to
   * photoOrder. Returns the filenames actually added (empty if cancelled). */
  addPhotos(sessionName: string): Promise<string[]>

  /** Soft-delete: flags photos[filename].deleted = true. File on disk is
   * untouched. Moves the entry out of the active view into the trash view. */
  deletePhoto(sessionName: string, filename: string): Promise<void>

  /** Reverse of deletePhoto — clears the deleted flag. */
  restorePhoto(sessionName: string, filename: string): Promise<void>

  /** Permanently removes every soft-deleted photo: real removeEntry() on
   * each file plus dropping it from the sidecar. Irreversible — callers must
   * confirm with the user before calling this. */
  emptyTrash(sessionName: string): Promise<void>

  /** Diff the Edits\ directory listing against the sidecar's photoOrder:
   * append any on-disk files not yet known (persisted), and report (without
   * removing) any known files no longer found on disk. */
  rescan(sessionName: string): Promise<RescanResult>

  /** S3 copy primitive (also the first half of "move"): read the source
   * photo's bytes from sourceSession's Edits\, write a copy into
   * destSession's Edits\, copy its edit-state (and any preset reference)
   * into destSession's sidecar photos map, and append the filename to
   * destSession's photoOrder. The source session's photoOrder/sidecar/file
   * are left completely untouched — copy stops there. If a file with the
   * same filename already exists in the destination, it is disambiguated
   * with a numeric suffix so nothing is silently overwritten. Returns the
   * filename actually written in the destination. */
  copyPhoto(sourceSession: string, filename: string, destSession: string): Promise<string>

  /** S3 second half of "move" — a SEPARATE, explicitly-confirmed step. Only
   * call this after the UI has confirmed the copy landed in the destination
   * (e.g. after a successful copyPhoto() and a distinct user confirmation).
   * Removes the filename from sourceSession's photoOrder/sidecar and does a
   * real removeEntry() on the source file — irreversible, like emptyTrash. */
  removeMovedPhoto(sourceSession: string, filename: string): Promise<void>

  /** S8: built-in starter-pack presets (hardcoded, BUILTIN_PRESETS in
   * presets.ts) merged with any user-saved custom presets read from the
   * vault-wide `.cockpit/presets.json` — a SIBLING of the session folders at
   * the root of the granted Sessions\ directory handle, not inside any one
   * session. Built-ins always come first, in BUILTIN_PRESETS order;
   * customs follow in the order they were saved. */
  listPresets(): Promise<Preset[]>

  /** S8: append a new custom preset (`{id, name, isBuiltIn:false, edits}`)
   * to the vault-wide `.cockpit/presets.json`, creating the file/folder if
   * absent. Never mutates/overwrites an existing preset — always a new
   * entry (id derived from the name; disambiguated if it collides). Returns
   * the saved preset (with its final id). */
  savePreset(name: string, edits: Partial<GlobalEdits>): Promise<Preset>

  /** S9: bakes ONE photo's current edit-state (fixed order: tone/curve ->
   * color/HSL -> detail -> vignette/grain -> crop/rotate -> B&W last, see
   * src/lib/exportBake.ts) from its SOURCE bytes in Edits\ (untouched —
   * never overwritten) into a baked JPEG (quality 0.92), and writes it to
   * `<Session>\Cockpit-Export\<NN>_<originalFilename>` (created if absent),
   * where NN is the photo's 1-based position in the CURRENT active (non
   * -deleted) photoOrder, zero-padded (see src/lib/exportFilename.ts).
   * Creating the folder and disambiguating are the store's job; callers just
   * get back the JPEG Blob that was written. Throws if filename isn't found
   * in the session's active photoOrder. */
  exportPhoto(sessionName: string, filename: string): Promise<Blob>

  /** S9: loops exportPhoto over the session's active (non-deleted)
   * photoOrder, writing every baked JPEG into `Cockpit-Export\`. Soft
   * -deleted photos are skipped entirely (never exported, matching every
   * other read path's active/trash split). `onProgress`, if provided, is
   * called after each photo finishes (1-based `done` out of `total`) so
   * callers can render a "Exporting N/total…" indicator. Also (re)writes the
   * session's `Cockpit-Export\delivery.json` from its saved delivery settings
   * so the gallery config always travels with a fresh export. */
  exportSession(sessionName: string, onProgress?: (done: number, total: number) => void): Promise<void>

  /** Per-gallery DELIVERY settings for a session (watermark-per-tier policy,
   * print price list, watermark-explainer caption). Reads the session
   * sidecar's `delivery` block, normalized against defaults — returns a full
   * settings object (the gallery's current defaults) even for a session that
   * has never been configured. */
  getDeliverySettings(sessionName: string): Promise<DeliverySettings>

  /** Persist DELIVERY settings into the session sidecar's `delivery` block
   * (read-modify-write, never touches photoOrder/photos), then write the
   * `Cockpit-Export\delivery.json` blob the gallery consumes and return its
   * pretty-printed JSON (for a UI preview / copy). One save = both the
   * durable sidecar record AND the ready-to-upload file. */
  saveDeliverySettings(sessionName: string, settings: DeliverySettings): Promise<string>
}
