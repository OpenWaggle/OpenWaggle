import { existsSync } from 'node:fs'
import { vi } from 'vitest'
import type * as ChildRuntimeBinding from '../desktop-shell/child-runtime'

/**
 * Tests run the main process from source, so no main build has emitted the child script entries
 * beside it: a starter's `path.join(__dirname, '<name>-entry.js')` names a file that does not
 * exist, next to the entry's TypeScript source `<name>-entry.ts`. Every test therefore gets the
 * shell's script runtime with one change: it runs that source, which Bun and Node 24 strip the
 * types of. The entries themselves run for real, as child processes; the emitted files are started
 * by scripts/__tests__/main-worker-entries.integration.test.ts and packaged-app:smoke.
 */
vi.mock('../desktop-shell/child-runtime', async (importOriginal) => {
  const binding = await importOriginal<typeof ChildRuntimeBinding>()
  return {
    childScriptRuntime: {
      ...binding.childScriptRuntime,
      script: (entryPath: string) => {
        const source = entryPath.replace(/\.c?js$/u, '.ts')
        if (!existsSync(source)) {
          throw new Error(`No TypeScript source beside the child script entry ${entryPath}.`)
        }
        return source
      },
    },
  } satisfies typeof ChildRuntimeBinding
})
