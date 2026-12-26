import { createContext, use, useEffect } from 'react'

/**
 * The head the Code tab shows, for the header: a merge refused because new commits arrived keeps
 * its sentence while the tab still shows the commits before them. Null while no Code tab shows.
 */
export interface ShownCodePin {
  readonly pin: string | null
  readonly onPin: (pin: string | null) => void
}

export const ShownCodePinContext = createContext<ShownCodePin>({
  pin: null,
  onPin: () => undefined,
})

/** Tells the detail the Code tab's pin while the tab shows, and that none shows once it closes. */
export function useReportCodePin(pin: string | null) {
  const { onPin } = use(ShownCodePinContext)
  useEffect(() => {
    onPin(pin)
    return () => onPin(null)
  }, [onPin, pin])
}
