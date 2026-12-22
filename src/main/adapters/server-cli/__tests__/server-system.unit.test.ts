import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { resolveLinuxUserBusEnv } from '../server-system'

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
})
