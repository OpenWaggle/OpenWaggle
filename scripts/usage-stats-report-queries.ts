/**
 * The HogQL queries of the usage statistics report (./usage-stats-report.ts) and the typed rows
 * they decode to. Every query reads only what the statistics endpoint itself sent to PostHog:
 * the published daily, weekly and monthly app totals, the GitHub download snapshot, the website
 * beacons and the install script's fetches.
 */
import { isMatching, P } from '@diegogbrisa/ts-match'
import { COUNT_FIELD } from '../functions/_lib/buffer-entry'
import { MONTHLY_PREFIX, WEEKLY_PREFIX } from '../functions/_lib/flush-periods'
import { INSTALL_SCRIPT_EVENT_NAME } from '../functions/_lib/install-script'
import { ENDPOINT_LIBRARY } from '../functions/_lib/posthog'
import { BUFFERED_REQUESTS_EVENT_NAME } from '../functions/_lib/request-log'
import type { PostHogQueries, QueryRow } from './usage-stats-report-posthog'

/** Rows one query may return; far above what a year of daily totals needs. */
const ROW_LIMIT = 50_000

/** App events the report reads, by their published name. */
export const REPORT_APP_EVENTS = [
  BUFFERED_REQUESTS_EVENT_NAME,
  'install.active',
  'install.new',
  'install.onboarding',
  'app.opened',
  'update.installed',
  'run.finished',
  `${WEEKLY_PREFIX}install.active`,
  `${WEEKLY_PREFIX}install.new`,
  `${WEEKLY_PREFIX}install.onboarding`,
  `${MONTHLY_PREFIX}install.active`,
] as const

/**
 * Published fields the report reads: event totals and the install-level breakdowns. Days
 * published before the weekly and monthly totals carry `first_this_week`, `first_this_month`,
 * `install_age` and the onboarding steps themselves.
 */
export const REPORT_APP_FIELDS = [
  COUNT_FIELD,
  'first_this_week',
  'first_this_month',
  'install_age',
  'provider_within_first_day',
  'run_within_first_day',
  'project_within_first_day',
  'heard_from',
  'os',
  'country',
] as const

/** The UTC date of a time, whatever time zone the PostHog project uses. */
function utcDay(time: string) {
  return `toString(toDate(toTimeZone(${time}, 'UTC')))`
}

function quoted(values: readonly string[]) {
  return values.map((value) => `'${value}'`).join(', ')
}

function since(days: number) {
  return `timestamp >= now() - INTERVAL ${String(days)} DAY`
}

/** Published app totals: one row per day, event, field and value, summed over every flush. */
export function appTotalsQuery(days: number) {
  return `SELECT ${utcDay('timestamp')} AS day, event, toString(properties.field) AS field,
  toString(properties.value) AS value, sum(toFloat(properties.count)) AS total
FROM events
WHERE ${since(days)} AND properties.$lib = '${ENDPOINT_LIBRARY}'
  AND event IN (${quoted(REPORT_APP_EVENTS)}) AND properties.field IN (${quoted(REPORT_APP_FIELDS)})
GROUP BY day, event, field, value
ORDER BY day
LIMIT ${String(ROW_LIMIT)}`
}

/** Release asset downloads since the previous snapshot, by kind; the first baseline is left out. */
export function downloadsQuery(days: number) {
  return `SELECT ${utcDay('timestamp')} AS day, toString(properties.asset_kind) AS kind,
  sum(toFloat(properties.count)) AS total
FROM events
WHERE ${since(days)} AND event = 'github.download'
  AND ifNull(toString(properties.baseline), '') != 'true'
GROUP BY day, kind
ORDER BY day
LIMIT ${String(ROW_LIMIT)}`
}

/** Install script fetches by day, campaign tag and client: one event is one fetch. */
export function installScriptQuery(days: number) {
  return `SELECT ${utcDay('timestamp')} AS day, ifNull(toString(properties.ref), '') AS ref,
  toString(properties.client) AS client, count() AS fetches
FROM events
WHERE ${since(days)} AND event = '${INSTALL_SCRIPT_EVENT_NAME}'
GROUP BY day, ref, client
ORDER BY day
LIMIT ${String(ROW_LIMIT)}`
}

/** Where a visit entered the site: a page view whose referrer was not another openwaggle.ai page. */
const ENTRY = "event = '$pageview' AND properties.traffic_channel IS NOT NULL"

