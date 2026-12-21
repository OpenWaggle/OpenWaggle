import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { ExtensionPackageFetcher } from '../../ports/extension-package-fetcher'
import { installExtension, listInstalledExtensions } from '../extension-install-service'
import {
  failure,
  GLOBAL_SCOPE,
  packageFiles,
  readRecords,
  runInstall,
  setupInstallTest,
  writeFiles,
} from './extension-install-test-support'

/*
 * A git URL may carry a token. The fetch uses it, but `.installs.json`, `list` and `--json` show
 * the source without it (issue #671).
 */

const CREDENTIALED = 'https://acme-bot:ghp_secret@github.com/acme/tool.git#v1.0.0'
const SHOWN = 'https://github.com/acme/tool.git#v1.0.0'

function gitFetcher(fetched: string[]) {
  return ExtensionPackageFetcher.of({
    fetch: (input) =>
      Effect.promise(async () => {
        fetched.push(input.source)
        const packageRoot = path.join(input.stagingDirectory, 'git', 'github.com', 'acme', 'tool')
        await writeFiles(packageRoot, packageFiles({ id: 'tool-ext' }))
        return { packageRoot, hoistedDependenciesRoot: null }
      }),
  })
}

describe('a source with credentials in its URL', () => {
  it('fetches with them, and records and lists the source without them', async () => {
    const context = await setupInstallTest()
    const fetched: string[] = []

    const installed = await runInstall(
      context,
      installExtension({ source: CREDENTIALED, scope: GLOBAL_SCOPE }),
      gitFetcher(fetched),
    )

    expect(fetched).toEqual(['git:https://acme-bot:ghp_secret@github.com/acme/tool.git@v1.0.0'])
    expect(installed.extension.source).toEqual({ kind: 'git', source: SHOWN, pinned: true })
    expect(installed.extension.repository).toBe('https://github.com/acme/tool')
    expect(JSON.stringify(await readRecords(context.globalRootPath))).not.toContain('ghp_secret')
    const listed = await runInstall(context, listInstalledExtensions({ scope: GLOBAL_SCOPE }))
    expect(listed.extensions.map((extension) => extension.source?.source)).toEqual([SHOWN])
  })

  it('lists a record written with credentials without them', async () => {
    const context = await setupInstallTest()
    await writeFiles(
      path.join(context.globalRootPath, 'tool-ext'),
      packageFiles({ id: 'tool-ext' }),
    )
    const record = {
      kind: 'git',
      source: CREDENTIALED,
      pinned: true,
      installedAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }
    await writeFiles(context.globalRootPath, {
      '.installs.json': JSON.stringify({ version: 1, extensions: { 'tool-ext': record } }),
    })

    const listed = await runInstall(context, listInstalledExtensions({ scope: GLOBAL_SCOPE }))

    expect(listed.extensions.map((extension) => extension.source?.source)).toEqual([SHOWN])
  })

  it('leaves them out of the message of a failed fetch', async () => {
    const context = await setupInstallTest()
    const fetcher = ExtensionPackageFetcher.of({
      fetch: (input) =>
        Effect.promise(async () => ({
          packageRoot: input.stagingDirectory,
          hoistedDependenciesRoot: null,
        })),
    })

    const message = await failure(
      runInstall(context, installExtension({ source: CREDENTIALED, scope: GLOBAL_SCOPE }), fetcher),
    )

    expect(message).not.toContain('ghp_secret')
  })
})
