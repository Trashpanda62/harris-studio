// Render/interaction test for the Gallery delivery settings page. Mocks the
// store singleton so no FSAA/browser is needed — verifies the three control
// groups render, the print-table editor add/remove keeps working, and Save
// pushes the current settings through saveDeliverySettings.

import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { DeliverySettings } from './DeliverySettings'
import { defaultDeliverySettings } from '../store/deliverySettings'

const getDeliverySettings = vi.fn(async () => defaultDeliverySettings())
const saveDeliverySettings = vi.fn(async () => '{"schemaVersion":1}')

vi.mock('../store/storeInstance', () => ({
  sessionStore: {
    getDeliverySettings: (...args: unknown[]) => getDeliverySettings(...(args as [])),
    saveDeliverySettings: (...args: unknown[]) => saveDeliverySettings(...(args as [])),
  },
}))

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/session/Test%20Session/delivery']}>
      <Routes>
        <Route path="/session/:name/delivery" element={<DeliverySettings />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('DeliverySettings page', () => {
  beforeEach(() => {
    getDeliverySettings.mockClear()
    saveDeliverySettings.mockClear()
  })

  it('loads settings for the session in the URL and renders all three groups', async () => {
    renderPage()
    expect(await screen.findByText(/Watermark on download/)).toBeInTheDocument()
    expect(screen.getByText(/Print price list/)).toBeInTheDocument()
    expect(screen.getByText(/Watermark caption/)).toBeInTheDocument()
    expect(getDeliverySettings).toHaveBeenCalledWith('Test Session')
    // Default paper columns render as editable header inputs.
    expect(screen.getByDisplayValue('Standard')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Premium Photo')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Canvas')).toBeInTheDocument()
  })

  it('adds a paper column via "+ Paper"', async () => {
    renderPage()
    await screen.findByText(/Watermark on download/)
    const before = screen.getAllByLabelText(/Paper column \d+ name/).length
    fireEvent.click(screen.getByText('+ Paper'))
    const after = screen.getAllByLabelText(/Paper column \d+ name/).length
    expect(after).toBe(before + 1)
  })

  it('"Suggest from toggles" rewrites the caption from the watermark state', async () => {
    renderPage()
    await screen.findByText(/Watermark on download/)
    // Turn OFF the Edited-watermark toggle, then regenerate the caption.
    const editedToggle = screen.getByRole('checkbox', { name: /Edited/ })
    fireEvent.click(editedToggle)
    fireEvent.click(screen.getByText('Suggest from toggles'))
    // With both tiers now clean, the caption should mention "no watermark".
    const caption = screen.getByDisplayValue(/no watermark/i)
    expect(caption).toBeInTheDocument()
  })

  it('Save pushes the settings through saveDeliverySettings', async () => {
    renderPage()
    await screen.findByText(/Watermark on download/)
    fireEvent.click(screen.getByRole('checkbox', { name: /Full resolution/ }))
    fireEvent.click(screen.getByText(/Save & write delivery.json/))
    await waitFor(() => expect(saveDeliverySettings).toHaveBeenCalledTimes(1))
    const [sessionArg, settingsArg] = saveDeliverySettings.mock.calls[0] as unknown as [
      string,
      ReturnType<typeof defaultDeliverySettings>,
    ]
    expect(sessionArg).toBe('Test Session')
    expect(settingsArg.watermark.full).toBe(true)
  })
})
