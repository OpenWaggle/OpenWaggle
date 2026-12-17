import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  otherCaseOf,
  temporaryVolumeIgnoresCase,
} from '../../../utils/__tests__/case-insensitive-volume-test-support'
import { configureSourceControl } from '../source-control-configuration'
import { memoryAccess } from './source-control-settings-memory'

let projectPath: string

// Runs where the temporary folder's volume ignores letter case (macOS by default): only there is
// the repository's folder also its upper-cased spelling, which Git never prints.
describe.skipIf(!temporaryVolumeIgnoresCase())('the shared file in another letter case', () => {
  beforeEach(async () => {
    projectPath = await realpath(await mkdtemp(join(tmpdir(), 'openwaggle-source-control-case-')))
    execFileSync('git', ['init', '--quiet', projectPath])
  })

  afterEach(async () => {
    await rm(projectPath, { recursive: true, force: true })
  })

  it('is written at a repository root typed in another letter case', async () => {
    const { access } = memoryAccess()

    await expect(
      configureSourceControl(
        {
          kind: 'declare-project-host',
          projectPath,
          workingPath: otherCaseOf(projectPath),
          host: 'git.acme.io',
          provider: 'gitlab',
        },
        access,
      ),
    ).resolves.toMatchObject({ ok: true })
  })
})
