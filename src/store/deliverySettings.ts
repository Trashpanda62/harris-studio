// Per-gallery DELIVERY settings — the cockpit-editable knobs that were
// previously hardcoded in the client gallery (C:\dev\harris-gallery\Code.gs +
// gallery.html). Three groups:
//   1. watermark-on-download policy, per download tier (Edited / Full)
//   2. the à-la-carte print price list (paper columns × size rows + framing +
//      bundle-discount footer)
//   3. the watermark-explainer caption shown under the gallery's tab bar
//
// These persist per-session in the session's `.cockpit\session.json` sidecar
// (SessionJson.delivery — see sessionJson.ts) and are ALSO serialized to a
// `Cockpit-Export\delivery.json` blob that travels into Drive alongside the
// baked photos. The gallery's Code.gs reads that blob at render time and
// applies it over its own defaults — so Steve configures everything here in
// the cockpit UI, never in Apps Script. See toDeliveryConfigFile() for the
// exact envelope the gallery consumes, and the gallery repo's
// buildGallery()/deliveryFor_() for the consuming side.

/** "Not applicable" cell marker. Matches the gallery's `class="na"` styling
 * (a dash renders muted, never as a price) — keep this exact glyph so the
 * gallery's `v === '—'` check keeps working. */
export const NA_CELL = '—'

/** Schema version stamped into the exported delivery.json envelope, so the
 * gallery side can evolve the shape without silently misreading an old file. */
export const DELIVERY_SCHEMA_VERSION = 1 as const

/** Watermark-on-download policy. Each download tier independently either
 * points at the WATERMARKED asset (the previews folder, watermarked ~2048px)
 * or the CLEAN asset (edits/full folders, no watermark). */
export interface WatermarkPolicy {
  /** "Edited" (web-size ~2048px) download carries the watermark. Default ON. */
  edited: boolean
  /** "Full resolution" download carries the watermark. Default OFF (clean —
   * the tier clients use for printing). */
  full: boolean
}

/** One size row in the print price list. `p` is aligned 1:1 with
 * PrintList.cols — `p[i]` is the price for paper column `cols[i]`, or NA_CELL
 * where that size isn't offered on that paper. */
export interface PrintRow {
  size: string
  p: string[]
}

/** The à-la-carte print price list — mirrors the gallery's `BRAND.prints`
 * object 1:1 (note / cols / rows / framing / foot) so a serialized copy drops
 * straight into `DATA.brand.prints` and renders unchanged by buildPrices(). */
export interface PrintList {
  note: string
  cols: string[]
  rows: PrintRow[]
  framing: string
  foot: string
}

export interface DeliverySettings {
  watermark: WatermarkPolicy
  prints: PrintList
  /** Watermark-explainer caption under the tab bar (the gallery's `#dlNote`).
   * Plain text — the gallery escapes and renders it verbatim. */
  dlNote: string
}

/** The on-disk `delivery.json` envelope the gallery reads. Identical to
 * DeliverySettings plus a schema version. */
export interface DeliveryConfigFile extends DeliverySettings {
  schemaVersion: typeof DELIVERY_SCHEMA_VERSION
}

/** Factory (not a shared frozen constant) so every caller gets its own
 * mutable deep copy — the print list is edited cell-by-cell in the UI.
 *
 * Values below intentionally MIRROR the gallery's current hardcoded defaults
 * (Code.gs `BRAND.prints`, the watermark policy set 2026-07-07, and the
 * `#dlNote` caption) so a brand-new session opens showing exactly today's
 * live behavior, ready to tweak. */
export function defaultDeliverySettings(): DeliverySettings {
  return {
    watermark: { edited: true, full: false },
    prints: {
      note:
        'Order prints straight from your gallery. Everything is printed in-house on a professional ' +
        '13-inch Epson (up to 13×19, plus any smaller size), on your choice of paper. Pick the ' +
        "photos and sizes you'd like and email me — I'll take care of the rest.",
      cols: ['Standard', 'Premium Photo', 'Watercolor', 'Canvas'],
      rows: [
        { size: '4×6', p: ['$5', '$6', '$12', NA_CELL] },
        { size: '5×7', p: ['$8', '$10', '$16', NA_CELL] },
        { size: '8×10', p: ['$18', '$22', '$35', '$55'] },
        { size: '8×12', p: ['$20', '$25', '$40', '$60'] },
        { size: '11×14', p: ['$32', '$40', '$60', '$90'] },
        { size: '12×18', p: ['$45', '$55', '$85', '$120'] },
        { size: '13×19', p: ['$55', '$65', '$100', '$140'] },
      ],
      framing:
        'Add a frame (all sizes in stock): +$20 up to 5×7 · +$35 for 8×10–8×12 ' +
        '· +$55 for 11×14 · +$75 for 12×18–13×19.',
      foot: 'Prices are per print. Bundle discount: 10% off orders of 5+ prints.',
    },
    dlNote:
      'On-screen previews and the web-size (Edited) download carry a small Harris Photography ' +
      'watermark. The Full-resolution download is clean — no watermark — and is the one to use for printing.',
  }
}

/** Deep-clone so callers never share nested references with the defaults or
 * with each other. Used when loading a sidecar value that may be a partial /
 * legacy shape — normalizeDeliverySettings() is the entry point for that. */
function clone(s: DeliverySettings): DeliverySettings {
  return {
    watermark: { ...s.watermark },
    prints: {
      note: s.prints.note,
      cols: [...s.prints.cols],
      rows: s.prints.rows.map((r) => ({ size: r.size, p: [...r.p] })),
      framing: s.prints.framing,
      foot: s.prints.foot,
    },
    dlNote: s.dlNote,
  }
}

