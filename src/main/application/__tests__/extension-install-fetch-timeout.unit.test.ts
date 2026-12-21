import fs from 'node:fs/promises'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { Deferred, Effect, Fiber, type Layer } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'
import { ExtensionPackageFetcher } from '../../ports/extension-package-fetcher'
import { installExtension, updateExtensions } from '../extension-install-service'
import {
  GLOBAL_SCOPE,
  type InstallTestLayer,
  type InstallTestSetup,
  installTestLayer,
  packageFiles,
  readRecords,
  runInstall,
  setupInstallTest,
  writeFiles,
  writeZip,
} from './extension-install-test-support'

const SOURCE = 'npm:slow-ext'

/** A fetcher that publishes slow-ext until `hang` is set, then never answers. */
function slowFetcher() {
  const fetchStarted = Effect.runSync(Deferred.make<void>())
  const state = { hang: false }
  const fetcher = ExtensionPackageFetcher.of({
    fetch: (input) =>
      state.hang
        ? Deferred.succeed(fetchStarted, undefined).pipe(Effect.andThen(Effect.never))
        : Effect.promise(async () => {
            const packageRoot = path.join(input.stagingDirectory, 'npm', 'node_modules', 'slow-ext')
            await writeFiles(packageRoot, packageFiles({ id: 'slow-ext' }))
            return { packageRoot, hoistedDependenciesRoot: null }
          }),
  })
  return { fetcher, fetchStarted, state }
}

/** One extension's entry in a parsed `.installs.json`. */
function recordOf(records: unknown, extensionId: string) {
  if (typeof records !== 'object' || records === null || !('extensions' in records)) return null
  const { extensions } = records
  if (typeof extensions !== 'object' || extensions === null) return null
  const record: unknown = Reflect.get(extensions, extensionId)
  return record ?? null
}

const TIMEOUT_MESSAGE =
  'Fetching npm:slow-ext took longer than 10 minutes, so OpenWaggle stopped waiting. Nothing was installed or changed. The download may still finish in the background, into a folder OpenWaggle has already removed. Check your network or the source, then try again.'

/**
 * Installs slow-ext, then starts `operation` with a fetch that never answers. While it waits,
 * another extension installs into the same folder; then the test clock passes the limit.
 */
async function runPastTheLimit<A>(
  operation: () => Effect.Effect<A, Error, Layer.Success<InstallTestLayer>>,
) {
  const context = await setupInstallTest()
  const slow = slowFetcher()
  await runInstall(context, installExtension({ source: SOURCE, scope: GLOBAL_SCOPE }), slow.fetcher)
  const recordsBefore = await readRecords(context.globalRootPath)
  const zipPath = path.join(context.directory, 'other.zip')
  await writeZip({ zipPath, files: packageFiles({ id: 'other-ext' }) })
  slow.state.hang = true

  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      const stuck = yield* Effect.forkChild(Effect.result(operation()))
      yield* Deferred.await(slow.fetchStarted)
      // The fetch holds no lock, so another install of the same folder goes through.
      const other = yield* installExtension({ source: zipPath, scope: GLOBAL_SCOPE })
      yield* TestClock.adjust(OPENWAGGLE_EXTENSION.LIMITS.INSTALL_FETCH_TIMEOUT_MS)
      return { other, stuck: yield* Fiber.join(stuck) }
    }).pipe(
      Effect.provide(
        installTestLayer({
          globalRootPath: context.globalRootPath,
          lifecycle: context.lifecycle,
          fetcher: slow.fetcher,
        }),
      ),
      Effect.provide(TestClock.layer()),
    ),
  )
  expect(outcome.other.extension.id).toBe('other-ext')
  return { context, recordsBefore, stuck: outcome.stuck }
}

/** slow-ext's files and record are the ones installed before the stuck fetch. */
async function expectInstallUntouched(context: InstallTestSetup, recordsBefore: unknown) {
  const manifest = await fs.readFile(
    path.join(context.globalRootPath, 'slow-ext', OPENWAGGLE_EXTENSION.MANIFEST_FILE),
    'utf8',
  )
  expect(JSON.parse(manifest)).toMatchObject({ id: 'slow-ext', version: '1.0.0' })
  expect(recordOf(recordsBefore, 'slow-ext')).toMatchObject({ kind: 'npm', source: SOURCE })
  expect(recordOf(await readRecords(context.globalRootPath), 'slow-ext')).toEqual(
    recordOf(recordsBefore, 'slow-ext'),
  )
}

describe('a fetch that does not finish', () => {
  it('stops an install after the limit and keeps the installed version', async () => {
    const { context, recordsBefore, stuck } = await runPastTheLimit(() =>
      installExtension({ source: SOURCE, scope: GLOBAL_SCOPE }),
    )

    expect(stuck._tag === 'Failure' ? stuck.failure.message : null).toBe(TIMEOUT_MESSAGE)
    await expectInstallUntouched(context, recordsBefore)
  })

  it('reports an update that passed the limit as failed and keeps the installed version', async () => {
    const { context, recordsBefore, stuck } = await runPastTheLimit(() =>
      updateExtensions({ scope: GLOBAL_SCOPE }),
    )

    expect(stuck._tag === 'Success' ? stuck.success.extensions : null).toEqual([
      expect.objectContaining({ id: 'slow-ext', status: 'failed', message: TIMEOUT_MESSAGE }),
    ])
    await expectInstallUntouched(context, recordsBefore)
  })
})
