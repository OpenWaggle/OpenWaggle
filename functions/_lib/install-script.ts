/**
 * The install script's short address, `https://openwaggle.ai/install`, behind
 * `functions/install.ts` and `functions/install.sh.ts`. `curl -fsSL https://openwaggle.ai/install
 * | bash` must get the script, never the site's HTML, so `/install`, `/install/` and the older
 * `/install.sh` all answer with the same 302 to the raw script on `main`. 302, not 301, and
 * `no-store`, so no cache keeps a permanent answer if the installer's home changes.
 *
 * Each GET is also counted as one `install_script.fetch` event, with an optional campaign tag
 * (`?ref=hn`), the client kind and the country. The address and the User-Agent are never stored
 * or forwarded. The count runs after the response, so PostHog can neither delay nor break the
 * redirect.
 */
import { RAW_INSTALL_SCRIPT_URL } from '../../website/src/lib/install-command'
import { isLikelyCrawler } from './bot-filter'
import type { BackgroundTasks, IncomingRequest } from './cloudflare'
import { runtimeDependencies, type StatisticsDependencies } from './dependencies'
import type { StatisticsEnvironment } from './environment'
import { reportEndpointException } from './exception-report'
import { HTTP_STATUS } from './http'
import {
  ANONYMOUS_DISTINCT_ID,
  type PostHogEvent,
  type PostHogPropertyValue,
  personlessProperties,
  postHogSetting,
  sendPostHogEvents,
} from './posthog'
import { requestCountry } from './request-country'
import {
  INSTALL_SCRIPT_PATH,
  type RequestOutcome,
  requestLogLine,
  requestRecord,
} from './request-log'

export const INSTALL_SCRIPT_EVENT_NAME = 'install_script.fetch'

/** The query parameter a campaign post adds: `https://openwaggle.ai/install?ref=hn`. */
export const INSTALL_SCRIPT_REF_PARAMETER = 'ref'
/** Sent instead of a `ref` that does not match {@link INSTALL_SCRIPT_REF}, never the value itself. */
export const INVALID_INSTALL_SCRIPT_REF = '(invalid)'
/** A campaign tag after lowercasing: 1 to 32 lowercase letters, digits and hyphens. */
const INSTALL_SCRIPT_REF = /^[a-z0-9][a-z0-9-]{0,31}$/u

const CURL_USER_AGENT = /^curl\//iu
const WGET_USER_AGENT = /^wget\//iu

/** `?ref=` lowercased when it is a campaign tag, `(invalid)` when it is not, else `undefined`. */
export function installScriptRef(url: URL) {
  const value = url.searchParams.get(INSTALL_SCRIPT_REF_PARAMETER)
  if (value === null) return undefined
  const ref = value.toLowerCase()
  return INSTALL_SCRIPT_REF.test(ref) ? ref : INVALID_INSTALL_SCRIPT_REF
}

/** The kind of client from the User-Agent's prefix; the User-Agent itself is not kept. */
export function installScriptClient(userAgent: string) {
  if (CURL_USER_AGENT.test(userAgent)) return 'curl' as const
  return WGET_USER_AGENT.test(userAgent) ? ('wget' as const) : ('other' as const)
}

/** The PostHog event of one fetch, without a person, an address or a User-Agent. */
export function installScriptEvent(request: IncomingRequest, now: number) {
  const ref = installScriptRef(new URL(request.url))
  const properties: Record<string, PostHogPropertyValue> = {
    ...personlessProperties(ANONYMOUS_DISTINCT_ID),
    ...(ref === undefined ? {} : { ref }),
    country: requestCountry(request),
    client: installScriptClient(request.headers.get('User-Agent') ?? ''),
  }
  const event: PostHogEvent = {
    event: INSTALL_SCRIPT_EVENT_NAME,
    timestamp: new Date(now).toISOString(),
    properties,
  }
  return event
}

/** The redirect every request gets, whatever its method, path variant or query string. */
export function installScriptRedirect() {
  return new Response(null, {
    status: HTTP_STATUS.found,
    headers: { Location: RAW_INSTALL_SCRIPT_URL, 'Cache-Control': 'no-store' },
  })
}

/** Only a GET downloads the script; HEAD and other methods, and crawlers, are not counted. */
function isCountedFetch(request: IncomingRequest) {
  return request.method === 'GET' && !isLikelyCrawler(request.headers.get('User-Agent') ?? '')
}

async function countFetch(
  request: IncomingRequest,
  environment: StatisticsEnvironment,
  dependencies: StatisticsDependencies,
) {
  const posthog = postHogSetting(environment)
  if (posthog.status !== 'ready') return 'skipped' satisfies RequestOutcome
  const event = installScriptEvent(request, dependencies.now())
  const forwarded = await sendPostHogEvents([event], posthog.target, dependencies.fetch)
  return forwarded.ok
    ? ('accepted' satisfies RequestOutcome)
    : ('forward_failed' satisfies RequestOutcome)
}

/**
 * Answers a request to the install script's short address. The redirect is returned at once; a
 * counted fetch goes to PostHog through `waitUntil`. Every request writes one log line under
 * `/install`: `skipped` when it is not counted or PostHog is not configured, else `accepted` or
 * `forward_failed`, and `error`, with a Sentry report, if counting threw.
 */
export function handleInstallScriptRequest(
  request: IncomingRequest,
  environment: StatisticsEnvironment,
  tasks: BackgroundTasks,
  dependencies: StatisticsDependencies = runtimeDependencies(),
) {
  const startedAt = dependencies.now()
  const response = installScriptRedirect()
  const log = (outcome: RequestOutcome) => {
    const summary = { outcome, status: response.status }
    const latency = dependencies.now() - startedAt
    dependencies.log(requestLogLine(requestRecord(INSTALL_SCRIPT_PATH, summary, latency)))
  }
  if (!isCountedFetch(request)) {
    log('skipped')
    return response
  }
  const counted = countFetch(request, environment, dependencies).then(
    log,
    async (error: unknown) => {
      log('error')
      await reportEndpointException(error, INSTALL_SCRIPT_PATH, environment, dependencies)
    },
  )
  tasks.waitUntil(counted)
  return response
}
