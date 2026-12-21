import { DefaultPackageManager, SettingsManager } from '@earendil-works/pi-coding-agent'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  ExtensionPackageFetcher,
  type FetchExtensionPackageInput,
} from '../../ports/extension-package-fetcher'
import { sourceWithoutCredentials } from '../../domain/extension-install/install-source'
import { platformPath } from '../../platform/platform-services'

/**
 * Fetches an extension's npm package or git repository with Pi's own package installer, the one
 * `pi install` uses (issue #671): npm with `--legacy-peer-deps` into a private prefix, or a git
 * clone checked out at the ref, with its production dependencies installed when it has a
 * `package.json`. Pi installs a user-scope package into `<agentDir>/npm/node_modules/<name>` or
 * `<agentDir>/git/<host>/<path>`, so the staging folder serves as both Pi's working folder and its
 * agent folder, and nothing reaches the person's own Pi folder or settings. Commands run captured,
 * without a terminal: git and ssh fail instead of asking for a password.
 */

export interface PiExtensionPackageFetcherOptions {
  /** Pi's `npmCommand` setting; `npm` when left out. Tests pass a fake. */
  readonly npmCommand?: readonly string[]
}

function fetchFailure(input: FetchExtensionPackageInput, error: unknown) {
  const reason = error instanceof Error ? error.message : String(error)
  // Pi's message names the command it ran, with any token in the URL; the error keeps neither,
  // so it carries no cause either.
  return new Error(
    `Could not fetch ${sourceWithoutCredentials(input.source)}: ${sourceWithoutCredentials(reason)}`,
  )
}

export function makePiExtensionPackageFetcher(options: PiExtensionPackageFetcherOptions = {}) {
  return ExtensionPackageFetcher.of({
    fetch: (input) =>
      Effect.tryPromise({
        try: async () => {
          const packageManager = new DefaultPackageManager({
            cwd: input.stagingDirectory,
            agentDir: input.stagingDirectory,
            settingsManager: SettingsManager.inMemory(
              options.npmCommand === undefined ? {} : { npmCommand: [...options.npmCommand] },
            ),
            commandOutput: 'capture',
          })
          await packageManager.install(input.source)
          const packageRoot = packageManager.getInstalledPath(input.source, 'user')
          if (packageRoot === undefined) {
            throw new Error('Pi installed nothing for this source.')
          }
          return {
            packageRoot,
            hoistedDependenciesRoot:
              input.kind === 'npm'
                ? platformPath().join(input.stagingDirectory, 'npm', 'node_modules')
                : null,
          }
        },
        catch: (error) => fetchFailure(input, error),
      }),
  })
}

export const PiExtensionPackageFetcherLive = Layer.succeed(
  ExtensionPackageFetcher,
  makePiExtensionPackageFetcher(),
)