function entryProperty(property: string) {
  return `argMinIf(ifNull(toString(properties.${property}), ''), timestamp, ${ENTRY})`
}

/**
 * One row per visitor key, that is per browser and UTC day, since the key's salt changes daily:
 * where the visit came from, how many pages it viewed, and its download clicks. A click on a
 * link to the installation page is counted apart from the download actions themselves.
 */
export function websiteVisitsQuery(days: number) {
  return `SELECT ${utcDay('min(timestamp)')} AS day,
  ${entryProperty('utm_source')} AS utm_source,
  ${entryProperty('utm_campaign')} AS utm_campaign,
  ${entryProperty('$referring_domain')} AS referring_domain,
  countIf(event = '$pageview') AS pageviews,
  countIf(event = 'download_click' AND properties.target = 'installation_page') AS install_page_clicks,
  countIf(event = 'download_click' AND properties.target != 'installation_page') AS download_actions
FROM events
WHERE ${since(days)} AND properties.$lib = '${ENDPOINT_LIBRARY}'
  AND event IN ('$pageview', 'download_click')
GROUP BY distinct_id
LIMIT ${String(ROW_LIMIT)}`
}

const TEXT = P.union(P.string, null)

const isAppTotalRow = isMatching([P.string, P.string, TEXT, TEXT, P.number])
const isDownloadRow = isMatching([P.string, TEXT, P.number])
const isFetchRow = isMatching([P.string, P.string, TEXT, P.number])
const isVisitRow = isMatching([
  P.string,
  P.string,
  P.string,
  P.string,
  P.number,
  P.number,
  P.number,
])

export interface AppTotal {
  readonly day: string
  readonly event: string
  readonly field: string
  readonly value: string
  readonly total: number
}

export interface DownloadTotal {
  readonly day: string
  readonly kind: string
  readonly total: number
}

export interface InstallScriptFetches {
  readonly day: string
  /** The `?ref=` campaign tag, `(invalid)`, or empty without one. */
  readonly ref: string
  readonly client: string
  readonly fetches: number
}

export interface WebsiteVisit {
  readonly day: string
  readonly utmSource: string
  readonly utmCampaign: string
  readonly referringDomain: string
  readonly pageviews: number
  readonly installPageClicks: number
  readonly downloadActions: number
}

function decoded<T>(name: string, rows: readonly QueryRow[], decode: (row: unknown) => T | null) {
  return rows.map((row) => {
    const value = decode(row)
    if (value === null) throw new Error(`PostHog returned a ${name} row of an unexpected shape.`)
    return value
  })
}

export interface ReportData {
  readonly app: readonly AppTotal[]
  readonly downloads: readonly DownloadTotal[]
  readonly visits: readonly WebsiteVisit[]
  readonly installScript: readonly InstallScriptFetches[]
}

/** Runs the four queries over the last `days` days. */
export async function readReportData(queries: PostHogQueries, days: number) {
  const [app, downloads, visits, installScript] = await Promise.all([
    queries.query('usage report: app totals', appTotalsQuery(days)),
    queries.query('usage report: downloads', downloadsQuery(days)),
    queries.query('usage report: website visits', websiteVisitsQuery(days)),
    queries.query('usage report: install script', installScriptQuery(days)),
  ])
  const data: ReportData = {
    app: decoded('app totals', app, (row) => {
      if (!isAppTotalRow(row)) return null
      const [day, event, field, value, total] = row
      return { day, event, field: field ?? '', value: value ?? '', total }
    }),
    downloads: decoded('downloads', downloads, (row) => {
      if (!isDownloadRow(row)) return null
      const [day, kind, total] = row
      return { day, kind: kind ?? '', total }
    }),
    installScript: decoded('install script', installScript, (row) => {
      if (!isFetchRow(row)) return null
      const [day, ref, client, fetches] = row
      return { day, ref, client: client ?? '', fetches }
    }),
    visits: decoded('website visits', visits, (row) => {
      if (!isVisitRow(row)) return null
      const [
        day,
        utmSource,
        utmCampaign,
        referringDomain,
        pageviews,
        installPageClicks,
        downloadActions,
      ] = row
      return {
        day,
        utmSource,
        utmCampaign,
        referringDomain,
        pageviews,
        installPageClicks,
        downloadActions,
      }
    }),
  }
  return data
}
