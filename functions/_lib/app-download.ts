/**
 * `https://openwaggle.ai/download`, behind `functions/download.ts`: the website's Download
 * buttons. It answers with a 302 to one platform's installer in the newest app release
 * (`app-release-tag.ts`), so a click downloads the app at once instead of opening a docs page or
 * the GitHub Releases list, where GitHub's "Latest" badge marks a package release
 * (`pi-waggle-v…`), not the app.
 *
 * The platform is `?platform=` (the page sets it from the browser, `app-download-links.ts`), or
 * else the request's `User-Agent` and `Sec-CH-UA-Platform` (and `Sec-CH-UA-Arch`, which Chromium
 * sends only to a site that asks for it, so an Intel Mac without the script gets Apple silicon),
 * read only to pick a file and never stored or forwarded. Crawlers get the installation page. A request with no installer for it goes to the installation
 * page. The download click itself is counted by the page's beacon, with its UTM tags; this
 * Function counts nothing and writes only its log line.
 */
import {
  APP_DOWNLOAD_PATH,
  APP_DOWNLOAD_PLATFORM_PARAMETER,
  type AppDownloadPlatform,
  detectDownloadPlatform,
  INSTALLATION_PAGE_PATH,
  installerUrl,
  parseDownloadPlatform,
  type PlatformHints,
} from '../../website/src/lib/app-download'
import type { AppReleaseResolver } from './app-release-tag'
import { isLikelyCrawler } from './bot-filter'
import type { BackgroundTasks, IncomingRequest } from './cloudflare'
import type { StatisticsDependencies } from './dependencies'
import { HTTP_STATUS } from './http'
import { type RequestOutcome, requestLogLine, requestRecord } from './request-log'

function clientHint(request: IncomingRequest, name: string) {
  const value = request.headers.get(name)?.replace(/^"|"$/gu, '').trim()
  return value === undefined || value === '' ? {} : { value }
}

/** The request's platform headers as hints. */
export function requestPlatformHints(request: IncomingRequest) {
  const platform = clientHint(request, 'Sec-CH-UA-Platform').value
  const architecture = clientHint(request, 'Sec-CH-UA-Arch').value
  const hints: PlatformHints = {
    userAgent: request.headers.get('User-Agent') ?? '',
    ...(platform === undefined ? {} : { platform }),
    ...(architecture === undefined ? {} : { architecture }),
  }
  return hints
}

function redirect(location: string) {
  return new Response(null, {
    status: HTTP_STATUS.found,
    headers: { Location: location, 'Cache-Control': 'no-store' },
  })
}

interface DownloadLocation {
  readonly location: string
  readonly outcome: RequestOutcome
}

async function downloadLocation(
  platform: AppDownloadPlatform | undefined,
  resolve: () => Promise<string | undefined>,
) {
  if (platform === undefined) {
    const result: DownloadLocation = { location: INSTALLATION_PAGE_PATH, outcome: 'skipped' }
    return result
  }
  const tag = await resolve()
  const result: DownloadLocation =
    tag === undefined
      ? { location: INSTALLATION_PAGE_PATH, outcome: 'forward_failed' }
      : { location: installerUrl(tag, platform), outcome: 'accepted' }
  return result
}

/**
 * Answers a Download button. Every request writes one log line under `/download`: `accepted`
 * when it went to an installer, `skipped` when no installer fits the system or the client is a
 * crawler, and
 * `forward_failed` when no app release could be found; the last two go to the installation page.
 */
export async function handleAppDownloadRequest(
  request: IncomingRequest,
  resolve: AppReleaseResolver,
  tasks: BackgroundTasks,
  dependencies: Pick<StatisticsDependencies, 'now' | 'log'>,
) {
  const startedAt = dependencies.now()
  const requested = new URL(request.url).searchParams.get(APP_DOWNLOAD_PLATFORM_PARAMETER)
  // A crawler following the site-wide link gets the page, not a large installer or a feed read.
  const platform = isLikelyCrawler(request.headers.get('User-Agent') ?? '')
    ? undefined
    : (parseDownloadPlatform(requested) ?? detectDownloadPlatform(requestPlatformHints(request)))
  const { location, outcome } = await downloadLocation(platform, () => resolve(tasks))
  const response = redirect(location)
  const summary = { outcome, status: response.status }
  const latency = dependencies.now() - startedAt
  dependencies.log(requestLogLine(requestRecord(APP_DOWNLOAD_PATH, summary, latency)))
  return response
}