/** Coerce an arbitrary parsed value (a sidecar `delivery` block, which may be
 * absent, partial, or from an older schema) into a complete, internally
 * consistent DeliverySettings — every print row's `p` array padded/truncated
 * to match `cols`. Missing fields fall back to defaults. Pure; never throws. */
export function normalizeDeliverySettings(raw: unknown): DeliverySettings {
  const base = defaultDeliverySettings()
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Partial<DeliverySettings>

  const watermark: WatermarkPolicy = {
    edited: typeof r.watermark?.edited === 'boolean' ? r.watermark.edited : base.watermark.edited,
    full: typeof r.watermark?.full === 'boolean' ? r.watermark.full : base.watermark.full,
  }

  let prints = base.prints
  if (r.prints && Array.isArray(r.prints.cols) && Array.isArray(r.prints.rows)) {
    const cols = r.prints.cols.map((c) => String(c))
    const rows: PrintRow[] = r.prints.rows.map((row) => {
      const p = Array.isArray(row?.p) ? row.p.map((v) => String(v)) : []
      // Keep every row's price array aligned to the column count.
      while (p.length < cols.length) p.push(NA_CELL)
      p.length = cols.length
      return { size: String(row?.size ?? ''), p }
    })
    prints = {
      note: typeof r.prints.note === 'string' ? r.prints.note : base.prints.note,
      cols,
      rows,
      framing: typeof r.prints.framing === 'string' ? r.prints.framing : base.prints.framing,
      foot: typeof r.prints.foot === 'string' ? r.prints.foot : base.prints.foot,
    }
  }

  return clone({
    watermark,
    prints,
    dlNote: typeof r.dlNote === 'string' ? r.dlNote : base.dlNote,
  })
}

// ---- Pure print-list editors -----------------------------------------------
// Each returns a NEW PrintList and preserves the cols/rows[].p alignment
// invariant. The UI calls these on every add/remove so a stray cell can never
// desync from the column count.

export function addColumn(pl: PrintList, name = 'New paper'): PrintList {
  return {
    ...pl,
    cols: [...pl.cols, name],
    rows: pl.rows.map((r) => ({ ...r, p: [...r.p, NA_CELL] })),
  }
}

export function removeColumn(pl: PrintList, colIndex: number): PrintList {
  if (colIndex < 0 || colIndex >= pl.cols.length) return pl
  return {
    ...pl,
    cols: pl.cols.filter((_, i) => i !== colIndex),
    rows: pl.rows.map((r) => ({ ...r, p: r.p.filter((_, i) => i !== colIndex) })),
  }
}

export function renameColumn(pl: PrintList, colIndex: number, name: string): PrintList {
  if (colIndex < 0 || colIndex >= pl.cols.length) return pl
  return { ...pl, cols: pl.cols.map((c, i) => (i === colIndex ? name : c)) }
}

export function addRow(pl: PrintList, size = 'New size'): PrintList {
  return { ...pl, rows: [...pl.rows, { size, p: pl.cols.map(() => NA_CELL) }] }
}

export function removeRow(pl: PrintList, rowIndex: number): PrintList {
  if (rowIndex < 0 || rowIndex >= pl.rows.length) return pl
  return { ...pl, rows: pl.rows.filter((_, i) => i !== rowIndex) }
}

export function renameRow(pl: PrintList, rowIndex: number, size: string): PrintList {
  if (rowIndex < 0 || rowIndex >= pl.rows.length) return pl
  return { ...pl, rows: pl.rows.map((r, i) => (i === rowIndex ? { ...r, size } : r)) }
}

export function setCell(pl: PrintList, rowIndex: number, colIndex: number, value: string): PrintList {
  if (rowIndex < 0 || rowIndex >= pl.rows.length) return pl
  if (colIndex < 0 || colIndex >= pl.cols.length) return pl
  return {
    ...pl,
    rows: pl.rows.map((r, i) =>
      i === rowIndex ? { ...r, p: r.p.map((v, j) => (j === colIndex ? value : v)) } : r,
    ),
  }
}

/** A caption sentence generated from the current watermark toggles — a
 * one-click way to keep the `#dlNote` explainer honest after flipping a
 * toggle. The UI offers this as a "Suggest from toggles" button; Steve can
 * still edit the result freely. */
export function suggestedDlNote(wm: WatermarkPolicy): string {
  if (wm.edited && wm.full) {
    return (
      'Both downloads — web-size (Edited) and Full-resolution — carry a small Harris Photography ' +
      'watermark, matching the on-screen previews.'
    )
  }
  if (!wm.edited && !wm.full) {
    return (
      'Every download — web-size (Edited) and Full-resolution — is clean, with no watermark. ' +
      'On-screen previews may still show a small Harris Photography mark.'
    )
  }
  if (wm.edited && !wm.full) {
    return (
      'On-screen previews and the web-size (Edited) download carry a small Harris Photography ' +
      'watermark. The Full-resolution download is clean — no watermark — and is the one to use for printing.'
    )
  }
  // !edited && full — unusual, but describe it honestly.
  return (
    'The web-size (Edited) download is clean — no watermark. The Full-resolution download carries a ' +
    'small Harris Photography watermark.'
  )
}

/** Serialize settings into the `delivery.json` envelope the gallery reads.
 * Pretty-printed so the file is human-diffable in Drive. */
export function toDeliveryConfigFile(s: DeliverySettings): DeliveryConfigFile {
  const c = clone(s)
  return { schemaVersion: DELIVERY_SCHEMA_VERSION, ...c }
}

export function deliveryJsonString(s: DeliverySettings): string {
  return JSON.stringify(toDeliveryConfigFile(s), null, 2)
}
