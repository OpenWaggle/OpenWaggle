import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPiUsageCostScanner, type UsageCostCatalog } from '../pi-usage-cost-scanner'
import { createFileUsageCostSummaryStore, type UsageCostSummaryStore } from '../pi-usage-cost-files'

const FINGERPRINT = { parserVersion: 1, timeZone: 'Europe/Madrid' }

function sessionText(totalTokens: number) {
  return [
    {
      type: 'session',
      id: 'session-1',
      cwd: '/tmp/project',
      timestamp: '2026-10-14T08:00:00.000Z',
    },
    {
      type: 'message',
      id: 'a1',
      parentId: null,
      timestamp: '2026-10-14T08:01:00.000Z',
      message: {
        role: 'assistant',
        provider: 'anthropic',
        model: 'claude-test',
        content: 'a prompt that must never be stored',
        usage: { input: totalTokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens },
      },
    },
  ]
    .map((line) => `${JSON.stringify(line)}\n`)
    .join('')
}

describe('Usage & Cost summaries kept between Host runs', () => {
  let tempDir: string | null = null

  afterEach(async () => {
    if (tempDir !== null) await rm(tempDir, { recursive: true, force: true })
    tempDir = null
  })

  async function setUp() {
    tempDir = await mkdtemp(path.join(tmpdir(), 'usage-cost-summaries-'))
    const sessionsRoot = path.join(tempDir, 'sessions')
    const folder = path.join(sessionsRoot, '--tmp-project--')
    await mkdir(folder, { recursive: true })
    await writeFile(path.join(folder, 'a.jsonl'), sessionText(7), 'utf8')
    return {
      sessionsRoot,
      folder,
      storeFile: path.join(tempDir, 'usage-cost', 'session-summaries.json'),
    }
  }

  /** A store whose saves the test can count and wait for: the scan writes after it answers. */
  function observed(store: UsageCostSummaryStore) {
    const save = vi.fn(store.save)
    const settled = async (count: number) => {
      await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(count))
      await save.mock.results[count - 1]?.value
    }
    return { store: { load: store.load, save }, save, settled }
  }

  function scanner(sessionsRoot: string, summaryStore: UsageCostSummaryStore) {
    return createPiUsageCostScanner({ sessionsRoot, costEstimator: () => null, summaryStore })
  }

  const scan = (target: ReturnType<typeof scanner>) =>
    target.collectSessions({ rangeStartMs: null })

  it('lets a later Host run reuse every unchanged file without reading it', async () => {
    const { sessionsRoot, storeFile } = await setUp()
    const first = observed(createFileUsageCostSummaryStore(storeFile, FINGERPRINT))
    expect((await scan(scanner(sessionsRoot, first.store))).stats.scannedFilesCached).toBe(0)
    await first.settled(1)
    expect(await readFile(storeFile, 'utf8')).not.toContain('a prompt that must never be stored')

    const restarted = scanner(sessionsRoot, createFileUsageCostSummaryStore(storeFile, FINGERPRINT))
    const again = await scan(restarted)
    expect(again.stats.scannedFilesCached).toBe(1)
    expect(again.sessions[0]?.buckets[0]?.tokens.total).toBe(7)
  })

  it('reads every file again after the parser or the time zone changed', async () => {
    const { sessionsRoot, storeFile } = await setUp()
    const first = observed(createFileUsageCostSummaryStore(storeFile, FINGERPRINT))
    await scan(scanner(sessionsRoot, first.store))
    await first.settled(1)

    for (const fingerprint of [
      { ...FINGERPRINT, parserVersion: FINGERPRINT.parserVersion + 1 },
      { ...FINGERPRINT, timeZone: 'America/New_York' },
    ]) {
      // Each run leaves the stored file as it was: its own save is not awaited here.
      const store = createFileUsageCostSummaryStore(storeFile, fingerprint)
      const changed = scanner(sessionsRoot, { load: store.load, save: async () => {} })
      expect((await scan(changed)).stats.scannedFilesCached).toBe(0)
    }
  })

  // An estimate of 0 (a model Pi prices at 0) must still be read again once the price changes.
  it.each([0.01, 0])(
    'after a Pi update, reads again only the sessions whose model changed price (estimate %s)',
    async (estimate) => {
      const { sessionsRoot, folder, storeFile } = await setUp()
      // a.jsonl uses claude-test; b.jsonl uses another model whose price stays.
      await writeFile(
        path.join(folder, 'b.jsonl'),
        sessionText(5).replaceAll('claude-test', 'claude-other'),
        'utf8',
      )
      const catalogWith = (testPrice: string) => {
        const catalog: UsageCostCatalog = {
          model: (_provider, modelId) => ({
            price: modelId === 'claude-test' ? testPrice : 'steady',
            name: modelId,
          }),
        }
        return catalog
      }
      const reading = (testPrice: string, store: UsageCostSummaryStore) =>
        createPiUsageCostScanner({
          sessionsRoot,
          costEstimator: () => estimate,
          catalog: catalogWith(testPrice),
          summaryStore: store,
        })
      const first = observed(createFileUsageCostSummaryStore(storeFile, FINGERPRINT))
      await scan(reading('1', first.store))
      await first.settled(1)

      const same = createFileUsageCostSummaryStore(storeFile, FINGERPRINT)
      const unchanged = reading('1', { load: same.load, save: async () => {} })
      expect((await scan(unchanged)).stats.scannedFilesCached).toBe(2)

      const repriced = createFileUsageCostSummaryStore(storeFile, FINGERPRINT)
      const updated = reading('2', { load: repriced.load, save: async () => {} })
      expect((await scan(updated)).stats.scannedFilesCached).toBe(1)
    },
  )

  it('starts from nothing when the stored file is not valid', async () => {
    const { sessionsRoot, storeFile } = await setUp()
    await mkdir(path.dirname(storeFile), { recursive: true })
    await writeFile(storeFile, '{"version":1,"entries":"nope"}', 'utf8')
    const replaced = observed(createFileUsageCostSummaryStore(storeFile, FINGERPRINT))
    const result = await scan(scanner(sessionsRoot, replaced.store))
    await replaced.settled(1)
    expect(result.stats.scannedFilesCached).toBe(0)
    expect(result.sessions).toHaveLength(1)
  })

  it('writes again after a failed save, and not again once a save succeeded', async () => {
    const { sessionsRoot, folder } = await setUp()
    const sizes: number[] = []
    const failing = observed({
      load: async () => new Map(),
      save: async (entries) => {
        sizes.push(entries.size)
      },
    })
    failing.save.mockRejectedValueOnce(new Error('disk full'))
    const target = scanner(sessionsRoot, failing.store)
    await scan(target)
    await vi.waitFor(() => expect(failing.save).toHaveBeenCalledTimes(1))
    await scan(target)
    await failing.settled(2)

    // Nothing changed, so this scan saves nothing; the new file's save then follows the retry's.
    await scan(target)
    await writeFile(path.join(folder, 'b.jsonl'), sessionText(2), 'utf8')
    await scan(target)
    await failing.settled(3)
    expect(sizes).toEqual([1, 2])
  })

  const canMakeUnreadable = process.platform !== 'win32' && process.getuid?.() !== 0

  // Runs on macOS and Linux as a normal user: root reads every folder, and Windows has no mode
  // bits to take away.
  it.runIf(canMakeUnreadable)('keeps the summaries of a folder it failed to read', async () => {
    const { sessionsRoot, folder } = await setUp()
    const sizes: number[] = []
    const watched = observed({
      load: async () => new Map(),
      save: async (entries) => {
        sizes.push(entries.size)
      },
    })
    const target = scanner(sessionsRoot, watched.store)
    await scan(target)
    await watched.settled(1)

    await chmod(folder, 0o000)
    try {
      expect((await scan(target)).sessions).toHaveLength(0)
    } finally {
      await chmod(folder, 0o755)
    }
    // A new file makes the next scan save; a save of the failed read would come before it.
    await writeFile(path.join(folder, 'c.jsonl'), sessionText(2), 'utf8')
    const after = await scan(target)
    expect(after.stats.scannedFilesCached).toBe(1)
    await watched.settled(2)
    expect(sizes).toEqual([1, 2])
  })
})
