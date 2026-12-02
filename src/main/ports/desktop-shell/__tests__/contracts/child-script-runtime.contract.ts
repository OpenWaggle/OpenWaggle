import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { expect } from 'vitest'
import { CHILD_SCRIPT } from '../../../../test-support/script-fixtures'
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

    'runs a script file rather than the app': async ({ subject, canSpawn }) => {
      if (!canSpawn) return
      const result = spawnSync(subject.executable(), [CHILD_SCRIPT.print, 'script'], {
        env: subject.environment({}),
        encoding: 'utf8',
      })
      expect(result.stdout).toBe('script')
    },
  },
)
