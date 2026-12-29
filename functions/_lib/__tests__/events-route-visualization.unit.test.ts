import { USAGE_STATISTICS_VISUALIZATION_PACKAGES } from '../../../src/shared/usage-statistics/contract'
import { describe, expect, it } from 'vitest'
import { onlyEntry, send } from './events-test-support'
import { eventsBody, MemoryKeyValueStore, runFinished, YESTERDAY } from './test-support'

function visualizationShown(properties: object = {}, day = YESTERDAY) {
  return {
    name: 'visualization.shown',
    day,
    properties: { outcome: 'ok', skill_version: '1', ...properties },
  }
}

async function refused(body: BodyInit) {
  const store = new MemoryKeyValueStore()
  const sent = await send(body, { store })
  return { ...sent, store }
}

describe('POST /api/v1/events visualization.shown (ADR 0111)', () => {
  it('stores the outcome and one row per list item, never joined to another field', async () => {
    const { response, store } = await send(
      eventsBody([
        visualizationShown({
          outcome: 'errors',
          failure_kinds: ['script-error', 'request-refused'],
          phases: ['load'],
          error_types: ['TypeError', 'other'],
          error_categories: ['null-property-read', 'refused-request'],
          libraries: ['d3', 'other'],
          cdn_hosts: ['cdn.jsdelivr.net', 'other'],
          packages: ['d3', 'chart.js', 'other'],
          provider: 'anthropic',
          model: 'claude-opus-4-7',
        }),
        visualizationShown({ outcome: 'ended', end_reason: 'unresponsive' }),
        visualizationShown({ outcome: 'unavailable', unavailable_reason: 'missing' }),
      ]),
    )
    const { entry } = onlyEntry(store)

    expect(response).toEqual({ accepted: 3, rejected: 0 })
    expect(entry.c).toEqual(
      expect.arrayContaining([
        ['visualization.shown', '_count', '1', 3],
        ['visualization.shown', 'outcome', 'errors', 1],
        ['visualization.shown', 'outcome', 'ended', 1],
        ['visualization.shown', 'end_reason', 'unresponsive', 1],
        ['visualization.shown', 'unavailable_reason', 'missing', 1],
        ['visualization.shown', 'failure_kinds', 'script-error', 1],
        ['visualization.shown', 'error_categories', 'null-property-read', 1],
        ['visualization.shown', 'libraries', 'd3', 1],
        ['visualization.shown', 'packages', 'd3', 1],
        ['visualization.shown', 'packages', 'other', 1],
        ['visualization.shown', 'skill_version', '1', 3],
        ['visualization.shown', 'provider', 'anthropic', 1],
        ['visualization.shown', 'model', 'claude-opus-4-7', 1],
      ]),
    )
  })

  it('turns a provider or model outside the catalog into custom', async () => {
    const { store } = await send(
      eventsBody([
        visualizationShown({ provider: 'alice-private-ollama', model: 'acme-secret-finetune' }),
      ]),
    )
    const { entry } = onlyEntry(store)

    expect(entry.c).toEqual(
      expect.arrayContaining([
        ['visualization.shown', 'provider', 'custom', 1],
        ['visualization.shown', 'model', 'custom', 1],
      ]),
    )
    expect(JSON.stringify(entry)).not.toContain('acme-secret-finetune')
  })

  // An unknown property's name is not logged: the endpoint reports it as unpublished.
  it.each([
    [
      'a free-text outcome',
      { outcome: 'the chart threw Cannot read properties of null' },
      'outcome',
    ],
    ['an error message field', { message: 'x is not defined' }, '(unpublished)'],
    ['a URL field', { url: 'https://example.com/a?b=1' }, '(unpublished)'],
    ['a source path field', { source_path: '/Users/me/chart.html' }, '(unpublished)'],
    ['a Session id field', { session_id: 'abc' }, '(unpublished)'],
    ['an error type that is not published', { error_types: ['AcmeInternalError'] }, 'error_types'],
    ['a library that is not published', { libraries: ['acme-internal-lib'] }, 'libraries'],
    ['a CDN host that is not published', { cdn_hosts: ['intranet.acme.test'] }, 'cdn_hosts'],
    ['a URL in the packages', { packages: ['https://cdn.example.com/x.js'] }, 'packages'],
    ['a path in the packages', { packages: ['../../etc/passwd'] }, 'packages'],
    ['a package with a range version', { packages: ['d3@^7.0.0'] }, 'packages'],
    ['a published package with an exact version', { packages: ['d3@7.9.0'] }, 'packages'],
    ['a public package that is not published', { packages: ['left-pad'] }, 'packages'],
    ['a scoped private package name', { packages: ['acme/secret-sdk@1.0.0'] }, 'packages'],
    [
      'the ResizeObserver category, which the app no longer sends',
      { error_categories: ['resize-observer-loop'] },
      'error_categories',
    ],
    ['a skill version that is not published', { skill_version: '99' }, 'skill_version'],
    ['an end reason without an ended frame', { end_reason: 'navigated' }, 'end_reason'],
    [
      'an unavailable reason on a shown one',
      { unavailable_reason: 'missing' },
      'unavailable_reason',
    ],
    ['a repeated list item', { phases: ['load', 'load'] }, 'phases'],
    [
      'more than 32 packages',
      { packages: USAGE_STATISTICS_VISUALIZATION_PACKAGES.slice(0, 33) },
      'packages',
    ],
  ])('drops an event with %s', async (_label, properties, field) => {
    const { result, store } = await send(
      eventsBody([visualizationShown(properties), runFinished()]),
      {
        store: new MemoryKeyValueStore(),
      },
    )

    expect(result).toMatchObject({ outcome: 'accepted', accepted: 1, rejected: 1, field })
    expect(JSON.stringify(onlyEntry(store).entry)).not.toContain('visualization.shown')
  })

  it('needs an outcome and a skill version', async () => {
    const { skill_version: _skill, ...withoutSkill } = visualizationShown().properties
    const { outcome: _outcome, ...withoutOutcome } = visualizationShown().properties

    for (const properties of [withoutSkill, withoutOutcome]) {
      const { result } = await refused(
        eventsBody([{ name: 'visualization.shown', day: YESTERDAY, properties }]),
      )
      expect(result).toMatchObject({ outcome: 'rejected', accepted: 0, rejected: 1 })
    }
  })

  it('accepts a day of up to 100 visualizations beside a full day of Run events', async () => {
    const { result } = await send(
      eventsBody([
        ...Array.from({ length: 150 }, () => runFinished()),
        ...Array.from({ length: 100 }, () => visualizationShown()),
      ]),
    )

    expect(result).toMatchObject({ outcome: 'accepted', accepted: 250, rejected: 0 })
  })

  it('refuses more than 100 visualizations whole and stores nothing', async () => {
    const { result, store } = await refused(
      eventsBody(Array.from({ length: 101 }, () => visualizationShown())),
    )

    expect(result).toMatchObject({
      outcome: 'rejected',
      accepted: 0,
      rejected: 101,
      field: 'events',
    })
    expect(store.writes).toEqual([])
  })
})
