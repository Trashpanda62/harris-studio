import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { sessionStore } from '../store/storeInstance'
import {
  type DeliverySettings as Settings,
  addColumn,
  addRow,
  defaultDeliverySettings,
  removeColumn,
  removeRow,
  renameColumn,
  renameRow,
  setCell,
  suggestedDlNote,
} from '../store/deliverySettings'

// Per-gallery "Gallery delivery settings" surface. Configures — per session —
// what the client gallery (harris-gallery/Code.gs + gallery.html) previously
// hardcoded: (1) watermark-on-download policy per tier, (2) the à-la-carte
// print price list, (3) the watermark-explainer caption under the tab bar.
//
// Save persists to the session sidecar AND writes Cockpit-Export\delivery.json
// (see LocalFsSessionStore.saveDeliverySettings) — the file Steve drags into
// Drive so the gallery reads it at render time. No Apps Script editing.

const card: React.CSSProperties = {
  border: '1px solid #ccc',
  borderRadius: 6,
  padding: 16,
  marginBottom: 20,
  background: '#fff',
}
const label: React.CSSProperties = { display: 'block', fontWeight: 600, marginBottom: 6 }
const help: React.CSSProperties = { color: '#666', fontSize: 13, margin: '0 0 12px' }
const textarea: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
  fontSize: 14,
  padding: 8,
  border: '1px solid #ccc',
  borderRadius: 4,
  resize: 'vertical',
}
const xBtn: React.CSSProperties = {
  border: '1px solid #ccc',
  background: '#f7f7f8',
  borderRadius: 4,
  cursor: 'pointer',
  lineHeight: 1,
  padding: '2px 7px',
  color: '#c0392b',
}

