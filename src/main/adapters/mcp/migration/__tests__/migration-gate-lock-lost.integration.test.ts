import { afterEach, describe, expect, it } from 'vitest'
import { mcpWriteRefusal } from '../../config/mcp-write-refusal'
import { ProcessFileLockLostError } from '../../process-file-lock'
import { gateUnmigratedMcpFiles } from '../migration-gate'
import { pendingMcpFileMigration } from '../migration-health'
import { migrationRecordPath } from '../migration-record'
import { cleanUpPendingLegacy, setUpPendingLegacy } from './pending-legacy-setup'

afterEach(cleanUpPendingLegacy)

describe('a migration whose lock another process took while it ran', () => {
  it('gates its files as waiting, which passes by itself, not as needing a fix', async () => {
    const { homeDir } = await setUpPendingLegacy()
    const lockPath = migrationRecordPath(homeDir)

    await gateUnmigratedMcpFiles({
      homeDir,
      projectPaths: [null],
      error: new ProcessFileLockLostError(lockPath, undefined, new Error('lock folder is gone')),
    })

    const pending = await pendingMcpFileMigration(homeDir, null, 'global')
    expect(pending).toMatchObject({ cause: 'wait' })
    expect(mcpWriteRefusal(pending)?.message).toContain('try again shortly')
  })
})
