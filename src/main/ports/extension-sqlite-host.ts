import type {
  ExtensionSqliteMigrateResult,
  ExtensionSqliteMigration,
  ExtensionSqliteParams,
  ExtensionSqliteRow,
  ExtensionSqliteRunResult,
  ExtensionSqliteStatement,
} from '@openwaggle/extension-sdk'
import { Context } from 'effect'
import type { Effect as EffectType } from 'effect/Effect'
import type { ExtensionSqliteHostError } from '../errors'
import type { ExtensionPackageScope } from '../extensions/types'

/** The extension package a database belongs to; two packages never share a handle or a file. */
export interface ExtensionSqliteOwner {
  readonly extensionId: string
  readonly packageScope: ExtensionPackageScope
}

interface ExtensionSqliteHandleInput {
  readonly owner: ExtensionSqliteOwner
  readonly databaseId: string
}

export interface ExtensionSqliteStatementInput extends ExtensionSqliteHandleInput {
  readonly sql: string
  readonly params?: ExtensionSqliteParams
}

export interface ExtensionSqliteOpened {
  readonly databaseId: string
  readonly name: string
}

export interface ExtensionSqliteHostShape {
  readonly open: (input: {
    readonly owner: ExtensionSqliteOwner
    readonly name: string
  }) => EffectType<ExtensionSqliteOpened, ExtensionSqliteHostError>
  readonly query: (
    input: ExtensionSqliteStatementInput,
  ) => EffectType<readonly ExtensionSqliteRow[], ExtensionSqliteHostError>
  readonly get: (
    input: ExtensionSqliteStatementInput,
  ) => EffectType<ExtensionSqliteRow | null, ExtensionSqliteHostError>
  readonly run: (
    input: ExtensionSqliteStatementInput,
  ) => EffectType<ExtensionSqliteRunResult, ExtensionSqliteHostError>
  readonly transaction: (
    input: ExtensionSqliteHandleInput & {
      readonly statements: readonly ExtensionSqliteStatement[]
    },
  ) => EffectType<readonly ExtensionSqliteRunResult[], ExtensionSqliteHostError>
  readonly migrate: (
    input: ExtensionSqliteHandleInput & {
      readonly migrations: readonly ExtensionSqliteMigration[]
    },
  ) => EffectType<ExtensionSqliteMigrateResult, ExtensionSqliteHostError>
  readonly close: (input: ExtensionSqliteHandleInput) => EffectType<void, ExtensionSqliteHostError>
  /** Closes every open database of the package; the extension stopped or was removed. */
  readonly closeAllForOwner: (owner: ExtensionSqliteOwner) => EffectType<void>
}

/**
 * Host-managed SQLite databases for `openwaggle.sqlite` (ADR 0097): one file per extension package
 * and name, opened with the Host's own SQLite library so an extension ships no native addon.
 * Optional in runtimes that do not run extensions.
 */
export class ExtensionSqliteHost extends Context.Service<
  ExtensionSqliteHost,
  ExtensionSqliteHostShape
>()('@openwaggle/ExtensionSqliteHost') {}
