import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPiUsageCostScanner } from '../pi-usage-cost-scanner'

/** The file the listing saw and that is gone by the time the scan parses it. */
const GONE = 'gone.jsonl'

vi.mock('../pi-usage-cost-parse', async (importOriginal) => {
  const original = await importOriginal<typeof import('../pi-usage-cost-parse')>()
  return {
    ...original,
    parseSessionFile: (
      ...[file, estimateCost, pause]: Parameters<typeof original.parseSessionFile>
    ) =>
      // Parse a path that does not exist, so the error is the one a deleted file gives.
      original.parseSessionFile(
        file.endsWith(GONE) ? `${file}.deleted` : file,
        estimateCost,
        pause,
      ),
  }
})

const SESSION = [
  { type: 'session', id: 'kept', cwd: '/tmp/project', timestamp: '2026-10-14T08:00:00.000Z' },
  {
    type: 'message',
    id: 'a1',
    parentId: null,
    timestamp: '2026-10-14T08:01:00.000Z',
    message: {
      role: 'assistant',
      provider: 'anthropic',
      model: 'claude-test',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
    },
  },
]
  .map((line) => `${JSON.stringify(line)}\n`)
  .join('')

describe('a Usage & Cost scan while Pi removes a session', () => {
  let tempDir: string | null = null

  afterEach(async () => {
    if (tempDir !== null) await rm(tempDir, { recursive: true, force: true })
    tempDir = null
  })

  it('leaves out a file deleted after the listing and answers with the rest', async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'usage-cost-deleted-'))
    const folder = path.join(tempDir, '--tmp-project--')
    await mkdir(folder, { recursive: true })
    await writeFile(path.join(folder, 'kept.jsonl'), SESSION, 'utf8')
    await writeFile(path.join(folder, GONE), SESSION, 'utf8')

    const scanner = createPiUsageCostScanner({ sessionsRoot: tempDir, costEstimator: () => null })
    const { sessions, stats } = await scanner.collectSessions({ rangeStartMs: null })

    expect(stats.scannedFiles).toBe(2)
    expect(sessions.map((session) => session.file)).toEqual([path.join(folder, 'kept.jsonl')])
  })
})
