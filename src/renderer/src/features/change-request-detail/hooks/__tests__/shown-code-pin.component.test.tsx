import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ShownCodePinContext, useReportCodePin } from '../shown-code-pin'

/* The Code tab's pin as the detail's header reads it. */

describe('useReportCodePin', () => {
  // Checked against `return () => onPin(null)` in shown-code-pin.ts.
  it('reports the pin while the tab shows, each new one, and none once it closes', () => {
    const onPin = vi.fn()
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <ShownCodePinContext value={{ pin: null, onPin }}>{children}</ShownCodePinContext>
    )
    const view = renderHook(({ pin }) => useReportCodePin(pin), {
      wrapper,
      initialProps: { pin: 'a'.repeat(40) },
    })
    view.rerender({ pin: 'b'.repeat(40) })
    view.unmount()

    expect(onPin.mock.calls.at(-1)).toEqual([null])
    expect(onPin.mock.calls.map(([pin]) => pin).filter((pin) => pin !== null)).toEqual([
      'a'.repeat(40),
      'b'.repeat(40),
    ])
  })
})
