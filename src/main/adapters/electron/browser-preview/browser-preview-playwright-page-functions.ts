/**
 * The page functions that install Playwright's InjectedScript in the page's main world, run like
 * the rest (`browser-preview-automation-page-functions.ts`): self-contained, their input as data.
 */
export function browserPreviewPlaywrightInstalledInPage() {
  return globalThis.__openWagglePlaywrightInjected !== undefined
}

/** Builds Playwright's InjectedScript from the exports of its own page script, with `options`. */
export function installBrowserPreviewPlaywrightInjectedScript(
  playwrightExports: { readonly InjectedScript: () => unknown },
  options: object,
) {
  if (globalThis.__openWagglePlaywrightInjected !== undefined) return true
  const InjectedScript = playwrightExports.InjectedScript()
  if (typeof InjectedScript !== 'function') {
    throw new TypeError('Playwright injected runtime exported no InjectedScript class.')
  }
  const injected: unknown = Reflect.construct(InjectedScript, [globalThis, options])
  if (
    typeof injected !== 'object' ||
    injected === null ||
    !('parseSelector' in injected) ||
    !('querySelector' in injected) ||
    !('elementState' in injected)
  ) {
    throw new TypeError('Playwright InjectedScript is missing the methods automation uses.')
  }
  Reflect.set(globalThis, '__openWagglePlaywrightInjected', injected)
  return true
}
