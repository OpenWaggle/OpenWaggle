import lifecycleFs from 'node:fs/promises'
import lifecycleOs from 'node:os'
import lifecyclePath from 'node:path'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '../session-details'
import { runStoreEffect } from '../store-runtime'
import { forgetTurnTotals } from '../turn-checkpoint-totals'
import {
  deleteTurnCheckpointsForSession,
  getTurnDiff,
  getTurnDiffFiles,
  listTurnCheckpoints,
  listTurnDiffFiles,
  pruneTurnCheckpoints,
  recordTurnCheckpoint,
  setTurnCheckpointAnchor,
} from '../turn-checkpoints'

const { state, getPathMock } = vi.hoisted(() => ({
  state: { userDataDir: '' },
  getPathMock: vi.fn(() => ''),
}))

getPathMock.mockImplementation(() => state.userDataDir)

vi.mock('electron', () => ({
  app: { getPath: getPathMock },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

beforeEach(async () => {
  state.userDataDir = await lifecycleFs.mkdtemp(
    lifecyclePath.join(lifecycleOs.tmpdir(), 'ow-turn-checkpoints-'),
  )
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
})

afterEach(async () => {
  const tmpDir = state.userDataDir
  const { resetAppRuntimeForTests } = await import('../../runtime')
  await resetAppRuntimeForTests()
  await lifecycleFs.rm(tmpDir, { recursive: true, force: true })
})

const DIFF_A = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -0,0 +1,1 @@
+alpha
`
const DIFF_B = `diff --git a/b.ts b/b.ts
--- a/b.ts
+++ b/b.ts
@@ -1,1 +1,1 @@
+beta
-old
`

/** A binary file changed in place, as Git prints it. */
const BINARY_DIFF = `diff --git a/img.png b/img.png
index 00ffac9..3472ad8 100644
Binary files a/img.png and b/img.png differ
`

/** What an older build left: totals its parser counted, which the rows' parser no longer gives. */
async function storeTotals(sessionId: SessionId, turnId: string, totals: { diff?: string }) {
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        UPDATE turn_checkpoints
        SET insertions = 7, deletions = 9, diff = COALESCE(${totals.diff ?? null}, diff),
          created_at = created_at + ${totals.diff === undefined ? 0 : 1}
        WHERE session_id = ${sessionId} AND turn_id = ${turnId}
      `
    }),
  )
}

/** The picker's label for each Turn, and the sum of the rows under it. */
async function labelsAndRows(sessionId: SessionId) {
  const summaries = await listTurnCheckpoints(sessionId)
  const files = await listTurnDiffFiles(
    sessionId,
    summaries.map((summary) => summary.turnId),
  )
  return summaries.map((summary) => {
    const rows = files[summary.turnId] ?? []
    return {
      label: [summary.insertions, summary.deletions],
      rows: [
        rows.reduce((total, row) => total + row.additions, 0),
        rows.reduce((total, row) => total + row.deletions, 0),
      ],
    }
  })
}

async function makeSession(suffix: string) {
  const session = await createSession({
    projectPath: `/tmp/turn-${suffix}`,
    piSessionId: `pi-turn-${suffix}`,
    piSessionFile: `/tmp/pi-turn-${suffix}.jsonl`,
  })
  return SessionId(String(session.id))
}

