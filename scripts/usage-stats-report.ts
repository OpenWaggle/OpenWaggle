/**
 * Prints the numbers that matter for growing OpenWaggle from what the statistics endpoint sent
 * to PostHog (ADR 0045): reporting and active installs by day, week and month, new installs and
 * how their first day went, release downloads, and website visits and downloads by campaign.
 *
 * It only reads. It needs a PostHog personal API key with the Query Read permission and the
 * project's numeric ID, and reads nothing else:
 *
 * - `POSTHOG_PERSONAL_API_KEY`: the key, from PostHog's user settings. Keep it out of the repository.
 * - `POSTHOG_PROJECT_ID`: the number in the project's URL.
 *
 * Usage: `bun scripts/usage-stats-report.ts [--days N]`, 35 days by default.
 * docs/usage-statistics-setup.md explains what each number means and how far to trust it.
 */
import {
  type DayTotals,
  dailyNumbers,
  INSTALL_AGES,
  monthActives,
  ONBOARDING_STEPS,
  periodReporting,
  reportTotals,
  weekActives,
  weekHeardFrom,
  weekInstallAges,
  weekNewInstalls,
  weekOnboarding,
} from './usage-stats-report-app'
import { estimate, groupBy, maybe, monthOf, table, weekOf } from './usage-stats-report-format'
import {
  postHogQueries,
  type ReportEnvironment,
  type ReportFetch,
} from './usage-stats-report-posthog'
import {
  type DownloadTotal,
  type InstallScriptFetches,
  type ReportData,
  readReportData,
  type WebsiteVisit,
} from './usage-stats-report-queries'
import { isInvokedDirectly } from './support/direct-invocation'

export const DEFAULT_REPORT_DAYS = 35
const MAX_REPORT_DAYS = 400
const MAX_SOURCES = 25
const MS_PER_DAY = 86_400_000
const ISO_DAY_LENGTH = 10
const DIRECT = '$direct'

const ONBOARDING_LABELS: Readonly<Record<(typeof ONBOARDING_STEPS)[number], string>> = {
  provider_within_first_day: 'Connected a provider',
  project_within_first_day: 'Opened a project',
  run_within_first_day: 'Ran a run',
}

function daysAgo(day: string, today: string) {
  return Math.round((Date.parse(today) - Date.parse(day)) / MS_PER_DAY)
}

function appDailyLines(days: readonly DayTotals[]) {
  const rows = days.map((day) => {
    const numbers = dailyNumbers(day)
    return [
      numbers.day,
      String(numbers.reporting),
      String(numbers.active),
      String(numbers.newInstalls),
      String(numbers.onboarded),
      String(numbers.opens),
      String(numbers.runs),
      String(numbers.updates),
    ]
  })
  const headers = ['Day', 'Reporting', 'Ran a run', 'New', 'First day ended', 'Opens', 'Runs']
  return table([...headers, 'Updates'], rows)
}

type Totals = ReturnType<typeof reportTotals>

function installAges(ages: ReadonlyMap<string, number | undefined> | undefined) {
  if (ages === undefined) return 'withheld'
  return INSTALL_AGES.map((age) => `${age} ${maybe(ages.get(age))}`).join(', ')
}

/** Every week with published days or weekly totals, oldest first, with its days. */
function weeksOf(totals: Totals) {
  const weeks = groupBy(totals.days, (day) => weekOf(day.day))
  for (const week of totals.weeks.keys()) if (!weeks.has(week)) weeks.set(week, [])
  return [...weeks].sort(([left], [right]) => left.localeCompare(right))
}

function appWeeklyLines(totals: Totals) {
  const rows = weeksOf(totals).map(([week, weekDays]) => {
    const weekly = totals.weeks.get(week)
    const onboarding = weekOnboarding(weekly, weekDays)
    return [
      week,
      String(weekDays.length),
      estimate(periodReporting(weekDays)),
      estimate(weekActives(weekly, weekDays)),
      String(weekDays.reduce((sum, day) => sum + day.count('install.new'), 0)),
      String(onboarding.installs),
      ...ONBOARDING_STEPS.map((step) => maybe(onboarding.steps.get(step))),
      installAges(weekInstallAges(weekly, weekDays)),
    ]
  })
  const headers = ['Week of', 'Days', 'Reporting', 'Active', 'New', 'First day ended']
  return table(
    [
      ...headers,
      ...ONBOARDING_STEPS.map((step) => ONBOARDING_LABELS[step]),
      'Active by install age',
    ],
    rows,
  )
}

