import { uncheckedFields } from '@shared/utils/object-shape'
import { BrowserPreviewActionNotPerformedError } from '../../../ports/browser-preview-automation-service'

/**
 * Chromium net errors that end a navigation before its request reached any server: nothing was
 * refused or answered remotely, so the navigation fails definitely (#581). The list stays narrow
 * on purpose; a timeout, reset or TLS error may have reached a server and stays uncertain.
 */
const CONNECTION_FAILURES_BEFORE_REQUEST = new Map<number, string>([
  [-102, 'ERR_CONNECTION_REFUSED'],
  [-105, 'ERR_NAME_NOT_RESOLVED'],
  [-106, 'ERR_INTERNET_DISCONNECTED'],
  [-109, 'ERR_ADDRESS_UNREACHABLE'],
  [-137, 'ERR_NAME_RESOLUTION_FAILED'],
])

/** The definite failure for a navigation error that ended before any request reached a server. */
export function connectionFailureBeforeRequest(cause: unknown) {
  const { errno } = uncheckedFields<{ readonly errno: unknown }>(cause)
  const name = typeof errno === 'number' ? CONNECTION_FAILURES_BEFORE_REQUEST.get(errno) : undefined
  if (name === undefined) return null
  return new BrowserPreviewActionNotPerformedError(
    `Browser preview navigation failed before any request reached a server: ${name} (${String(errno)}). The page was not loaded; the tab may now show the browser's error page.`,
  )
}
