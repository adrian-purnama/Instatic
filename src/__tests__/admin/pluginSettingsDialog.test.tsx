/** PluginSettingsDialog: a plugin's setup steps stay behind the information button. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StepUpProvider } from '@admin/shared/StepUp'
import { PluginSettingsDialog } from '@admin/pages/plugins/components/PluginSettingsDialog/PluginSettingsDialog'

const originalFetch = globalThis.fetch
const STEPS = [
  { title: 'Create a client', text: 'Choose Web application.', link: { label: 'Open Acme', url: 'https://acme.example/clients' } },
  { title: 'Add this address', copy: 'https://shop.example/back' },
]

function open(setupSteps?: unknown[]) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ schema: [{ id: 'key', label: 'Key', type: 'text' }], settings: { key: '' }, setupSteps }), {
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch
  render(<StepUpProvider><PluginSettingsDialog pluginId="acme.login" pluginName="Acme Login" onClose={() => {}} /></StepUpProvider>)
}

describe('PluginSettingsDialog setup steps', () => {
  beforeEach(cleanup)
  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
  })

  it('shows and hides the steps with the information button, and keeps the form', async () => {
    open(STEPS)
    const button = await screen.findByRole('button', { name: 'Setup steps' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Create a client')).toBeNull()

    fireEvent.click(button)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Open Acme' }).getAttribute('href')).toBe('https://acme.example/clients')
    expect((screen.getByLabelText('Add this address') as HTMLInputElement).value).toBe('https://shop.example/back')
    expect(screen.getByLabelText('Key')).toBeTruthy()

    fireEvent.click(button)
    expect(screen.queryByText('Create a client')).toBeNull()
  })

  it('has no information button for a plugin without steps', async () => {
    open()
    await screen.findByLabelText('Key')
    expect(screen.queryByRole('button', { name: 'Setup steps' })).toBeNull()
  })
})