function breakdownText(values: readonly (readonly [string, number])[]) {
  return values.length === 0
    ? 'withheld'
    : values.map(([value, count]) => `${value} ${String(count)}`).join(', ')
}

/** New installs of each week by OS and country, and how they heard about OpenWaggle. */
function newInstallLines(totals: Totals) {
  const rows = [...totals.weeks].map(([week, weekly]) => [
    week,
    breakdownText(weekNewInstalls(weekly, 'os')),
    breakdownText(weekNewInstalls(weekly, 'country')),
    breakdownText(weekHeardFrom(weekly)),
  ])
  return table(['Week of', 'New by OS', 'New by country', 'Heard about OpenWaggle from'], rows)
}

function appMonthlyLines(totals: Totals) {
  const months = groupBy(totals.days, (day) => monthOf(day.day))
  for (const month of totals.months.keys()) if (!months.has(month)) months.set(month, [])
  const rows = [...months]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([month, monthDays]) => [
      month,
      String(monthDays.length),
      estimate(periodReporting(monthDays)),
      estimate(monthActives(totals.months.get(month), monthDays)),
      String(monthDays.reduce((sum, day) => sum + day.count('install.new'), 0)),
    ])
  return table(['Month', 'Days', 'Reporting', 'Active', 'New'], rows)
}

function appLines(data: ReportData, today: string) {
  const totals = reportTotals(data.app)
  const days = totals.days
  const latest = days.at(-1)?.day
  return [
    'App installs',
    latest === undefined
      ? '  No published day yet.'
      : `  Latest published day: ${latest}, ${String(daysAgo(latest, today))} days ago. A day reaches PostHog once 5 installs reported it, otherwise 2 to 3 days after it ends.`,
    '  Reporting: installs that sent statistics, which they do for any day they open the app.',
    '  Ran a run / Active: installs that ran at least one run (install.active).',
    '  A week or month is published 2 to 3 days after it ends, with exact active installs. Before',
    '  weekly totals existed, a range such as 3-7 means the exact number was withheld: at least',
    '  the busiest day, at most the sum of the days. "withheld" means fewer than 5 installs had',
    '  the value, or fewer than 5 lacked it.',
    '',
    ...appDailyLines(days),
    '',
    '  By ISO week (weekly active installs):',
    ...appWeeklyLines(totals),
    '',
    '  New installs and first days, by ISO week:',
    ...newInstallLines(totals),
    '',
    '  By month (monthly active installs):',
    ...appMonthlyLines(totals),
  ]
}

const DOWNLOAD_KINDS = ['dmg', 'exe', 'appimage', 'mac_zip', 'update_check'] as const

function downloadLines(downloads: readonly DownloadTotal[]) {
  const rows = [...groupBy(downloads, (download) => weekOf(download.day))].map(([week, totals]) => [
    week,
    ...DOWNLOAD_KINDS.map((kind) =>
      String(
        totals.filter((total) => total.kind === kind).reduce((sum, total) => sum + total.total, 0),
      ),
    ),
  ])
  return [
    'GitHub release downloads, by ISO week of the snapshot',
    '  .dmg counts new macOS installs and reinstalls, from the browser, the install script or',
    '  Homebrew. The macOS .zip counts macOS in-app updates. .exe and .AppImage count installs and',
    '  in-app updates together. Update checks count every check of a running install, at launch',
    '  and every 4 hours, so they follow how many installs are running.',
    ...table(['Week of', '.dmg', '.exe', '.AppImage', 'macOS updates', 'Update checks'], rows),
  ]
}

function fetchTotal(fetches: readonly InstallScriptFetches[]) {
  return String(fetches.reduce((sum, item) => sum + item.fetches, 0))
}

