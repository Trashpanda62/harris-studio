// S9 export filename generation — pure, unit-testable. Produces the
// numeric-prefix convention already used by the existing `10 Best\` folder
// (e.g. `01_IMG_6914.jpg`), derived from a photo's position in `photoOrder`
// so ordering survives into Drive, matching the plan's B3-resolved
// export-target decision (see LocalFsSessionStore.exportSession's doc
// comment for the full folder-target rationale).

/** Zero-padding width for the numeric prefix — 2 digits (01, 02, ..., 99)
 * matches the existing `10 Best\01_IMG_...` convention exactly for typical
 * session sizes; sessions with >99 photos still work (the prefix just grows
 * past 2 digits for indices >= 100, e.g. `100_IMG_...`), never truncating or
 * colliding. */
const MIN_PREFIX_WIDTH = 2

/** Builds the `NN_originalFilename` export filename for a photo at
 * `index` (0-based position within the exported set — NOT necessarily the
 * same as its raw index in a photoOrder array that still contains
 * soft-deleted entries; callers should pass the index within the FILTERED,
 * export-eligible list so numbering has no gaps). `total` sets the
 * zero-padding width (e.g. a 12-photo session pads to 2 digits; a 150-photo
 * session pads to 3), defaulting to MIN_PREFIX_WIDTH when omitted/too small.
 */
export function exportFilenameForIndex(index: number, filename: string, total: number): string {
  const width = Math.max(MIN_PREFIX_WIDTH, String(Math.max(1, total)).length)
  const prefix = String(index + 1).padStart(width, '0')
  return `${prefix}_${filename}`
}

/** Builds the full ordered list of export filenames for a photoOrder array,
 * matching each entry's position 1:1 (index i -> exportFilenameForIndex(i,
 * photoOrder[i], photoOrder.length)). Pure — no I/O, no soft-delete
 * filtering (callers pass an already-filtered, export-eligible list so the
 * numbering has no gaps for skipped/deleted photos). Guaranteed
 * collision-free: every entry gets a UNIQUE numeric prefix (its 1-based
 * position), so even if two source filenames were somehow identical the
 * exported names would still differ. */
export function exportFilenamesForOrder(photoOrder: string[]): string[] {
  return photoOrder.map((filename, index) => exportFilenameForIndex(index, filename, photoOrder.length))
}
