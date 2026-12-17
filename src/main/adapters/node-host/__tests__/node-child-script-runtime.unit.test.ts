import { describe, expect, it } from 'vitest'
import { makeNodeChildScriptRuntime } from '../node-child-script-runtime'

describe('the Host child script runtime outside the desktop shell (ADR 0090)', () => {
  it('runs an emitted entry with the Host executable as plain Node', () => {
    const runtime = makeNodeChildScriptRuntime({
      executablePath: '/usr/local/bin/node',
      electronVersion: undefined,
    })

    expect(runtime.executable()).toBe('/usr/local/bin/node')
    expect(runtime.script('/app/out/main/job-entry.js')).toBe('/app/out/main/job-entry.js')
    expect(runtime.environment({ PATH: '/bin', ELECTRON_RUN_AS_NODE: undefined })).toEqual({
      PATH: '/bin',
      ELECTRON_RUN_AS_NODE: undefined,
    })
  })

  it('keeps Electron in Node mode for the children of a Host the desktop app started', () => {
    const runtime = makeNodeChildScriptRuntime({
      executablePath: '/Applications/OpenWaggle.app/Contents/MacOS/OpenWaggle',
      electronVersion: '45.4.1',
    })

    expect(runtime.environment({ PATH: '/bin' })).toEqual({
      PATH: '/bin',
      ELECTRON_RUN_AS_NODE: '1',
    })
  })
})
