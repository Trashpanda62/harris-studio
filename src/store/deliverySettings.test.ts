import { describe, expect, it } from 'vitest'
import {
  NA_CELL,
  DELIVERY_SCHEMA_VERSION,
  addColumn,
  addRow,
  defaultDeliverySettings,
  deliveryJsonString,
  normalizeDeliverySettings,
  removeColumn,
  removeRow,
  renameColumn,
  renameRow,
  setCell,
  suggestedDlNote,
  toDeliveryConfigFile,
} from './deliverySettings'

describe('defaultDeliverySettings', () => {
  it('mirrors the gallery defaults: Edited watermarked ON, Full OFF', () => {
    const d = defaultDeliverySettings()
    expect(d.watermark).toEqual({ edited: true, full: false })
  })

  it('every print row is aligned 1:1 with the columns', () => {
    const { prints } = defaultDeliverySettings()
    for (const row of prints.rows) {
      expect(row.p).toHaveLength(prints.cols.length)
    }
  })

  it('returns an independent deep copy each call (no shared references)', () => {
    const a = defaultDeliverySettings()
    const b = defaultDeliverySettings()
    a.prints.rows[0].p[0] = '$999'
    a.prints.cols.push('Metal')
    expect(b.prints.rows[0].p[0]).toBe('$5')
    expect(b.prints.cols).not.toContain('Metal')
  })
})

describe('print-list column editors keep rows aligned', () => {
  it('addColumn appends a header and an NA cell to every row', () => {
    const pl0 = defaultDeliverySettings().prints
    const pl = addColumn(pl0, 'Metal')
    expect(pl.cols).toEqual([...pl0.cols, 'Metal'])
    for (const row of pl.rows) {
      expect(row.p).toHaveLength(pl.cols.length)
      expect(row.p[row.p.length - 1]).toBe(NA_CELL)
    }
    // original untouched
    expect(pl0.cols).not.toContain('Metal')
  })

  it('removeColumn drops the header and the matching cell in every row', () => {
    const pl0 = defaultDeliverySettings().prints
    const canvasIdx = pl0.cols.indexOf('Canvas')
    const pl = removeColumn(pl0, canvasIdx)
    expect(pl.cols).not.toContain('Canvas')
    for (const row of pl.rows) {
      expect(row.p).toHaveLength(pl.cols.length)
    }
    // 8×10 was [$18,$22,$35,$55]; dropping Canvas leaves [$18,$22,$35]
    const r = pl.rows.find((x) => x.size === '8×10')!
    expect(r.p).toEqual(['$18', '$22', '$35'])
  })

  it('removeColumn is a no-op on an out-of-range index', () => {
    const pl0 = defaultDeliverySettings().prints
    expect(removeColumn(pl0, 99)).toEqual(pl0)
    expect(removeColumn(pl0, -1)).toEqual(pl0)
  })

  it('renameColumn changes only the targeted header', () => {
    const pl0 = defaultDeliverySettings().prints
    const pl = renameColumn(pl0, 0, 'Matte')
    expect(pl.cols[0]).toBe('Matte')
    expect(pl.cols.slice(1)).toEqual(pl0.cols.slice(1))
  })
})

