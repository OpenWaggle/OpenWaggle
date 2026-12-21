import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { TIME_UNIT } from '@shared/constants/time'
import * as Effect from 'effect/Effect'
import {
  type ExtensionInstallSource,
  sourceWithoutCredentials,
} from '../domain/extension-install/install-source'
import { ExtensionInstallRepository } from '../ports/extension-install-repository'
import { ExtensionPackageFetcher } from '../ports/extension-package-fetcher'

/**
 * Brings an extension's npm package, git repository or zip into a staging folder for an install or
 * an update (issue #671). This step can be interrupted and gives up after
 * `INSTALL_FETCH_TIMEOUT_MS`, the same limit as a build; nothing in the extension folder has
 * changed yet when it does. Pi's installer takes no abort signal, so giving up stops waiting: an
 * npm or git child keeps running until it ends, into a staging folder already removed.
 */

const FETCH_TIMEOUT_MINUTES =
  OPENWAGGLE_EXTENSION.LIMITS.INSTALL_FETCH_TIMEOUT_MS / TIME_UNIT.ONE_MINUTE_MS

/** An install or update whose source is copied in, not linked as a folder. */
interface CopiedSourceRequest {
  readonly source: Exclude<ExtensionInstallSource, { kind: 'folder' }>
  readonly workingDirectory?: string
}

function stageSource(request: CopiedSourceRequest, stagingDirectory: string) {
  return Effect.gen(function* () {
    const repository = yield* ExtensionInstallRepository
    const source = request.source
    if (source.kind === 'zip') {
      const zipPath = yield* repository.resolveLocalSource({
        path: source.path,
        ...(request.workingDirectory === undefined
          ? {}
          : { workingDirectory: request.workingDirectory }),
        expect: 'file',
      })
      yield* repository.unpackZip({ zipPath, destination: stagingDirectory })
      const staged = yield* repository.readPackage({
        directory: stagingDirectory,
        label: zipPath,
        allowOneTopLevelFolder: true,
      })
      return {
        staged,
        hoistedDependenciesRoot: null,
        record: { kind: 'zip', source: zipPath, pinned: false, repository: staged.repository },
      } as const
    }
    const fetcher = yield* ExtensionPackageFetcher
    const fetched = yield* fetcher.fetch({
      kind: source.kind,
      source: source.piSource,
      stagingDirectory,
    })
    // A token in a URL is used for this fetch only; the record and every message leave it out.
    const shownSource = sourceWithoutCredentials(source.source)
    const staged = yield* repository.readPackage({
      directory: fetched.packageRoot,
      label: shownSource,
      allowOneTopLevelFolder: false,
    })
    return {
      staged,
      hoistedDependenciesRoot: fetched.hoistedDependenciesRoot,
      record: {
        kind: source.kind,
        source: shownSource,
        pinned: source.pinned,
        // A git extension lives in the repository it was cloned from.
        repository: source.kind === 'git' ? source.repositoryUrl : staged.repository,
      },
    } as const
  })
}

/** Fetches or unpacks the source into the staging folder, giving up after the limit. */
export function fetchSource(request: CopiedSourceRequest, stagingDirectory: string) {
  const label =
    request.source.kind === 'zip'
      ? request.source.path
      : sourceWithoutCredentials(request.source.source)
  return stageSource(request, stagingDirectory).pipe(
    Effect.timeoutOrElse({
      duration: OPENWAGGLE_EXTENSION.LIMITS.INSTALL_FETCH_TIMEOUT_MS,
      orElse: () =>
        Effect.fail(
          new Error(
            `Fetching ${label} took longer than ${FETCH_TIMEOUT_MINUTES} minutes, so OpenWaggle stopped waiting. Nothing was installed or changed. The download may still finish in the background, into a folder OpenWaggle has already removed. Check your network or the source, then try again.`,
          ),
        ),
    }),
  )
}
