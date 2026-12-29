import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { executeSessionQuery, makeSessionQueryRuntime } from './sqlite-session-query-test-layer'

describe('A Session query the repository does not answer', () => {
  it('fails naming its operation', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-session-query-'))
    const runtime = makeSessionQueryRuntime(path.join(root, 'unanswered.sqlite'))
    try {
      await expect(
        executeSessionQuery(runtime, { operation: 'worktrees-list', projectPath: '/project' }),
      ).rejects.toThrow('The Session query repository does not answer worktrees-list.')
    } finally {
      await runtime.dispose()
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})
