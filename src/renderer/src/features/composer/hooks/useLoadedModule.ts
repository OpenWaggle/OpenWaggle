import { useEffect, useState } from 'react'

/** A module the hook started loading: not there yet, there, or failed to load. */
export type LoadedModule<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'loaded'; readonly module: T }
  | { readonly status: 'failed'; readonly error: unknown }

const LOADING = { status: 'loading' } as const

/**
 * Starts loading a module when the component mounts and holds it once it is there, so a part of
 * the component that shows later (a popover's body) renders it at once. `React.lazy` would not:
 * its first render suspends on a new promise even when the module is already loaded, and React
 * shows a suspended popover empty for about 300 ms. A failed load is kept for the caller to throw
 * where `lazy` would have: where the content shows. `load` must be the same function every render.
 */
export function useLoadedModule<T>(load: () => Promise<T>) {
  const [loaded, setLoaded] = useState<LoadedModule<T>>(LOADING)
  useEffect(() => {
    let mounted = true
    load().then(
      (module) => {
        if (mounted) setLoaded({ status: 'loaded', module })
      },
      (error: unknown) => {
        if (mounted) setLoaded({ status: 'failed', error })
      },
    )
    return () => {
      mounted = false
    }
  }, [load])
  return loaded
}
