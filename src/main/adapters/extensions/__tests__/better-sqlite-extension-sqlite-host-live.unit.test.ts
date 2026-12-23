import fs from 'node:fs'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { appPaths } from '../../../host-shell/app-paths'
import { PlatformServicesLive } from '../../../platform/platform-services'
import { ExtensionSqliteHost } from '../../../ports/extension-host-capabilities'
import { BetterSqliteExtensionSqliteHostLive } from '../better-sqlite-extension-sqlite-host'

const owner = { extensionId: 'live-ext', packageScope: { kind: 'global' } } as const

describe('BetterSqliteExtensionSqliteHostLive', () => {
  it('keeps databases under the Host state root and closes them when the runtime stops', async () => {
    const { host, databaseId } = await Effect.runPromise(
      Effect.gen(function* () {
        const live = yield* ExtensionSqliteHost
        const opened = yield* live.open({ owner, name: 'main' })
        yield* live.run({ owner, databaseId: opened.databaseId, sql: 'CREATE TABLE t (x)' })
        return { host: live, databaseId: opened.databaseId }
      }).pipe(
        Effect.provide(
          BetterSqliteExtensionSqliteHostLive.pipe(Layer.provide(PlatformServicesLive)),
        ),
      ),
    )
    const folder = path.join(appPaths.userData(), 'extension-data')

    expect(fs.existsSync(path.join(folder, 'live-ext', 'main.sqlite'))).toBe(true)
    // The layer's scope ended with the effect above: its finalizer closed the connection.
    const closed = await Effect.runPromise(
      Effect.flip(host.query({ owner, databaseId, sql: 'SELECT 1' })),
    )
    expect(closed.message).toMatch(/unknown or closed/u)
    fs.rmSync(folder, { recursive: true, force: true })
  })
})
