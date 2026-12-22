import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { bindHostAppPaths } from '../../../host-shell/app-paths'
import { PlatformServicesLive } from '../../../platform/platform-services'
import { makeServerSystem, resolveLinuxUserBusEnv, resolveXdgFolders } from '../server-system'

function existsIn(paths: readonly string[]) {
  return (filePath: string) => Effect.succeed(paths.includes(filePath))
}

describe('live ServerSystem (ADR 0095)', () => {
  it('falls back to the /run/user/<uid> bus for systemctl --user without a login session', async () => {
    const bare = await Effect.runPromise(
      resolveLinuxUserBusEnv({
        platform: 'linux',
        uid: 1001,
        env: {},
        exists: existsIn(['/run/user/1001', '/run/user/1001/bus']),
      }),
    )
    expect(bare).toEqual({
      XDG_RUNTIME_DIR: '/run/user/1001',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1001/bus',
    })

    const runtimeOnly = await Effect.runPromise(
      resolveLinuxUserBusEnv({
        platform: 'linux',
        uid: 1001,
        env: { XDG_RUNTIME_DIR: '/run/user/1001' },
        exists: existsIn(['/run/user/1001', '/run/user/1001/bus']),
      }),
    )
    expect(runtimeOnly).toEqual({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1001/bus' })

    const loggedIn = await Effect.runPromise(
      resolveLinuxUserBusEnv({
        platform: 'linux',
        uid: 1001,
        env: {
          XDG_RUNTIME_DIR: '/run/user/1001',
          DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1001/bus',
        },
        exists: existsIn(['/run/user/1001', '/run/user/1001/bus']),
      }),
    )
    expect(loggedIn).toBeUndefined()

    const noRuntimeDir = await Effect.runPromise(
      resolveLinuxUserBusEnv({ platform: 'linux', uid: 1001, env: {}, exists: existsIn([]) }),
    )
    expect(noRuntimeDir).toBeUndefined()

    const mac = await Effect.runPromise(
      resolveLinuxUserBusEnv({
        platform: 'darwin',
        uid: 501,
        env: {},
        exists: existsIn(['/run/user/501', '/run/user/501/bus']),
      }),
    )
    expect(mac).toBeUndefined()
  })

  it('treats an empty or relative XDG folder variable as unset', () => {
    const join = (...parts: string[]) => parts.join('/')
    const defaults = {
      xdgConfigHome: '/home/ada/.config',
      xdgDataHome: '/home/ada/.local/share',
      xdgCacheHome: '/home/ada/.cache',
      xdgStateHome: '/home/ada/.local/state',
    }
    expect(resolveXdgFolders({}, '/home/ada', join)).toEqual(defaults)
    expect(
      resolveXdgFolders(
        { XDG_CONFIG_HOME: '', XDG_DATA_HOME: 'data', XDG_CACHE_HOME: '', XDG_STATE_HOME: 'state' },
        '/home/ada',
        join,
      ),
    ).toEqual(defaults)
    expect(
      resolveXdgFolders(
        { XDG_CACHE_HOME: '/var/cache/ada', XDG_STATE_HOME: '/var/state/ada' },
        '/home/ada',
        join,
      ),
    ).toMatchObject({ xdgCacheHome: '/var/cache/ada', xdgStateHome: '/var/state/ada' })
  })

  it('ends a command that outlives its timeout with exit 124 and a timeout message', async () => {
    bindHostAppPaths({
      userData: () => '/tmp/openwaggle-server-system-test',
      logs: () => '/tmp/openwaggle-server-system-test/logs',
      appRoot: () => '/tmp/openwaggle-server-system-test/app',
    })
    const system = await Effect.runPromise(
      makeServerSystem().pipe(Effect.provide(PlatformServicesLive)),
    )

    const outcome = await Effect.runPromise(system.exec('sleep', ['5'], { timeoutMs: 100 }))

    expect(outcome.exitCode).toBe(124)
    expect(outcome.stderr).toMatch(/timed out/u)

    const missing = await Effect.runPromise(system.exec('openwaggle-test-no-such-command', []))
    expect(missing.exitCode).toBe(127)
  })
})
