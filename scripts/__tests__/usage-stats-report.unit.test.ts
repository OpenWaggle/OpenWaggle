import { describe, expect, it } from 'vitest'
import { DayTotals } from '../usage-stats-report-app'
import { reportDays, runUsageStatsReport } from '../usage-stats-report'
import type { QueryCell } from '../usage-stats-report-posthog'

const QUERY_URL = 'https://eu.posthog.com/api/projects/123/query/'
const ENV = { POSTHOG_PERSONAL_API_KEY: 'phx_test', POSTHOG_PROJECT_ID: '123' }
const NOW = Date.parse('2026-12-09T10:00:00Z')

type Rows = readonly (readonly QueryCell[])[]

/** Published totals as the flush sends them: `[day, event, field, value, count]`. */
const APP: Rows = [
  // A small week: event totals only, every breakdown withheld.
  ['2026-11-23', 'endpoint.requests', '_count', '1', 3],
  ['2026-11-23', 'install.active', '_count', '1', 2],
  ['2026-11-23', 'install.new', '_count', '1', 1],
  ['2026-11-23', 'install.onboarding', '_count', '1', 1],
  ['2026-11-24', 'endpoint.requests', '_count', '1', 2],
  ['2026-11-24', 'install.active', '_count', '1', 2],
  ['2026-11-24', 'app.opened', '_count', '1', 5],
  ['2026-11-24', 'run.finished', '_count', '1', 7],
  // A day with enough installs for breakdowns, published by two flushes.
  ['2026-12-01', 'endpoint.requests', '_count', '1', 12],
  ['2026-12-01', 'install.active', '_count', '1', 10],
  ['2026-12-01', 'install.active', 'first_this_week', 'true', 4],
  ['2026-12-01', 'install.active', 'first_this_week', 'true', 2],
  ['2026-12-01', 'install.active', 'first_this_week', 'false', 4],
  ['2026-12-01', 'install.active', 'first_this_month', 'true', 10],
  ['2026-12-01', 'install.active', 'install_age', '0-7d', 5],
  ['2026-12-01', 'install.active', 'install_age', '(other)', 5],
  ['2026-12-01', 'install.new', '_count', '1', 2],
  ['2026-12-01', 'install.onboarding', '_count', '1', 6],
  ['2026-12-01', 'install.onboarding', 'provider_within_first_day', 'true', 6],
  ['2026-12-01', 'install.onboarding', 'project_within_first_day', 'true', 5],
  ['2026-12-01', 'install.onboarding', 'project_within_first_day', '(other)', 1],
  ['2026-12-01', 'install.onboarding', 'run_within_first_day', 'false', 6],
]

/** Weekly and monthly totals, filed on the period's first day. */
const PERIODS: Rows = [
  ['2026-11-23', 'weekly.install.active', '_count', '1', 3],
  ['2026-11-23', 'weekly.install.new', '_count', '1', 6],
  ['2026-11-23', 'weekly.install.new', 'os', 'darwin', 5],
  ['2026-11-23', 'weekly.install.new', 'os', '(other)', 1],
  ['2026-11-23', 'weekly.install.onboarding', '_count', '1', 5],
  ['2026-11-23', 'weekly.install.onboarding', 'run_within_first_day', 'true', 5],
  ['2026-11-23', 'weekly.install.onboarding', 'heard_from', 'hacker_news', 5],
  ['2026-11-01', 'monthly.install.active', '_count', '1', 4],
]

const DOWNLOADS: Rows = [
  ['2026-11-24', 'dmg', 3],
  ['2026-11-24', 'update_check', 40],
  ['2026-12-01', 'dmg', 2],
  ['2026-12-01', 'mac_zip', 4],
  ['2026-12-01', 'exe', 1],
]

/** One row per visitor key: day, utm_source, utm_campaign, referring domain, then counts. */
const VISITS: Rows = [
  ['2026-11-24', 'hn', 'launch', '$direct', 3, 1, 1],
  ['2026-11-24', 'hn', 'launch', '$direct', 1, 0, 0],
  ['2026-12-01', '', '', 'www.google.com', 2, 1, 0],
  ['2026-12-01', '', '', '$direct', 1, 0, 1],
  ['2026-12-01', '', '', '', 1, 0, 0],
]

/** Install script fetches: day, ref, client, fetches. */
const FETCHES: Rows = [
  ['2026-11-24', 'hn', 'curl', 4],
  ['2026-11-24', '', 'curl', 2],
  ['2026-12-01', '', 'other', 1],
]

