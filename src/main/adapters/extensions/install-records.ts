import * as Effect from 'effect/Effect'
import { parseJsonUnknown, Schema, safeDecodeUnknown } from '@shared/schema'
import type {
  ExtensionInstallRecord,
  ExtensionInstallRecords,
} from '../../ports/extension-install-repository'
import { fileTextIfPresent, writeFileAtomically } from '../platform-file-access'
import { getProjectExtensionRoot } from './extension-paths'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'

/**
 * Where each installed extension of one extension folder came from (issue #671): a JSON file in
 * that folder, `<root>/.installs.json`. It lives beside the packages it describes, so it follows
 * the scope: a project's file is in the project's `.openwaggle/extensions/` with the copies it
 * explains, and removing the folder removes both. Discovery lists only directories, so the file is
 * never read as a package. `update` reads the source again from here; discovery lists a folder
 * install (`kind: 'folder'`) from its recorded `path`, under its recorded id.
 */
export const EXTENSION_INSTALL_RECORDS_FILE = '.installs.json'
const RECORDS_FORMAT_VERSION = 1
const JSON_INDENT_SPACES = 2

const installRecordSchema = Schema.Struct({
  kind: Schema.Literals(['npm', 'git', 'zip', 'folder']),
  source: Schema.String,
  pinned: Schema.Boolean,
  /** The folder a `folder` install runs from. */
  path: Schema.optionalKey(Schema.String),
  /** Missing from a record written before repositories were kept (read as null). */
  repository: Schema.optionalKey(Schema.NullOr(Schema.String)),
  installedAt: Schema.String,
  updatedAt: Schema.String,
})

const installRecordsFileSchema = Schema.Struct({
  version: Schema.Literal(RECORDS_FORMAT_VERSION),
  extensions: Schema.Record(Schema.String, installRecordSchema),
})

export function extensionInstallRecordsPath(rootPath: string) {
  return platformPath().join(rootPath, EXTENSION_INSTALL_RECORDS_FILE)
}

/** The records of one extension folder; none when the file is not there. A bad file is an error. */
export function readExtensionInstallRecordsEffect(rootPath: string) {
  const filePath = extensionInstallRecordsPath(rootPath)
  return Effect.gen(function* () {
    const text = yield* fileTextIfPresent(filePath)
    if (text === undefined) return {} satisfies ExtensionInstallRecords
    let parsed: unknown
    try {
      parsed = parseJsonUnknown(text)
    } catch (error) {
      return yield* Effect.fail(
        new Error(
          `${filePath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        ),
      )
    }
    const decoded = safeDecodeUnknown(installRecordsFileSchema, parsed)
    if (!decoded.success) {
      return yield* Effect.fail(
        new Error(
          `${filePath} is not an extension install record file: ${decoded.issues.join('; ')}`,
        ),
      )
    }
    const records: ExtensionInstallRecords = Object.fromEntries(
      Object.entries(decoded.data.extensions).map(([extensionId, record]) => [
        extensionId,
        { ...record, repository: record.repository ?? null },
      ]),
    )
    return records
  })
}

export function readExtensionInstallRecords(rootPath: string) {
  return runPlatformEffect(readExtensionInstallRecordsEffect(rootPath))
}

function writeRecords(rootPath: string, records: ExtensionInstallRecords) {
  const sorted = Object.fromEntries(
    Object.entries(records).sort(([left], [right]) => left.localeCompare(right)),
  )
  const text = `${JSON.stringify({ version: RECORDS_FORMAT_VERSION, extensions: sorted }, null, JSON_INDENT_SPACES)}\n`
  return writeFileAtomically(extensionInstallRecordsPath(rootPath), text, {})
}

/** Records `record` for `extensionId`, replacing what was there. */
export function writeExtensionInstallRecord(input: {
  readonly rootPath: string
  readonly extensionId: string
  readonly record: ExtensionInstallRecord
}) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const records = yield* readExtensionInstallRecordsEffect(input.rootPath)
      yield* writeRecords(input.rootPath, { ...records, [input.extensionId]: input.record })
    }),
  )
}

/** Drops the record of `extensionId`; the record it dropped, if any. */
export function removeExtensionInstallRecord(input: {
  readonly rootPath: string
  readonly extensionId: string
}) {
  return runPlatformEffect(
    Effect.gen(function* () {
      const records = yield* readExtensionInstallRecordsEffect(input.rootPath)
      const removed = records[input.extensionId]
      if (removed === undefined) return null
      const rest = Object.fromEntries(
        Object.entries(records).filter(([extensionId]) => extensionId !== input.extensionId),
      )
      yield* writeRecords(input.rootPath, rest)
      return removed
    }),
  )
}

/**
 * The id a folder install at `packagePath` was installed under, globally or in one of
 * `projectPaths`, or null when none of them links that folder. A root whose records cannot be
 * read links nothing.
 */
export async function linkedExtensionFolderId(input: {
  readonly globalRootPath: string
  readonly projectPaths: readonly string[]
  readonly packagePath: string
}) {
  const path = platformPath()
  const resolvedPackagePath = path.resolve(input.packagePath)
  const rootPaths = [input.globalRootPath, ...input.projectPaths.map(getProjectExtensionRoot)]
  for (const rootPath of rootPaths) {
    const records = await readExtensionInstallRecords(rootPath).catch(() => null)
    if (records === null) continue
    for (const [extensionId, record] of Object.entries(records)) {
      if (
        record.kind === 'folder' &&
        record.path !== undefined &&
        path.resolve(record.path) === resolvedPackagePath
      ) {
        return extensionId
      }
    }
  }
  return null
}
