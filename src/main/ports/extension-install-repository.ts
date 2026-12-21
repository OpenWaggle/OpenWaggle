import type { ExtensionInstallSourceKind } from '@shared/types/extension-install'
import { Context } from 'effect'
import type { Effect } from 'effect/Effect'
import type { ExtensionPackageScope } from '../extensions/types'

/** Where an installed extension came from, kept beside it so `update` can fetch it again. */
export interface ExtensionInstallRecord {
  readonly kind: ExtensionInstallSourceKind
  /** The source as given for npm and git; the absolute file or folder for zip and folder. */
  readonly source: string
  readonly pinned: boolean
  /** The folder a folder install runs from. */
  readonly path?: string
  /**
   * The browsable address of the repository the extension lives in: git's clone URL, else
   * package.json `repository`. Null when the source names none, and for a record written before
   * it was kept.
   */
  readonly repository: string | null
  readonly installedAt: string
  readonly updatedAt: string
}

export type ExtensionInstallRecords = Readonly<Record<string, ExtensionInstallRecord>>

/** An extension package found in a fetched, unpacked or linked folder, its manifest valid. */
export interface StagedExtensionPackage {
  readonly packageRoot: string
  readonly id: string
  readonly name: string
  readonly version: string
  /** The browsable address of package.json `repository`, if it has one. */
  readonly repository: string | null
}

export interface ExtensionInstallTarget {
  readonly scope: ExtensionPackageScope
  readonly extensionId: string
}

/**
 * The file side of installing extensions (issue #671): a private staging folder for a download
 * or an archive, the manifest check, the copy into the scope's extension folder, and the record
 * of each install's source.
 */
export interface ExtensionInstallRepositoryShape {
  /** Runs `use` with a new empty folder beside the scope's extension folder, then removes it. */
  readonly withStagingDirectory: <A, E, R>(
    scope: ExtensionPackageScope,
    use: (stagingDirectory: string) => Effect<A, E, R>,
  ) => Effect<A, E | Error, R>
  /**
   * The absolute path of a zip file or folder named by the person, relative paths read from
   * `workingDirectory`. Fails when nothing of that kind is there.
   */
  readonly resolveLocalSource: (input: {
    readonly path: string
    readonly workingDirectory?: string
    readonly expect: 'file' | 'directory'
  }) => Effect<string, Error>
  /** Unpacks the zip file `zipPath` into `destination` with the archive safety checks. */
  readonly unpackZip: (input: {
    readonly zipPath: string
    readonly destination: string
  }) => Effect<void, Error>
  /**
   * The package in `directory`: its `openwaggle.extension.json` at the top, or, with
   * `allowOneTopLevelFolder`, inside the one folder at the top. Fails when it has none or it is
   * not a valid manifest; `label` names the source in that error.
   */
  readonly readPackage: (input: {
    readonly directory: string
    readonly label: string
    readonly allowOneTopLevelFolder: boolean
  }) => Effect<StagedExtensionPackage, Error>
  /** Whether `<root>/<id>` is there. */
  readonly packageDirectoryExists: (target: ExtensionInstallTarget) => Effect<boolean, Error>
  /**
   * Copies `packageRoot` (without `.git`) to `<root>/<id>`, replacing the package there. npm's
   * hoisted dependencies, when given, go to its `node_modules`.
   */
  readonly placePackage: (
    input: ExtensionInstallTarget & {
      readonly packageRoot: string
      readonly hoistedDependenciesRoot: string | null
    },
  ) => Effect<{ readonly packagePath: string }, Error>
  /** Deletes `<root>/<id>`, or only drops the link of a folder install, and its record. */
  readonly removePackage: (target: ExtensionInstallTarget) => Effect<
    {
      readonly removal: 'deleted' | 'unlinked' | 'missing'
      readonly packagePath: string
    },
    Error
  >
  readonly listRecords: (scope: ExtensionPackageScope) => Effect<ExtensionInstallRecords, Error>
  readonly saveRecord: (
    input: ExtensionInstallTarget & { readonly record: ExtensionInstallRecord },
  ) => Effect<void, Error>
}

export class ExtensionInstallRepository extends Context.Service<
  ExtensionInstallRepository,
  ExtensionInstallRepositoryShape
>()('@openwaggle/ExtensionInstallRepository') {}
