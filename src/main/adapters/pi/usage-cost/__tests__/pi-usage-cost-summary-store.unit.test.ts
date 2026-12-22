import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createPiUsageCostScanner } from '../pi-usage-cost-scanner'
import { createFileUsageCostSummaryStore } from '../pi-usage-cost-summary-store'

const FINGERPRINT = { piVersion: '1.2.3', timeZone: 'Europe/Madrid' }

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
    await mkdir(path.join(sessionsRoot, '--tmp-project--'), { recursive: true })
    await writeFile(path.join(sessionsRoot, '--tmp-project--', 'a.jsonl'), sessionText(7), 'utf8')
    return { sessionsRoot, storeFile: path.join(tempDir, 'usage-cost', 'session-summaries.json') }
  }

  /** The store writes after the answer; the next scan waits for the scan before it, not the write. */
  async function scanAndSettle(scanner: ReturnType<typeof createPiUsageCostScanner>) {
    const result = await scanner.collectSessions({ rangeStartMs: null })
    await new Promise((resolve) => setTimeout(resolve, 50))
    return result
  }

  it('lets a later Host run reuse every unchanged file without reading it', async () => {
    const { sessionsRoot, storeFile } = await setUp()
    const store = () => createFileUsageCostSummaryStore(storeFile, FINGERPRINT)

    const first = createPiUsageCostScanner({
      sessionsRoot,
      costEstimator: () => null,
      summaryStore: store(),
    })
    expect((await scanAndSettle(first)).stats.scannedFilesCached).toBe(0)

    const stored = await readFile(storeFile, 'utf8')
    expect(stored).not.toContain('a prompt that must never be stored')

    const restarted = createPiUsageCostScanner({
      sessionsRoot,
      costEstimator: () => null,
      summaryStore: store(),
    })
    const again = await scanAndSettle(restarted)
    expect(again.stats.scannedFilesCached).toBe(1)
    expect(again.sessions[0]?.buckets[0]?.tokens.total).toBe(7)
  })

  it('reads every file again after Pi or the time zone changed', async () => {
    const { sessionsRoot, storeFile } = await setUp()
    const first = createPiUsageCostScanner({
      sessionsRoot,
      costEstimator: () => null,
      summaryStore: createFileUsageCostSummaryStore(storeFile, FINGERPRINT),
    })
    await scanAndSettle(first)

    for (const fingerprint of [
      { ...FINGERPRINT, piVersion: '1.2.4' },
      { ...FINGERPRINT, timeZone: 'America/New_York' },
    ]) {
      const scanner = createPiUsageCostScanner({
        sessionsRoot,
        costEstimator: () => null,
        summaryStore: createFileUsageCostSummaryStore(storeFile, fingerprint),
      })
      expect((await scanAndSettle(scanner)).stats.scannedFilesCached).toBe(0)
    }
  })

  it('starts from nothing when the stored file is not valid', async () => {
    const { sessionsRoot, storeFile } = await setUp()
    await mkdir(path.dirname(storeFile), { recursive: true })
    await writeFile(storeFile, '{"version":1,"entries":"nope"}', 'utf8')
    const scanner = createPiUsageCostScanner({
      sessionsRoot,
      costEstimator: () => null,
      summaryStore: createFileUsageCostSummaryStore(storeFile, FINGERPRINT),
    })
    const result = await scanAndSettle(scanner)
    expect(result.stats.scannedFilesCached).toBe(0)
    expect(result.sessions).toHaveLength(1)
  })
})
