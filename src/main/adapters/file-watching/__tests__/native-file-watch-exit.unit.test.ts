import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { CHILD_SCRIPT } from '../../../test-support/script-fixtures'

const EXIT_LIMIT_MS = 20_000

it('lets a short-lived process exit while its watch is still open', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-native-watch-exit-'))
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [CHILD_SCRIPT.watchAndReturn, folder],
      { timeout: EXIT_LIMIT_MS },
    )
    expect(stdout).toBe('watching')
  } finally {
    await fs.rm(folder, { recursive: true, force: true })
  }
})
