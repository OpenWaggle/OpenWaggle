import { describe, expect, it } from 'vitest'
import { BrowserPreviewActionNotPerformedError } from '../../../../ports/browser-preview-automation-service'
import { navigateBrowserPreviewAndWait } from '../browser-preview-automation-navigation'
import {
  navigationContents,
  navigationOperation,
} from './browser-preview-automation-navigation-test-harness'

const TARGET_URL = 'http://127.0.0.1:59999/'
const REDIRECT_URL = 'http://127.0.0.1:59998/'

function startEvent(url: string) {
  return [{ url, isSameDocument: false, isMainFrame: true }, url, false, true] as const
}

/** Navigates to `TARGET_URL` and lets `fail` emit what Chromium would once the load began. */
function navigateWith(fail: (page: ReturnType<typeof navigationContents>) => void) {
  const page = navigationContents()
  const load = navigationOperation()
  const pending = navigateBrowserPreviewAndWait({
    contents: page.contents,
    url: TARGET_URL,
    readiness: 'load',
    timeoutMs: 1_000,
    navigate: () => {
      page.events.emit('did-start-navigation', ...startEvent(TARGET_URL))
      fail(page)
      return load.operation
    },
  })
  return { pending, load }
}

// #581: a navigation whose connection failed before any request reached a server fails definitely,
// so the agent sees ERR_CONNECTION_REFUSED instead of "could not be confirmed after dispatch".
describe('browser preview navigation connection failures', () => {
  it.each([
    [-102, 'ERR_CONNECTION_REFUSED'],
    [-105, 'ERR_NAME_NOT_RESOLVED'],
    [-106, 'ERR_INTERNET_DISCONNECTED'],
    [-109, 'ERR_ADDRESS_UNREACHABLE'],
    [-137, 'ERR_NAME_RESOLUTION_FAILED'],
  ])('fails a load that ended with %i %s before any request definitely', async (errno, name) => {
    const { pending } = navigateWith(({ events }) =>
      events.emit('did-fail-load', {}, errno, name, TARGET_URL, true),
    )

    await expect(pending).rejects.toBeInstanceOf(BrowserPreviewActionNotPerformedError)
    await expect(pending).rejects.toThrow(
      `Browser preview navigation failed before any request reached a server: ${name} (${String(errno)}). The page was not loaded; the tab may now show the browser's error page.`,
    )
  })

  it('fails definitely when only the load rejection names the connection error', async () => {
    const { pending, load } = navigateWith(() => undefined)
    load.reject(
      Object.assign(new Error('ERR_CONNECTION_REFUSED (-102) loading URL'), {
        code: 'ERR_CONNECTION_REFUSED',
        errno: -102,
      }),
    )

    await expect(pending).rejects.toBeInstanceOf(BrowserPreviewActionNotPerformedError)
  })

  it.each([
    [-118, 'ERR_CONNECTION_TIMED_OUT'],
    [-101, 'ERR_CONNECTION_RESET'],
    [-200, 'ERR_CERT_COMMON_NAME_INVALID'],
  ])('keeps a load that ended with %i %s uncertain', async (errno, name) => {
    const { pending } = navigateWith(({ events }) =>
      events.emit('did-fail-load', {}, errno, name, TARGET_URL, true),
    )

    await expect(pending).rejects.toThrow(`navigation failed (${String(errno)}): ${name}`)
    await expect(pending).rejects.not.toBeInstanceOf(BrowserPreviewActionNotPerformedError)
  })

  it('keeps a refused connection after a server redirect uncertain: a server already answered', async () => {
    const { pending } = navigateWith(({ events }) => {
      events.emit('will-redirect', ...startEvent(REDIRECT_URL))
      events.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', REDIRECT_URL, true)
    })

    await expect(pending).rejects.toThrow('navigation failed (-102): ERR_CONNECTION_REFUSED')
    await expect(pending).rejects.not.toBeInstanceOf(BrowserPreviewActionNotPerformedError)
  })
})
