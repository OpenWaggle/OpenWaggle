import { describe, expect, it } from 'vitest'
import { standaloneCliEnvironment } from '../standalone-cli-smoke'

describe('the standalone openwaggle smoke', () => {
  // Run from an agent shell, a command would refuse the user's own access (`status`, `hive`).
  it("runs every command on its own profile, without an agent shell's markers", () => {
    expect(standaloneCliEnvironment({ userDataRoot: '/p', temporaryRoot: '/t' })).toEqual({
      OPENWAGGLE_USER_DATA_DIR: '/p',
      OPENWAGGLE_HOST_TMPDIR: '/t',
      OPENWAGGLE_AGENT_RUN: undefined,
      ELECTRON_RUN_AS_NODE: undefined,
    })
  })
})
