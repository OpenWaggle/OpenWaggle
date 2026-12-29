import { BrowserPreviewActionRefusedError } from '../../ports/browser-preview-automation-service'
import type { PlaywrightDownloadProgress } from './playwright-browser-installer'

/** The setup command a Linux host runs once (ADR 0094). */
export const HOST_BROWSER_SETUP_COMMAND = 'openwaggle browser setup'

/** How far a download is, as the agent reads it. */
export function progressText(progress: PlaywrightDownloadProgress | null) {
  return progress === null
    ? 'starting'
    : `${String(progress.percent)}% of ${String(progress.totalMiB)} MiB`
}

/** What the agent and the person read while the Host downloads its browser, once per Host. */
export function hostBrowserDownloadNotice(title: string) {
  return `The Session Host is downloading ${title} for its headless browser, which it does once. Browser actions start when it finishes.`
}

/**
 * The download is still running after a browser action waited for it. Nothing was done in a
 * page, so the agent can try the action again later; the download goes on without it.
 */
export class HostBrowserDownloadingError extends BrowserPreviewActionRefusedError {
  constructor(title: string, progress: PlaywrightDownloadProgress | null) {
    super(
      `The Session Host is still downloading ${title} for its headless browser (${progressText(progress)}). Try the browser action again in a minute.`,
    )
    this.name = 'HostBrowserDownloadingError'
  }
}

/** The reason as a sentence of its own, whatever punctuation the installer ended it with. */
function sentence(reason: string) {
  const trimmed = reason.trim()
  return /[.!?]$/u.test(trimmed) ? trimmed : `${trimmed}.`
}

/** The download failed; its partial files are gone, and the next browser action starts again. */
export class HostBrowserInstallFailedError extends BrowserPreviewActionRefusedError {
  constructor(
    reason: string,
    options: {
      readonly missingHostDependencies: boolean
      /** False when no later attempt can succeed, as where Playwright has no build to download. */
      readonly retries?: boolean
    },
  ) {
    const setup = options.missingHostDependencies
      ? ` This Linux host is missing libraries the browser needs: run \`${HOST_BROWSER_SETUP_COMMAND}\` on it once.`
      : ''
    const retry = options.retries === false ? '' : ' The next browser action downloads it again.'
    super(
      `The Session Host could not download its headless browser: ${sentence(reason)}${setup}${retry}`,
    )
    this.name = 'HostBrowserInstallFailedError'
  }
}
