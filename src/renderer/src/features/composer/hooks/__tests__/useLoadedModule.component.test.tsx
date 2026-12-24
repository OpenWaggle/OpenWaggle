import { render, renderHook, screen, waitFor } from '@testing-library/react'
import { Component, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useLoadedModule } from '../useLoadedModule'

interface BoundaryState {
  readonly error: unknown
}

class Boundary extends Component<{ readonly children: ReactNode }, BoundaryState> {
  override state: BoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  override render() {
    const { error } = this.state
    return error instanceof Error ? <p>{error.message}</p> : this.props.children
  }
}

describe('useLoadedModule', () => {
  it('loads the module on mount and holds it, so content that shows later renders it at once', async () => {
    const module = { Body: () => null }
    const load = vi.fn(async () => module)

    const { result } = renderHook(() => useLoadedModule(load))

    expect(result.current).toEqual({ status: 'loading' })
    await waitFor(() => expect(result.current).toEqual({ status: 'loaded', module }))
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('keeps a failed load for the caller to throw to the nearest error boundary', async () => {
    const load = async () => {
      throw new Error('The chunk did not load.')
    }
    function Menu() {
      const loaded = useLoadedModule(load)
      if (loaded.status === 'failed') throw loaded.error
      return null
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    render(
      <Boundary>
        <Menu />
      </Boundary>,
    )

    expect(await screen.findByText('The chunk did not load.')).toBeTruthy()
  })
})
