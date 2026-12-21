import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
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
 * Waits, with no deadline but the test's, until `count` processes have an intent on the lock: a
 * test that ended, timed out or failed, stops the wait, which then rejects.
 */
async function intentsUntil(target: string, count: number) {
  let testEnded = false
  onTestFinished(() => {
    testEnded = true
  })
  const intents = async () =>
    (await readdir(path.dirname(target))).filter((name) =>
      name.startsWith(`${path.basename(target)}.lock.intent-`),
    )
  while ((await intents()).length < count) {
    if (testEnded) throw new Error('The test ended before the intents were there')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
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
    const otherHost = holdProcessFileLock(recordPath)
    await otherHost.held

    const migration = migrateOpenWaggleMcpFilesOnce(null)
    // The migration's intent beside the holder's: it is trying for the lock, however slowly.
    await intentsUntil(recordPath, 2)
    expect(existsSync(recordPath)).toBe(false)

    await otherHost.release()
    await migration
    expect(existsSync(recordPath)).toBe(true)
  })
})
