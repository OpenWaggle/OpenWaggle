import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { migrationRecordPath } from '../../../mcp/migration/migration-record'
import { holdProcessFileLock } from '../../../../test-support/held-process-file-lock'

// The shared setup gives this file a temporary HOME; the real migration runs against it here.
vi.unmock('../openwaggle-mcp-migration')
vi.mock('../../../../store/settings', () => ({
  getSettings: () => ({ projectPath: null, recentProjects: [], projectDisplayNames: {} }),
}))
vi.mock('../../../../store/session-details/workspace-root-authorization', () => ({
  listSessionWorkspaceRootPage: async () => [],
}))
vi.mock('../../../mcp/encrypted-mcp-secret-vault-service', () => ({
  resolveMcpVaultSecret: async () => {
    throw new Error('no vault in this test')
  },
}))

const { migrateOpenWaggleMcpFilesOnce } = await import('../openwaggle-mcp-migration')

/**
 * The intents beside the lock on `target`, by file name, without one still being written: an
 * intent is written to a `.tmp` file, then renamed.
 */
async function lockIntents(target: string) {
  return (await readdir(path.dirname(target))).filter(
    (name) => name.startsWith(`${path.basename(target)}.lock.intent-`) && !name.endsWith('.tmp'),
  )
}

/**
 * Waits, with no deadline but the test's, until a contender's intent, one not among `holders` (the
 * intents there before it started), is dated later than when the test first saw it: the contender
 * found the lock held and tried for it again after that date. The first date seen can fall within
 * its first try, so the wait can return after that one try; it does not prove a second. A test that
 * ended, timed out or failed, stops the wait, which then rejects.
 */
async function contenderTriedAfterFirstSeen(target: string, holders: readonly string[]) {
  let testEnded = false
  onTestFinished(() => {
    testEnded = true
  })
  const datedAt = async (name: string) =>
    (await stat(path.join(path.dirname(target), name)).catch(() => undefined))?.mtimeMs
  const until = async (check: () => Promise<boolean>) => {
    while (!(await check())) {
      if (testEnded) throw new Error('The test ended before the contender tried again')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  let contender: string | undefined
  await until(async () => {
    contender = (await lockIntents(target)).find((name) => !holders.includes(name))
    return contender !== undefined
  })
  let first: number | undefined
  await until(async () => {
    const at = contender === undefined ? undefined : await datedAt(contender)
    first ??= at
    return at !== undefined && first !== undefined && at > first
  })
}

describe('the MCP file migration across Host processes', () => {
  it('waits while another process holds the migration lock', async () => {
    const globalFile = path.join(homedir(), '.openwaggle', 'mcp.json')
    mkdirSync(path.dirname(globalFile), { recursive: true })
    writeFileSync(
      globalFile,
      JSON.stringify({ mcpServers: { fs: { command: 'fs', directTools: true } } }),
    )
    const recordPath = migrationRecordPath(homedir())
    const started: { migration?: Promise<unknown> } = {}
    // Registered before the holder's release, so it runs after it (last registered, first run):
    // the migration a failed assert left gets the lock then, and its outcome is handled here.
    onTestFinished(async () => {
      await started.migration?.catch(() => undefined)
    })
    const otherHost = holdProcessFileLock(recordPath)
    await otherHost.held
    // Read before the migration starts: the holder keeps its own intent while it holds the lock.
    const holders = await lockIntents(recordPath)

    const migration = migrateOpenWaggleMcpFilesOnce(null)
    started.migration = migration
    // However slow: once the migration has tried again after its first seen date, one that went
    // on without the lock would have written the record.
    await contenderTriedAfterFirstSeen(recordPath, holders)
    expect(existsSync(recordPath)).toBe(false)

    await otherHost.release()
    await migration
    expect(existsSync(recordPath)).toBe(true)
  })
})
