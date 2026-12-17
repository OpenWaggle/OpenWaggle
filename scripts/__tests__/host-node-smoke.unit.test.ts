import { describe, expect, it } from 'vitest'
import { hostNodeSmokeCommand, parseHostNodeSmokeArguments } from '../host-node-smoke'

describe('the Session Host Node smoke', () => {
  it.each([
    [['/usr/bin/node'], { runtime: '/usr/bin/node', electronAsNode: false }],
    [['--electron-as-node', '/app/Electron'], { runtime: '/app/Electron', electronAsNode: true }],
    [['/app/Electron', '--electron-as-node'], { runtime: '/app/Electron', electronAsNode: true }],
    [[], null],
    [['--electron-as-node'], { runtime: '/installed/Electron', electronAsNode: true }],
    [['/usr/bin/node', 'extra'], null],
    [['--other'], null],
  ])('reads %j', (argv, expected) => {
    expect(parseHostNodeSmokeArguments(argv, () => '/installed/Electron')).toEqual(expected)
  })

  it.each([
    [false, undefined],
    [true, '1'],
  ])(
    'starts the entry with its own profile, Electron as Node only when asked (%s)',
    (electronAsNode, runAsNode) => {
      expect(
        hostNodeSmokeCommand({
          target: { runtime: '/bin/runtime', electronAsNode },
          script: '/repo/out/main/host-main.js',
          userDataRoot: '/tmp/profile',
          temporaryRoot: '/tmp/host',
        }),
      ).toEqual({
        command: '/bin/runtime',
        args: ['/repo/out/main/host-main.js'],
        env: {
          OPENWAGGLE_USER_DATA_DIR: '/tmp/profile',
          OPENWAGGLE_HOST_TMPDIR: '/tmp/host',
          // Set to undefined, an inherited ELECTRON_RUN_AS_NODE is removed (extendEnv).
          ELECTRON_RUN_AS_NODE: runAsNode,
        },
      })
    },
  )
})
