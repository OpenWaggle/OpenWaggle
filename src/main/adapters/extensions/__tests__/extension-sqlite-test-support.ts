import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { runPlatformEffect } from '../../../platform/platform-services'
import type { ExtensionSqliteOwner } from '../../../ports/extension-host-capabilities'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  type BetterSqliteExtensionSqliteHostOptions,
  makeBetterSqliteExtensionSqliteHost,
} from '../better-sqlite-extension-sqlite-host'

export const notes: ExtensionSqliteOwner = {
  extensionId: 'notes-ext',
  packageScope: { kind: 'global' },
}
export const other: ExtensionSqliteOwner = {
  extensionId: 'other-ext',
  packageScope: { kind: 'global' },
}

export async function makeHost(
  options: Pick<BetterSqliteExtensionSqliteHostOptions, 'loadDatabase'> = {},
) {
  const root = path.join(await temporaryTestDirectory('ow-ext-sqlite-'), 'extension-data')
  const fileSystem = await runPlatformEffect(FileSystem.FileSystem.use((fs) => Effect.succeed(fs)))
  const { host, closeAll } = makeBetterSqliteExtensionSqliteHost({ root, fileSystem, ...options })
  return { host, root, closeAll: () => Effect.runPromise(closeAll) }
}

export async function opened(
  made: Awaited<ReturnType<typeof makeHost>>,
  owner: ExtensionSqliteOwner,
  name = 'main',
) {
  const handle = await Effect.runPromise(made.host.open({ owner, name }))
  return { owner, databaseId: handle.databaseId }
}