export function DeliverySettings() {
  const { name } = useParams<{ name: string }>()
  const sessionName = name ? decodeURIComponent(name) : ''
  const [settings, setSettings] = useState<Settings | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)
  const [showJson, setShowJson] = useState(false)

  const load = useCallback(async () => {
    if (!sessionName) return
    setLoading(true)
    setError(null)
    try {
      setSettings(await sessionStore.getDeliverySettings(sessionName))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [sessionName])

  useEffect(() => {
    void load()
  }, [load])

  // Any edit marks the form dirty (clears the "saved ✓" note).
  const patch = (next: Settings) => {
    setSettings(next)
    setSavedMsg(null)
  }
  const patchPrints = (prints: Settings['prints']) => settings && patch({ ...settings, prints })

  const handleSave = async () => {
    if (!settings) return
    setSaving(true)
    setError(null)
    try {
      await sessionStore.saveDeliverySettings(sessionName, settings)
      setSavedMsg('Saved ✓ — wrote Cockpit-Export\\delivery.json. Drag Cockpit-Export\\ into the Drive session, then redeploy/flush the gallery cache.')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleReset = () => {
    if (!window.confirm('Reset all delivery settings for this session back to the gallery defaults?')) return
    patch(defaultDeliverySettings())
  }

  return (
    <div style={{ padding: 24, maxWidth: 900 }}>
      <p style={{ display: 'flex', gap: 12 }}>
        <Link to={`/session/${encodeURIComponent(sessionName)}`}>&larr; {sessionName || 'Session'}</Link>
        <Link to="/">Home</Link>
      </p>
      <h1 style={{ marginBottom: 4 }}>Gallery delivery settings</h1>
      <p style={help}>
        Configures what the client gallery shows for <strong>{sessionName}</strong>. Saving writes{' '}
        <code>Cockpit-Export\delivery.json</code> — drag <code>Cockpit-Export\</code> into this session's Drive
        folder (same as the photos), then redeploy or flush the gallery cache to apply.
      </p>

      {error && <p style={{ color: '#c0392b' }}>{error}</p>}
      {!settings ? (
        loading ? <p>Loading settings…</p> : null
      ) : (
        <>
          {/* GROUP 1 — watermark on download, per tier */}
          <section style={card}>
            <h2 style={{ fontSize: 18, marginTop: 0 }}>1 · Watermark on download</h2>
            <p style={help}>
              Each download tier points at either the <strong>watermarked</strong> file (previews folder) or the{' '}
              <strong>clean</strong> file (edits/full folders). On-screen previews are always watermarked.
            </p>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <input
                type="checkbox"
                checked={settings.watermark.edited}
                onChange={(e) =>
                  patch({ ...settings, watermark: { ...settings.watermark, edited: e.target.checked } })
                }
              />
              <span>
                <strong>Edited</strong> (web-size ~2048px) download is watermarked
              </span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                checked={settings.watermark.full}
                onChange={(e) =>
                  patch({ ...settings, watermark: { ...settings.watermark, full: e.target.checked } })
                }
              />
              <span>
                <strong>Full resolution</strong> download is watermarked
              </span>
            </label>
          </section>

          {/* GROUP 2 — print price list */}
          <section style={card}>
            <h2 style={{ fontSize: 18, marginTop: 0 }}>2 · Print price list</h2>
            <p style={help}>
              The à-la-carte prints table shown in the gallery's Prints modal. Edit paper columns, size rows,
              per-cell prices, framing add-ons, and the bundle-discount footer. Use <code>—</code> for a size
              not offered on a paper.
            </p>

            <label style={label}>Intro note</label>
            <textarea
              style={{ ...textarea, minHeight: 64, marginBottom: 16 }}
              value={settings.prints.note}
              onChange={(e) => patchPrints({ ...settings.prints, note: e.target.value })}
            />

            <div style={{ overflowX: 'auto', marginBottom: 12 }}>
              <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 520 }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left', padding: 4, minWidth: 90 }}>Size</th>
                    {settings.prints.cols.map((col, ci) => (
                      <th key={ci} style={{ padding: 4 }}>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                          <input
                            value={col}
                            onChange={(e) => patchPrints(renameColumn(settings.prints, ci, e.target.value))}
                            aria-label={`Paper column ${ci + 1} name`}
                            style={{ width: 100, fontSize: 13, padding: 4 }}
                          />
                          <button
                            type="button"
                            style={xBtn}
                            title="Remove this paper column"
                            onClick={() => patchPrints(removeColumn(settings.prints, ci))}
                          >
                            ×
                          </button>
                        </div>
                      </th>
                    ))}
                    <th style={{ padding: 4 }}>
                      <button type="button" onClick={() => patchPrints(addColumn(settings.prints))}>
                        + Paper
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {settings.prints.rows.map((row, ri) => (
                    <tr key={ri}>
                      <td style={{ padding: 4 }}>
                        <input
                          value={row.size}
                          onChange={(e) => patchPrints(renameRow(settings.prints, ri, e.target.value))}
                          aria-label={`Size row ${ri + 1} label`}
                          style={{ width: 84, fontSize: 13, padding: 4 }}
                        />
                      </td>
                      {row.p.map((cell, ci) => (
                        <td key={ci} style={{ padding: 4 }}>
                          <input
                            value={cell}
                            onChange={(e) => patchPrints(setCell(settings.prints, ri, ci, e.target.value))}
                            aria-label={`${row.size} on ${settings.prints.cols[ci]} price`}
                            style={{ width: 72, fontSize: 13, padding: 4, textAlign: 'center' }}
                          />
                        </td>
                      ))}
                      <td style={{ padding: 4 }}>
                        <button
                          type="button"
                          style={xBtn}
                          title="Remove this size row"
                          onClick={() => patchPrints(removeRow(settings.prints, ri))}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button type="button" onClick={() => patchPrints(addRow(settings.prints))} style={{ marginBottom: 16 }}>
              + Size row
            </button>

            <label style={label}>Framing add-ons</label>
            <textarea
              style={{ ...textarea, minHeight: 52, marginBottom: 16 }}
              value={settings.prints.framing}
              onChange={(e) => patchPrints({ ...settings.prints, framing: e.target.value })}
            />

            <label style={label}>Footer / bundle discount</label>
            <textarea
              style={{ ...textarea, minHeight: 44 }}
              value={settings.prints.foot}
              onChange={(e) => patchPrints({ ...settings.prints, foot: e.target.value })}
            />
          </section>

          {/* GROUP 3 — watermark explainer caption */}
          <section style={card}>
            <h2 style={{ fontSize: 18, marginTop: 0 }}>3 · Watermark caption</h2>
            <p style={help}>
              The explainer line shown under the gallery's tab bar (the <code>#dlNote</code> caption). Plain text.
            </p>
            <textarea
              style={{ ...textarea, minHeight: 72, marginBottom: 8 }}
              value={settings.dlNote}
              onChange={(e) => patch({ ...settings, dlNote: e.target.value })}
            />
            <button
              type="button"
              onClick={() => patch({ ...settings, dlNote: suggestedDlNote(settings.watermark) })}
              title="Rewrite the caption to match the watermark toggles above"
            >
              Suggest from toggles
            </button>
          </section>

          {/* Actions */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
            <button type="button" onClick={handleSave} disabled={saving} style={{ fontWeight: 600 }}>
              {saving ? 'Saving…' : 'Save & write delivery.json'}
            </button>
            <button type="button" onClick={handleReset} disabled={saving}>
              Reset to defaults
            </button>
            <button type="button" onClick={() => setShowJson((v) => !v)}>
              {showJson ? 'Hide' : 'Show'} delivery.json
            </button>
          </div>
          {savedMsg && <p style={{ color: '#2d6a4f' }}>{savedMsg}</p>}

          {showJson && (
            <pre
              style={{
                background: '#0e1013',
                color: '#e6e6e6',
                padding: 16,
                borderRadius: 6,
                overflowX: 'auto',
                fontSize: 12.5,
              }}
            >
              {JSON.stringify({ schemaVersion: 1, ...settings }, null, 2)}
            </pre>
          )}
        </>
      )}
    </div>
  )
}
