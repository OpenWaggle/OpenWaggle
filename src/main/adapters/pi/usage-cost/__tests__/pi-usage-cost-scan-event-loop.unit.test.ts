import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setImmediate } from 'node:timers'
import { afterEach, describe, expect, it } from 'vitest'
import { createPiUsageCostScanner } from '../pi-usage-cost-scanner'

const RECORDED_AT = '2026-10-14T08:01:00.000Z'
/** Enough records that one file spans many read chunks and many event-loop slices. */
const RECORD_COUNT = 20_000
/** Pads each record so a line crosses the 256 KiB chunk boundaries at varying offsets. */
const PROMPT_PADDING = 'é'.repeat(200)

function sessionFile(records: number) {
  const lines = [
    { type: 'session', id: 'session-large', cwd: '/tmp/project', timestamp: RECORDED_AT },
    ...Array.from({ length: records }, (_, index) => ({
      type: 'message',
      id: `a${index}`,
      parentId: null,
      timestamp: RECORDED_AT,
      message: {
        role: 'assistant',
        provider: 'anthropic',
        model: 'claude-test',
        content: PROMPT_PADDING,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
      },
    })),
  ]
  return lines.map((line) => `${JSON.stringify(line)}\n`).join('')
}

describe('a Usage & Cost scan in the Session Host', () => {
  let tempDir: string | null = null

  afterEach(async () => {
    if (tempDir !== null) await rm(tempDir, { recursive: true, force: true })
    tempDir = null
  })

  async function sessionsRoot() {
    tempDir = await mkdtemp(path.join(tmpdir(), 'usage-cost-event-loop-'))
    const projectDir = path.join(tempDir, '--tmp-project--')
    await mkdir(projectDir, { recursive: true })
    await writeFile(path.join(projectDir, 'large.jsonl'), sessionFile(RECORD_COUNT), 'utf8')
    return tempDir
  }

  it('reads every line of a file that spans many chunks, multibyte text included', async () => {
    const scanner = createPiUsageCostScanner({
      sessionsRoot: await sessionsRoot(),
      costEstimator: () => null,
    })

    const { sessions } = await scanner.collectSessions({ rangeStartMs: null })

    expect(sessions).toHaveLength(1)
    expect(sessions[0]?.buckets.map((bucket) => bucket.tokens.total)).toEqual([2 * RECORD_COUNT])
  })

  it('lets other work run between the lines of a large file', async () => {
    // A zero slice yields before every line, so the count does not depend on the machine's speed.
    const scanner = createPiUsageCostScanner({
      sessionsRoot: await sessionsRoot(),
      costEstimator: () => null,
      eventLoopSliceMs: 0,
    })
    let turns = 0
    let scanning = true
    const countTurns = () => {
      if (!scanning) return
      turns += 1
      setImmediate(countTurns)
    }
    setImmediate(countTurns)

    await scanner.collectSessions({ rangeStartMs: null })
    scanning = false

    expect(turns).toBeGreaterThanOrEqual(RECORD_COUNT)
  })

  it('parses each file once when the view asks for its totals and its sessions together', async () => {
    const scanner = createPiUsageCostScanner({
      sessionsRoot: await sessionsRoot(),
      costEstimator: () => null,
    })

    const [first, second] = await Promise.all([
      scanner.collectSessions({ rangeStartMs: null }),
      scanner.collectSessions({ rangeStartMs: null }),
    ])

    expect(first.stats.scannedFilesCached).toBe(0)
    expect(second.stats.scannedFilesCached).toBe(1)
    expect(second.sessions).toEqual(first.sessions)
  })
})
