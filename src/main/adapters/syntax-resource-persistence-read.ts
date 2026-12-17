import { isMatching, P } from '@diegogbrisa/ts-match'
import { Schema } from '@shared/schema'
import { jsonObjectSchema } from '@shared/schemas/validation'
import { isSyntaxLanguageConfiguration } from '@shared/syntax-language-configuration'
import type {
  SyntaxAppearanceResource,
  SyntaxLanguageResource,
  SyntaxThemeResource,
} from '@shared/types/syntax-resources'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { createLogger } from '../logger'
import { runPlatformEffect } from '../platform/platform-services'
import { osPlatform } from './platform/platform-info'
import { isNotFound, failureCode } from '../platform/platform-file-errors'

export const INSTALLED_RESOURCE_FILE_LIMIT = 20
export const INSTALLED_RESOURCE_CATALOG_MAX_BYTES = 8 * 1024 * 1024
const logger = createLogger('syntax-resource-persistence')
const RESOURCE_READ_CHUNK_BYTES = 64 * 1024

export interface InstalledResourceReadBudget {
  remainingBytes: number
}

function invalidResourceFileError(resourcePath: string, cause?: unknown) {
  return new Error(`Installed syntax resource must be a regular file: ${resourcePath}`, { cause })
}

function aggregateLimitError() {
  return new Error('The installed syntax resource catalog exceeds its aggregate byte limit.')
}

function concatenated(chunks: readonly Uint8Array[], totalBytes: number) {
  const bytes = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

function readResourceWithinBudget(
  file: FileSystem.File,
  resourcePath: string,
  budget: InstalledResourceReadBudget,
) {
  return Effect.gen(function* () {
    const metadata = yield* file.stat
    if (metadata.type !== 'File') return yield* Effect.fail(invalidResourceFileError(resourcePath))
    if (Number(metadata.size) > budget.remainingBytes) {
      return yield* Effect.fail(aggregateLimitError())
    }

    const chunks: Uint8Array[] = []
    let totalBytes = 0
    while (true) {
      const remainingWithOverflowByte = budget.remainingBytes - totalBytes + 1
      if (remainingWithOverflowByte <= 0) return yield* Effect.fail(aggregateLimitError())
      const chunk = yield* file.readAlloc(
        Math.min(RESOURCE_READ_CHUNK_BYTES, remainingWithOverflowByte),
      )
      if (Option.isNone(chunk)) break
      totalBytes += chunk.value.length
      if (totalBytes > budget.remainingBytes) return yield* Effect.fail(aggregateLimitError())
      chunks.push(chunk.value)
    }
    budget.remainingBytes -= totalBytes
    return new TextDecoder().decode(concatenated(chunks, totalBytes))
  })
}

function readRegularResourceFile(resourcePath: string, budget: InstalledResourceReadBudget) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const metadata = yield* fs.lstat(resourcePath).pipe(
      Effect.map(Option.some),
      Effect.catch((error) =>
        isNotFound(error) ? Effect.succeed(Option.none()) : Effect.fail(error),
      ),
    )
    if (Option.isNone(metadata)) return null
    if (metadata.value.type !== 'File') {
      return yield* Effect.fail(invalidResourceFileError(resourcePath))
    }
    // Windows has no O_NOFOLLOW, and Effect refuses `noFollow` there; the lstat above stands in.
    const file = yield* fs.open(resourcePath, { noFollow: osPlatform() !== 'win32' }).pipe(
      Effect.map(Option.some),
      Effect.catch((error) => {
        if (isNotFound(error)) return Effect.succeed(Option.none<FileSystem.File>())
        if (failureCode(error) === 'ELOOP') {
          return Effect.fail(invalidResourceFileError(resourcePath, error))
        }
        return Effect.fail(error)
      }),
    )
    if (Option.isNone(file)) return null
    return yield* readResourceWithinBudget(file.value, resourcePath, budget)
  }).pipe(Effect.scoped)
}

