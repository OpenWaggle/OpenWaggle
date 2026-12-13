const LIFETIME_KEY = 'moduleLifetime'

/**
 * A signal that aborts when Vite runs this module again in a hot update. Pass the module's own
 * `import.meta.hot?.data`; it is undefined outside the dev server, and the signal never aborts.
 *
 * `import.meta.hot.dispose` is not enough for a module that keeps a listener: Vite disposes only
 * the module that accepts the update, and re-executes the modules between it and the edited file
 * without disposing them. Their `hot.data` survives that (Vite keeps it per module path until a
 * full reload or a prune), so each run aborts the lifetime the previous run left there.
 */
export function hotModuleLifetime(hotData: unknown) {
  const lifetime = new AbortController()
  if (typeof hotData === 'object' && hotData !== null) {
    const previous: unknown = Reflect.get(hotData, LIFETIME_KEY)
    if (previous instanceof AbortController) previous.abort()
    Reflect.set(hotData, LIFETIME_KEY, lifetime)
  }
  return lifetime.signal
}