describe('print-list row editors', () => {
  it('addRow appends a size whose price array matches the column count', () => {
    const pl0 = defaultDeliverySettings().prints
    const pl = addRow(pl0, '16×20')
    const added = pl.rows[pl.rows.length - 1]
    expect(added.size).toBe('16×20')
    expect(added.p).toHaveLength(pl0.cols.length)
    expect(added.p.every((v) => v === NA_CELL)).toBe(true)
  })

  it('removeRow drops the targeted size', () => {
    const pl0 = defaultDeliverySettings().prints
    const idx = pl0.rows.findIndex((r) => r.size === '4×6')
    const pl = removeRow(pl0, idx)
    expect(pl.rows.some((r) => r.size === '4×6')).toBe(false)
    expect(pl.rows).toHaveLength(pl0.rows.length - 1)
  })

  it('renameRow changes only the targeted size label', () => {
    const pl0 = defaultDeliverySettings().prints
    const pl = renameRow(pl0, 0, '4×6 (glossy)')
    expect(pl.rows[0].size).toBe('4×6 (glossy)')
    expect(pl.rows[0].p).toEqual(pl0.rows[0].p)
  })

  it('setCell updates one cell only, immutably', () => {
    const pl0 = defaultDeliverySettings().prints
    const pl = setCell(pl0, 0, 0, '$7')
    expect(pl.rows[0].p[0]).toBe('$7')
    expect(pl0.rows[0].p[0]).toBe('$5') // original untouched
    expect(pl.rows[1]).toEqual(pl0.rows[1])
  })

  it('setCell is a no-op on out-of-range coordinates', () => {
    const pl0 = defaultDeliverySettings().prints
    expect(setCell(pl0, 99, 0, 'x')).toEqual(pl0)
    expect(setCell(pl0, 0, 99, 'x')).toEqual(pl0)
  })
})

describe('normalizeDeliverySettings', () => {
  it('returns defaults for null/garbage input', () => {
    expect(normalizeDeliverySettings(null)).toEqual(defaultDeliverySettings())
    expect(normalizeDeliverySettings(42)).toEqual(defaultDeliverySettings())
    expect(normalizeDeliverySettings('nope')).toEqual(defaultDeliverySettings())
  })

  it('fills missing watermark fields from defaults', () => {
    const d = normalizeDeliverySettings({ watermark: { edited: false } })
    expect(d.watermark.edited).toBe(false)
    expect(d.watermark.full).toBe(false) // default
  })

  it('pads short price rows and truncates long ones to the column count', () => {
    const d = normalizeDeliverySettings({
      prints: {
        cols: ['A', 'B', 'C'],
        rows: [
          { size: 'short', p: ['$1'] }, // padded to 3
          { size: 'long', p: ['$1', '$2', '$3', '$4', '$5'] }, // truncated to 3
        ],
      },
    })
    expect(d.prints.rows[0].p).toEqual(['$1', NA_CELL, NA_CELL])
    expect(d.prints.rows[1].p).toEqual(['$1', '$2', '$3'])
  })

  it('preserves a valid round-tripped settings object', () => {
    const original = defaultDeliverySettings()
    original.watermark.full = true
    original.dlNote = 'custom caption'
    const round = normalizeDeliverySettings(JSON.parse(JSON.stringify(original)))
    expect(round).toEqual(original)
  })
})

describe('suggestedDlNote', () => {
  it('describes the default policy (Edited watermarked, Full clean)', () => {
    const note = suggestedDlNote({ edited: true, full: false })
    expect(note).toMatch(/Edited/)
    expect(note).toMatch(/no watermark/i)
  })

  it('describes an all-clean policy', () => {
    const note = suggestedDlNote({ edited: false, full: false })
    expect(note).toMatch(/no watermark/i)
  })

  it('describes an all-watermarked policy', () => {
    const note = suggestedDlNote({ edited: true, full: true })
    expect(note).toMatch(/watermark/i)
  })
})

describe('toDeliveryConfigFile / deliveryJsonString', () => {
  it('stamps the schema version and carries all three groups', () => {
    const file = toDeliveryConfigFile(defaultDeliverySettings())
    expect(file.schemaVersion).toBe(DELIVERY_SCHEMA_VERSION)
    expect(file.watermark).toBeDefined()
    expect(file.prints.rows.length).toBeGreaterThan(0)
    expect(typeof file.dlNote).toBe('string')
  })

  it('produces valid, re-parseable JSON that round-trips through normalize', () => {
    const s = defaultDeliverySettings()
    s.prints = addColumn(s.prints, 'Metal')
    const json = deliveryJsonString(s)
    const parsed = JSON.parse(json)
    expect(parsed.schemaVersion).toBe(DELIVERY_SCHEMA_VERSION)
    expect(normalizeDeliverySettings(parsed)).toEqual(s)
  })
})
