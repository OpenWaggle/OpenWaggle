import { act, render, screen } from '@testing-library/react'
import { type ComponentType, Suspense } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lazyTooltipHost } from '../lazy-tooltip-host'

async function renderBesideApp(load: () => Promise<ComponentType>) {
  const Host = lazyTooltipHost(load)
  await act(async () => {
    render(
      <>
        <p>The app</p>
        <Suspense fallback={null}>
          <Host />
        </Suspense>
      </>,
    )
    await Promise.resolve()
  })
}

describe('lazyTooltipHost', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders the tooltip once it loads', async () => {
    await renderBesideApp(async () => () => <p>The tooltip</p>)
    expect(await screen.findByText('The tooltip')).toBeInTheDocument()
  })

  it('leaves the app up and logs when the chunk does not load', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await renderBesideApp(() => Promise.reject(new Error('missing chunk')))
    expect(screen.getByText('The app')).toBeInTheDocument()
    expect(logged).toHaveBeenCalledOnce()
    expect(JSON.stringify(logged.mock.calls)).toContain('missing chunk')
  })
})