describe('turn checkpoints store', () => {
  it('records a checkpoint and computes the turn diff with parsed summary', async () => {
    const sessionId = await makeSession('record')
    await recordTurnCheckpoint({ sessionId, turnId: 'turn-1', diff: DIFF_B })

    const diff = await getTurnDiff(sessionId, 'turn-1')
    expect(diff).not.toBeNull()
    expect(diff?.insertions).toBe(1)
    expect(diff?.deletions).toBe(1)
    expect(diff?.files).toEqual([{ path: 'b.ts', additions: 1, deletions: 1 }])
  })

  it('round-trips started_at and records checkpoints without file changes', async () => {
    const sessionId = await makeSession('started-at')
    await recordTurnCheckpoint({
      sessionId,
      turnId: 'turn-1',
      diff: '',
      startedAt: 1_700_000_000_000,
    })

    const [summary] = await listTurnCheckpoints(sessionId)
    expect(summary?.startedAt).toBe(1_700_000_000_000)

    const diffFiles = await getTurnDiffFiles(sessionId, 'turn-1')
    expect(diffFiles).toEqual([])
  })

  it('lists checkpoints in capture (insertion) order', async () => {
    const sessionId = await makeSession('list')
    await recordTurnCheckpoint({ sessionId, turnId: 'turn-1', diff: DIFF_A })
    await recordTurnCheckpoint({ sessionId, turnId: 'turn-2', diff: DIFF_B })

    const summaries = await listTurnCheckpoints(sessionId)
    expect(summaries.map((s) => s.turnId)).toEqual(['turn-1', 'turn-2'])
    expect(summaries.map((s) => s.turnIndex)).toEqual([0, 1])
  })

  it('keeps strictly increasing turn_index across many turns (no collapse after retention)', async () => {
    const sessionId = await makeSession('idx')
    for (let i = 0; i < 5; i += 1) {
      await recordTurnCheckpoint({ sessionId, turnId: `t${String(i)}`, diff: DIFF_A })
    }
    const summaries = await listTurnCheckpoints(sessionId)
    expect(summaries.map((s) => s.turnIndex)).toEqual([0, 1, 2, 3, 4])
  })

  it('records and surfaces the transcript anchor node id', async () => {
    const sessionId = await makeSession('anchor')
    await recordTurnCheckpoint({ sessionId, turnId: 'turn-1', diff: DIFF_A })
    await setTurnCheckpointAnchor(sessionId, 'turn-1', 'node-42')
    const summaries = await listTurnCheckpoints(sessionId)
    expect(summaries[0]?.anchorNodeId).toBe('node-42')
  })

  it('prunes to the most recent N checkpoints (retention)', async () => {
    const sessionId = await makeSession('prune')
    await recordTurnCheckpoint({ sessionId, turnId: 't0', diff: DIFF_A })
    await recordTurnCheckpoint({ sessionId, turnId: 't1', diff: DIFF_A })
    await recordTurnCheckpoint({ sessionId, turnId: 't2', diff: DIFF_A })

    await pruneTurnCheckpoints(sessionId, 2)
    const summaries = await listTurnCheckpoints(sessionId)
    expect(summaries.map((s) => s.turnId)).toEqual(['t1', 't2'])
  })

  it('deletes all checkpoints for a session (retention on delete)', async () => {
    const sessionId = await makeSession('delete')
    await recordTurnCheckpoint({ sessionId, turnId: 't0', diff: DIFF_A })
    await deleteTurnCheckpointsForSession(sessionId)
    expect(await listTurnCheckpoints(sessionId)).toEqual([])
  })

  it('upserts a checkpoint for a repeated turn id', async () => {
    const sessionId = await makeSession('upsert')
    await recordTurnCheckpoint({ sessionId, turnId: 't0', diff: DIFF_A })
    await recordTurnCheckpoint({ sessionId, turnId: 't0', diff: DIFF_B })
    const summaries = await listTurnCheckpoints(sessionId)
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject({ turnId: 't0', insertions: 1, deletions: 1 })
  })

  // Derived when the stored patch is read, so a Turn recorded before the field existed has it too.
  it('says which files of a Turn are binary when it reads them', async () => {
    const sessionId = await makeSession('binary')
    await recordTurnCheckpoint({ sessionId, turnId: 'turn-1', diff: `${DIFF_A}${BINARY_DIFF}` })
    const expected = [
      { path: 'a.ts', additions: 1, deletions: 0 },
      { path: 'img.png', additions: 0, deletions: 0, binary: true },
    ]

    await expect(getTurnDiffFiles(sessionId, 'turn-1')).resolves.toEqual(expected)
    await expect(listTurnDiffFiles(sessionId, ['turn-1'])).resolves.toEqual({ 'turn-1': expected })
  })

  // An older build's parser counted the totals the picker showed: (+0 -0) over a row with +1 -1.
  it('gives the picker the totals of the rows under it for a Turn an older build recorded', async () => {
    const sessionId = await makeSession('old-totals')
    await recordTurnCheckpoint({ sessionId, turnId: 'turn-1', diff: `${DIFF_A}${BINARY_DIFF}` })
    await recordTurnCheckpoint({ sessionId, turnId: 'turn-2', diff: DIFF_B })
    await storeTotals(sessionId, 'turn-1', {})
    await storeTotals(sessionId, 'turn-2', {})
    // As a process that has read neither patch yet.
    forgetTurnTotals(sessionId)

    await expect(labelsAndRows(sessionId)).resolves.toEqual([
      { label: [1, 0], rows: [1, 0] },
      { label: [1, 1], rows: [1, 1] },
    ])
    await expect(getTurnDiff(sessionId, 'turn-1')).resolves.toMatchObject({
      insertions: 1,
      deletions: 0,
    })
  })

  // The totals of a listing are kept for later ones, so a Turn written again must not keep its old.
  it('gives the totals of the patch a Turn holds after it is written again', async () => {
    const sessionId = await makeSession('rewritten')
    await recordTurnCheckpoint({ sessionId, turnId: 'turn-1', diff: DIFF_A })
    await expect(labelsAndRows(sessionId)).resolves.toEqual([{ label: [1, 0], rows: [1, 0] }])

    await recordTurnCheckpoint({ sessionId, turnId: 'turn-1', diff: DIFF_B })
    await expect(labelsAndRows(sessionId)).resolves.toEqual([{ label: [1, 1], rows: [1, 1] }])

    // As an older build writes it: its own totals, a later creation time.
    await storeTotals(sessionId, 'turn-1', { diff: `${DIFF_A}${DIFF_B}` })
    await expect(labelsAndRows(sessionId)).resolves.toEqual([{ label: [2, 1], rows: [2, 1] }])
  })
})