const ANSWERS: Readonly<Record<string, Rows>> = {
  'usage report: app totals': APP,
  'usage report: install script': FETCHES,
  'usage report: downloads': DOWNLOADS,
  'usage report: website visits': VISITS,
}

function posthog(
  answer: (name: string) => Response = (name) => Response.json({ results: ANSWERS[name] }),
) {
  const requests: { url: string; authorization: string | null; name: string; query: string }[] = []
  const fetch = async (url: string, init: RequestInit) => {
    const body: { name: string; query: { query: string } } = JSON.parse(
      typeof init.body === 'string' ? init.body : '',
    )
    requests.push({
      url,
      authorization: new Headers(init.headers).get('Authorization'),
      name: body.name,
      query: body.query.query,
    })
    return answer(body.name)
  }
  return { fetch, requests }
}

async function report(argv: readonly string[] = [], app: Rows = APP) {
  const { fetch, requests } = posthog((name) =>
    Response.json({ results: name === 'usage report: app totals' ? app : ANSWERS[name] }),
  )
  const lines: string[] = []
  await runUsageStatsReport({ fetch, env: ENV, log: (line) => lines.push(line), argv, now: NOW })
  return { lines, requests }
}

/** The cells of the table row that starts with `first`; columns are two or more spaces apart. */
function row(lines: readonly string[], first: string, after = '') {
  const start = after === '' ? 0 : lines.findIndex((line) => line.includes(after))
  const line = lines.slice(start).find((candidate) => candidate.trim().startsWith(`${first}  `))
  return line?.trim().split(/\s{2,}/u)
}