const syntaxResourceScopePattern = P.union('bundled', 'user', 'project')
const syntaxImportFormatPattern = P.union(
  'vscode-json',
  'textmate-plist',
  'vscode-vsix',
  'vscode-extension',
  'openwaggle',
)
const syntaxAppearanceVariantPattern = P.union(
  'light',
  'dark',
  'high-contrast-light',
  'high-contrast-dark',
)
const syntaxThemeTokenSettingsPattern = {
  foreground: P.optional(P.string),
  background: P.optional(P.string),
  fontStyle: P.optional(P.string),
}
const syntaxThemeTokenRulePattern = {
  name: P.optional(P.string),
  scope: P.optional(P.union(P.string, P.array(P.string))),
  settings: syntaxThemeTokenSettingsPattern,
}
const syntaxThemeRegistrationPattern = {
  name: P.string,
  displayName: P.string,
  type: P.union('light', 'dark'),
  colors: P.record(P.string, P.string),
  settings: P.array(syntaxThemeTokenRulePattern),
}

export function isSyntaxThemeResource(value: unknown): value is SyntaxThemeResource {
  return isMatching(
    {
      id: P.string,
      packageId: P.string,
      revision: P.string,
      label: P.string,
      variant: syntaxAppearanceVariantPattern,
      scope: syntaxResourceScopePattern,
      format: syntaxImportFormatPattern,
      sourcePath: P.string,
      theme: syntaxThemeRegistrationPattern,
      original: P.record(P.string, P._),
    },
    value,
  )
}

const persistedResourceIdentity = {
  id: Schema.String,
  packageId: Schema.String,
  revision: Schema.String,
  label: Schema.String,
  scope: Schema.Literals(['bundled', 'user', 'project']),
  sourcePath: Schema.String,
  original: jsonObjectSchema,
}

const stringListSchema = Schema.Array(Schema.String)

const syntaxLanguageResourceSchema: Schema.Codec<SyntaxLanguageResource> = Schema.Struct({
  ...persistedResourceIdentity,
  format: Schema.Literals([
    'vscode-json',
    'textmate-plist',
    'vscode-vsix',
    'vscode-extension',
    'openwaggle',
  ]),
  languageId: Schema.String,
  engine: Schema.Literals(['javascript', 'oniguruma']),
  registration: Schema.Struct({
    name: Schema.String,
    displayName: Schema.String,
    scopeName: Schema.String,
    aliases: stringListSchema,
    fileExtensions: stringListSchema,
    fileNames: stringListSchema,
    embeddedLanguages: Schema.Record(Schema.String, Schema.String),
    injectTo: stringListSchema,
    grammar: jsonObjectSchema,
    configuration: Schema.optionalKey(
      Schema.declare((value) => isSyntaxLanguageConfiguration(value)),
    ),
  }),
})

const syntaxAppearanceResourceSchema: Schema.Codec<SyntaxAppearanceResource> = Schema.Struct({
  ...persistedResourceIdentity,
  format: Schema.Literal('openwaggle'),
  variant: Schema.Literals(['light', 'dark', 'high-contrast-light', 'high-contrast-dark']),
  tokens: jsonObjectSchema,
})

export const isSyntaxLanguageResource = Schema.is(syntaxLanguageResourceSchema)

export const isSyntaxAppearanceResource = Schema.is(syntaxAppearanceResourceSchema)

export function readPersistedResources<T>(
  directory: string,
  guard: (value: unknown) => value is T,
  budget: InstalledResourceReadBudget = {
    remainingBytes: INSTALLED_RESOURCE_CATALOG_MAX_BYTES,
  },
) {
  return runPlatformEffect(persistedResources(directory, guard, budget))
}

export function persistedResources<T>(
  directory: string,
  guard: (value: unknown) => value is T,
  budget: InstalledResourceReadBudget,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const names = yield* fs
      .readDirectory(directory)
      .pipe(
        Effect.catch((error) =>
          isNotFound(error) ? Effect.succeed<string[]>([]) : Effect.fail(error),
        ),
      )
    const resourceNames = names.filter((entry) => entry.endsWith('.json'))
    if (resourceNames.length > INSTALLED_RESOURCE_FILE_LIMIT) {
      return yield* Effect.fail(
        new Error('The installed syntax resource library exceeds its supported limit.'),
      )
    }
    const resources: T[] = []
    for (const name of resourceNames) {
      const resourcePath = path.join(directory, name)
      const source = yield* readRegularResourceFile(resourcePath, budget)
      if (source === null) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(source)
      } catch (error) {
        // One malformed user resource does not hide the rest of the library.
        logger.warn('Ignored malformed installed syntax resource JSON', {
          resourcePath,
          error: error instanceof Error ? error.message : String(error),
        })
        continue
      }
      if (guard(parsed)) {
        resources.push(parsed)
      } else {
        logger.warn('Ignored invalid installed syntax resource', { resourcePath })
      }
    }
    return resources
  })
}
