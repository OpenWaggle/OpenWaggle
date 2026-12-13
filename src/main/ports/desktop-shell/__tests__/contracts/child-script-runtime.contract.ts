import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { expect } from 'vitest'
import { definePortContract } from './port-contract'
import type { ChildScriptRuntimeShape } from '../../child-runtime'

export interface ChildScriptRuntimeContractHarness {
  readonly subject: ChildScriptRuntimeShape
  /** Whether the suite may spawn `executable()`; false where the shell binary is not present. */
  readonly canSpawn: boolean
}

export const childScriptRuntimeContract = definePortContract<ChildScriptRuntimeContractHarness>(
  'ChildScriptRuntime',
  {
    'keeps the caller environment and never mutates it': async ({ subject }) => {
      const environment = Object.freeze({ OPENWAGGLE_PROBE: 'kept', PATH: '/usr/bin' })
      const child = subject.environment(environment)
      expect(child).toMatchObject({ OPENWAGGLE_PROBE: 'kept', PATH: '/usr/bin' })
      expect(child).not.toBe(environment)
      expect(path.isAbsolute(subject.executable())).toBe(true)
    },

    'runs an entry file as a script rather than the app, with its job as data': async ({
      subject,
      canSpawn,
    }) => {
      if (!canSpawn) return
      const entry = path.resolve('tests', 'fixtures', 'child-script', 'prints-script.ts')
      expect(path.isAbsolute(subject.script(entry))).toBe(true)
      const result = spawnSync(subject.executable(), [subject.script(entry), '{"job":1}'], {
        env: subject.environment({}),
        encoding: 'utf8',
      })
      expect(result.stdout).toBe('script {"job":1}')
    },
  },
)
