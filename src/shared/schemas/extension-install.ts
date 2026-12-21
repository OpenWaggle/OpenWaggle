import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { Schema } from '@shared/schema'
import { isNonEmptyTrimmed } from './extension-schema-primitives'

/*
 * The install requests the window and `openwaggle extensions` send (issue #671, ADR 0095). Each
 * schema is the one source of its type in `@shared/types/extension-install`; the Host decodes the
 * request with it before it validates the project path.
 */

const nonEmptyStringSchema = Schema.String.pipe(Schema.check(Schema.makeFilter(isNonEmptyTrimmed)))

export const extensionInstallScopeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal(OPENWAGGLE_EXTENSION.SCOPE.GLOBAL_KIND) }),
  Schema.Struct({
    kind: Schema.Literal(OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND),
    projectPath: nonEmptyStringSchema,
  }),
])

export const extensionInstallInputSchema = Schema.Struct({
  /** `npm:<name>[@version]`, `git:<host>/<owner>/<repo>[@ref]`, a git URL, a `.zip` or a folder. */
  source: nonEmptyStringSchema,
  scope: extensionInstallScopeSchema,
  /** Resolves a relative zip or folder path; the CLI sends its working directory. */
  workingDirectory: Schema.optionalKey(nonEmptyStringSchema),
})

export const extensionUpdateInputSchema = Schema.Struct({
  scope: extensionInstallScopeSchema,
  /** Every recorded install of the scope when left out. */
  extensionId: Schema.optionalKey(nonEmptyStringSchema),
})

export const extensionUninstallInputSchema = Schema.Struct({
  scope: extensionInstallScopeSchema,
  extensionId: nonEmptyStringSchema,
})

export const extensionListInstalledInputSchema = Schema.Struct({
  scope: extensionInstallScopeSchema,
})

export const extensionDirectoryInputSchema = Schema.Struct({
  /** Fetch the list again even when the copy on disk is recent. */
  refresh: Schema.optionalKey(Schema.Boolean),
  /**
   * The window is showing Browse: the Host counts the `extensions_browsed` usage statistics flag
   * for today, through the recorder, so the statistics switch and its opt-outs apply, and answers
   * from the copy it has without fetching, whatever its age (`refresh` is then ignored).
   * Advisory: any caller allowed `extensions:directory` (the desktop app, or a local-machine
   * `openwaggle` CLI caller without a profile) can set it, and the Host takes its word; the flag
   * still passes the statistics switch and its opt-outs.
   */
  browsing: Schema.optionalKey(Schema.Boolean),
})
