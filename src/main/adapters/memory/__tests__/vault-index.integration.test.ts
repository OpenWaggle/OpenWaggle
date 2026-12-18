import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { getSafeChildEnv } from '../../../env'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { MEMORY_SCRIPT } from '../../../test-support/script-fixtures'
import { VaultIndex } from '../vault-index'

const execFileAsync = promisify(execFile)
const HOSTS = 4
const ROUNDS = 4
/** Long enough for every Host to start and wait for the go file. */
const HOSTS_START_MS = 1500

describe('a new vault index (PR #650 review)', () => {
  // Hosts that opened a new index together raced its journal mode and its tables: "database is locked".
  it('opens in several Session Hosts at once, each with the one schema', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const folder = await temporaryTestDirectory('vault-index-')
      const indexFile = path.join(folder, 'index.sqlite')
      const goFile = path.join(folder, 'go')
      const hosts = Array.from({ length: HOSTS }, () =>
        execFileAsync('bun', [MEMORY_SCRIPT.openVaultIndex, indexFile, goFile], {
          env: getSafeChildEnv(),
        }),
      )
      await new Promise((resolve) => setTimeout(resolve, HOSTS_START_MS))
      await writeFile(goFile, '')

      const outputs = await Promise.all(hosts)

      expect(outputs.map((output) => output.stdout)).toEqual(Array(HOSTS).fill('opened'))
      const index = new VaultIndex(indexFile)
      expect(index.pages.size).toBe(0)
      index.close()
    }
  })
})