function installScriptLines(fetches: readonly InstallScriptFetches[]) {
  const weeks = [...groupBy(fetches, (item) => weekOf(item.day))]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([week, group]) => [
      week,
      fetchTotal(group),
      fetchTotal(group.filter((item) => item.client === 'curl')),
      fetchTotal(group.filter((item) => item.ref !== '')),
    ])
  const refs = [...groupBy(fetches, (item) => (item.ref === '' ? '(no ref)' : item.ref))]
    .map(([ref, group]) => [ref, fetchTotal(group)])
    .sort(([, left], [, right]) => Number(right) - Number(left))
    .slice(0, MAX_SOURCES)
  return [
    'Install script fetches (curl -fsSL https://openwaggle.ai/install | bash)',
    '  One fetch is one download of the script, so re-runs, updates, CI and scripts count too.',
    '  ref is the ?ref= campaign tag of the command a post gave.',
    ...table(['Week of', 'Fetches', 'With curl', 'With a ref'], weeks),
    '',
    ...table(['ref', 'Fetches'], refs),
  ]
}

function visitSource(visit: WebsiteVisit) {
  if (visit.utmSource !== '') return visit.utmSource
  if (visit.referringDomain === DIRECT) return '(direct)'
  return visit.referringDomain === '' ? '(entered before the window)' : visit.referringDomain
}

function visitColumns(visits: readonly WebsiteVisit[]) {
  return [
    String(visits.length),
    String(visits.reduce((sum, visit) => sum + visit.pageviews, 0)),
    String(visits.filter((visit) => visit.installPageClicks > 0).length),
    String(visits.filter((visit) => visit.downloadActions > 0).length),
  ]
}

function websiteLines(visits: readonly WebsiteVisit[]) {
  const sources = [...groupBy(visits, (visit) => `${visitSource(visit)}\u0000${visit.utmCampaign}`)]
    .sort(([, left], [, right]) => right.length - left.length)
    .slice(0, MAX_SOURCES)
    .map(([key, group]) => [...key.split('\u0000'), ...visitColumns(group)])
  const weeks = [...groupBy(visits, (visit) => weekOf(visit.day))]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([week, group]) => [week, ...visitColumns(group)])
  const columns = ['Visitors', 'Page views', 'Opened install page', 'Downloaded']
  return [
    'openwaggle.ai, where one visitor is one browser on one UTC day',
    '  Source is the utm_source of the page the visit entered on, otherwise its referring domain.',
    '  Downloaded: visitors who clicked a release, asset or install-script link, or copied an',
    '  install command, on any page that day.',
    ...table(['Source', 'Campaign', ...columns], sources),
    '',
    ...table(['Week of', ...columns], weeks),
  ]
}

/** The whole report, as lines. */
export function reportLines(
  data: ReportData,
  input: { readonly days: number; readonly now: number },
) {
  const today = new Date(input.now).toISOString().slice(0, ISO_DAY_LENGTH)
  return [
    `OpenWaggle usage report for the ${String(input.days)} days to ${today} (UTC)`,
    '',
    ...appLines(data, today),
    '',
    ...downloadLines(data.downloads),
    '',
    ...installScriptLines(data.installScript),
    '',
    ...websiteLines(data.visits),
  ]
}

/** `--days N`, within 1 and `MAX_REPORT_DAYS`. */
export function reportDays(argv: readonly string[]) {
  const index = argv.indexOf('--days')
  if (index === -1) return DEFAULT_REPORT_DAYS
  const days = Number(argv[index + 1])
  if (!Number.isInteger(days) || days < 1 || days > MAX_REPORT_DAYS) {
    throw new Error(`--days takes a whole number from 1 to ${String(MAX_REPORT_DAYS)}.`)
  }
  return days
}

export async function runUsageStatsReport(options: {
  readonly fetch: ReportFetch
  readonly env: ReportEnvironment
  readonly log: (line: string) => void
  readonly argv: readonly string[]
  readonly now: number
}) {
  const days = reportDays(options.argv)
  const client = postHogQueries(options.env, options.fetch)
  if ('missing' in client) throw new Error(client.missing)
  const data = await readReportData(client.queries, days)
  for (const line of reportLines(data, { days, now: options.now })) options.log(line)
}

if (isInvokedDirectly(import.meta.url)) {
  void runUsageStatsReport({
    fetch: (url, init) => fetch(url, init),
    env: process.env,
    log: (line) => console.log(line),
    argv: process.argv,
    now: Date.now(),
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