describe('usage statistics report', () => {
  it('reads the EU project with the personal key, over the requested days', async () => {
    const { requests } = await report(['--days', '14'])

    expect(requests.map(({ url, authorization, name }) => [url, authorization, name])).toEqual([
      [QUERY_URL, 'Bearer phx_test', 'usage report: app totals'],
      [QUERY_URL, 'Bearer phx_test', 'usage report: downloads'],
      [QUERY_URL, 'Bearer phx_test', 'usage report: website visits'],
      [QUERY_URL, 'Bearer phx_test', 'usage report: install script'],
    ])
    expect(requests.every(({ query }) => query.includes('INTERVAL 14 DAY'))).toBe(true)
  })

  it('prints daily totals and how old the latest published day is', async () => {
    const { lines } = await report()

    expect(lines[0]).toBe('OpenWaggle usage report for the 35 days to 2026-12-09 (UTC)')
    expect(
      lines.some((line) => line.includes('Latest published day: 2026-12-01, 8 days ago.')),
    ).toBe(true)
    expect(row(lines, '2026-11-24')).toEqual(['2026-11-24', '2', '2', '0', '0', '5', '7', '0'])
  })

  it('gives weekly and monthly actives exactly when published, otherwise as a range', async () => {
    const { lines } = await report()

    expect(row(lines, '2026-11-23', 'By ISO week')).toEqual([
      '2026-11-23',
      '2',
      '3-5',
      '2-4',
      '1',
      '1',
      'withheld',
      'withheld',
      'withheld',
      'withheld',
    ])
    expect(row(lines, '2026-11-30', 'By ISO week')).toEqual([
      '2026-11-30',
      '1',
      '12',
      '6',
      '2',
      '6',
      '6',
      '5',
      '0',
      '0-7d 5, 8-30d withheld, 31-90d withheld, 91-365d withheld, >365d withheld',
    ])
    expect(row(lines, '2026-11', 'By month')).toEqual(['2026-11', '2', '3-5', '2-4', '1'])
    expect(row(lines, '2026-12', 'By month')).toEqual(['2026-12', '1', '12', '10', '2'])
  })

  it('takes actives, onboarding and new installs from the weekly and monthly totals', async () => {
    const { lines } = await report([], [...APP, ...PERIODS])

    expect(row(lines, '2026-11-23', 'By ISO week')).toEqual([
      '2026-11-23',
      '2',
      '3-5',
      '3',
      '1',
      '5',
      'withheld',
      'withheld',
      '5',
      'withheld',
    ])
    expect(row(lines, '2026-11', 'By month')).toEqual(['2026-11', '2', '3-5', '4', '1'])
    expect(row(lines, '2026-11-23', 'New installs and first days')).toEqual([
      '2026-11-23',
      'darwin 5, (other) 1',
      'withheld',
      'hacker_news 5',
    ])
  })

  it('counts install script fetches by week and campaign tag', async () => {
    const { lines } = await report()

    expect(row(lines, '2026-11-23', 'Install script fetches')).toEqual([
      '2026-11-23',
      '6',
      '6',
      '4',
    ])
    expect(row(lines, '2026-11-30', 'Install script fetches')).toEqual([
      '2026-11-30',
      '1',
      '0',
      '0',
    ])
    expect(row(lines, 'hn', 'Install script fetches')).toEqual(['hn', '4'])
    expect(row(lines, '(no ref)', 'Install script fetches')).toEqual(['(no ref)', '3'])
  })

  it('adds up release downloads by week and kind', async () => {
    const { lines } = await report()

    expect(row(lines, '2026-11-23', 'GitHub release downloads')).toEqual([
      '2026-11-23',
      '3',
      '0',
      '0',
      '0',
      '40',
    ])
    expect(row(lines, '2026-11-30', 'GitHub release downloads')).toEqual([
      '2026-11-30',
      '2',
      '1',
      '0',
      '4',
      '0',
    ])
  })

  it('attributes website visitors and downloads to their campaign or referrer', async () => {
    const { lines } = await report()

    expect(row(lines, 'hn', 'openwaggle.ai, where')).toEqual(['hn', 'launch', '2', '4', '1', '1'])
    expect(row(lines, 'www.google.com')).toEqual(['www.google.com', '1', '2', '1', '0'])
    expect(row(lines, '(direct)')).toEqual(['(direct)', '1', '1', '0', '1'])
    expect(row(lines, '(entered before the window)')).toEqual([
      '(entered before the window)',
      '1',
      '1',
      '0',
      '0',
    ])
    expect(row(lines, '2026-11-30', 'openwaggle.ai, where')).toEqual([
      '2026-11-30',
      '3',
      '4',
      '1',
      '1',
    ])
  })

  it.each([
    [{}, 'Set POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID.'],
    [
      { ...ENV, POSTHOG_PROJECT_ID: 'openwaggle' },
      'POSTHOG_PROJECT_ID must be the number in the project URL.',
    ],
  ])('refuses to run without usable settings: %j', async (env, message) => {
    const { fetch, requests } = posthog()
    const run = runUsageStatsReport({ fetch, env, log: () => undefined, argv: [], now: NOW })

    await expect(run).rejects.toThrow(message)
    expect(requests).toEqual([])
  })

  it.each([
    [
      () => new Response('{"detail":"no"}', { status: 403 }),
      'PostHog answered 403 to usage report: app totals',
    ],
    [() => Response.json({ results: [['2026-12-01', 'install.active']] }), 'unexpected shape'],
  ])('fails on a refused or unexpected answer', async (answer, message) => {
    const { fetch } = posthog(answer)
    const run = runUsageStatsReport({ fetch, env: ENV, log: () => undefined, argv: [], now: NOW })

    await expect(run).rejects.toThrow(message)
  })

  it.each([[[]], [['--days', '0']], [['--days', 'x']], [['--days', '401']]])(
    'takes --days from 1 to 400: %j',
    (argv) => {
      if (argv.length === 0) expect(reportDays(argv)).toBe(35)
      else expect(() => reportDays(argv)).toThrow('--days takes a whole number from 1 to 400.')
    },
  )
})

describe('withheld breakdowns', () => {
  function day(rows: Rows) {
    const totals = new DayTotals('2026-12-01')
    for (const [, event, field, value, total] of rows) {
      totals.add({
        day: '2026-12-01',
        event: String(event),
        field: String(field),
        value: String(value),
        total: Number(total),
      })
    }
    return totals
  }

  it.each([
    ['a published value is exact', [['', 'e', 'f', 'true', 5]], 5],
    ['a value missing beside (other) may hide in it', [['', 'e', 'f', '(other)', 5]], undefined],
    ['a value missing from a complete breakdown is zero', [['', 'e', 'f', 'false', 5]], 0],
    ['a dropped breakdown is withheld', [], undefined],
  ])('%s', (_name, rows: Rows, expected) => {
    expect(day([['', 'e', '_count', '1', 5], ...rows]).breakdown('e', 'f', 'true')).toBe(expected)
  })

  it('counts nothing for an event that did not happen', () => {
    expect(day([]).breakdown('e', 'f', 'true')).toBe(0)
  })
})
