/** The Host's saved package-runner resolutions (D1.2). */
import { Schema, safeDecodeUnknown } from '@shared/schema'
import { createLogger } from '../../../logger'
import { readFileText, writeFileAtomically } from '../../platform-file-access'
import { type ResolvedPackageBin, readJson } from './mcp-package-runner-bins'
import { failureMessage, isPlatformFailure } from '../../../platform/platform-file-errors'
import { runPlatformEffect } from '../../../platform/platform-services'

const BINS_DIRECTORY_MODE = 0o700
const BINS_FILE_MODE = 0o600

const logger = createLogger('mcp-package-runner')

const ResolvedPackageBinSchema = Schema.Struct({
  command: Schema.String,
  prefixArgs: Schema.Array(Schema.String),
  binDirectory: Schema.String,
  resolvedAt: Schema.Number,
  pinned: Schema.Boolean,
})
const StoredResolutionsSchema = Schema.Struct({
  version: Schema.Literal(1),
  entries: Schema.Record(Schema.String, ResolvedPackageBinSchema),
})
export interface PackageBinStore {
  readonly load: () => Promise<Record<string, ResolvedPackageBin>>
  readonly save: (entries: Record<string, ResolvedPackageBin>) => Promise<void>
}

/** A JSON file of resolutions, so a new Session Host does not start every server via its runner. */
export function fileBackedPackageBinStore(file: () => string) {
  return {
    load: async () => {
      let text: string
      try {
        text = await readFileText(file())
      } catch (error) {
        if (!isPlatformFailure(error, 'NotFound')) {
          logger.warn('Could not read the MCP package runner resolutions', {
            error: failureMessage(error),
          })
        }
        return {}
      }
      const stored = safeDecodeUnknown(StoredResolutionsSchema, readJson(text))
      if (stored.success) return { ...stored.data.entries }
      // Every runner launch is probed again, and the file rewritten.
      logger.warn('The MCP package runner resolutions file is unreadable; it is ignored')
      return {}
    },
    save: async (entries) => {
      try {
        // The keys hold the user's PATH: private, like the rest of `<userData>/mcp`, and replaced
        // whole, so a crash mid-write does not lose every resolution (review R5 P3-2).
        const stored = { version: 1, entries } satisfies typeof StoredResolutionsSchema.Type
        await runPlatformEffect(
          writeFileAtomically(file(), JSON.stringify(stored), {
            mode: BINS_FILE_MODE,
            directoryMode: BINS_DIRECTORY_MODE,
          }),
        )
      } catch (error) {
        // A resolution that is not saved is probed again by the next Host.
        logger.warn('Could not save the MCP package runner resolutions', {
          error: failureMessage(error),
        })
      }
    },
  } satisfies PackageBinStore
}
