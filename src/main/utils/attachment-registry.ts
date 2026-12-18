import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Path from 'effect/Path'
import { Schema, safeDecodeUnknown } from '@shared/schema'
import { preparedAttachmentSchema } from '@shared/schemas/validation'
import type { PreparedAttachment } from '@shared/types/agent'
import { realPathAsStored } from '../adapters/filesystem/real-path-as-stored'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { toPublicPreparedAttachment } from './attachment-preparation'
import { browserAttachmentMetadataJson } from './browser-attachment-metadata'
import { isNotFound } from '../platform/platform-file-errors'

interface PreparedAttachmentCapability {
  readonly attachment: PreparedAttachment
  readonly realPath: string
  readonly savedAt: number
}

const REGISTRY_FILE_NAME = 'prepared-attachment-capabilities.json'
const REGISTRY_FILE_VERSION = 1
const MAX_PERSISTED_CAPABILITIES = 256
const REGISTRY_FILE_MODE = 0o600

const capabilitySchema = Schema.Struct({
  attachment: preparedAttachmentSchema,
  realPath: Schema.String,
  savedAt: Schema.Number,
})

const registrySchema = Schema.Struct({
  version: Schema.Literal(REGISTRY_FILE_VERSION),
  capabilities: Schema.mutable(Schema.Array(capabilitySchema)),
})

const preparedAttachments = new Map<string, PreparedAttachmentCapability>()
let registryFilePath: string | null = null
let loadPromise: Promise<void> | null = null
let writeQueue: Promise<void> = Promise.resolve()

function normalizeCapabilityPath(filePath: string) {
  return platformPath().normalize(filePath)
}

/**
 * The real path of `filePath`, normalized as the registry keeps it: in the letter case the volume
 * stores, since it keys and persists a capability and is compared with the path an attachment
 * names.
 */
async function realCapabilityPath(filePath: string) {
  return normalizeCapabilityPath(await runPlatformEffect(realPathAsStored(filePath)))
}

/**
 * Whether `filePath` resolves to `realPath`, a real path the registry recorded. The path is
 * usually that real path itself, and then it resolves to it exactly when no folder on it, nor the
 * file, is a symbolic link: every level is read at once, where resolving the path reads them one
 * after another. Any other path is resolved and compared.
 */
async function resolvesTo(filePath: string, realPath: string) {
  if (normalizeCapabilityPath(filePath) !== realPath) {
    return (await realCapabilityPath(filePath)) === realPath
  }
  const path = platformPath()
  const levels: string[] = []
  for (let level = realPath; level !== path.dirname(level); level = path.dirname(level)) {
    levels.push(level)
  }
  const entries = await runPlatformEffect(
    FileSystem.FileSystem.use((fs) =>
      Effect.forEach(levels, (level) => fs.lstat(level), { concurrency: 'unbounded' }),
    ),
  )
  return entries.every((entry) => entry.type !== 'SymbolicLink')
}

function compactAttachment(attachment: PreparedAttachment) {
  return {
    ...toPublicPreparedAttachment(attachment),
    extractedText: '',
  } satisfies PreparedAttachment
}

function sameOptionalValue(left: string | undefined, right: string | undefined) {
  return (left ?? null) === (right ?? null)
}

function samePreparedAttachmentMetadata(
  prepared: PreparedAttachment,
  requested: PreparedAttachment,
) {
  return (
    prepared.kind === requested.kind &&
    prepared.name === requested.name &&
    prepared.mimeType === requested.mimeType &&
    prepared.sizeBytes === requested.sizeBytes &&
    sameOptionalValue(prepared.contentSha256, requested.contentSha256) &&
    sameOptionalValue(prepared.origin, requested.origin) &&
    sameBrowserPreviewMetadata(prepared.browserPreview, requested.browserPreview)
  )
}

function sameBrowserPreviewMetadata(
  left: PreparedAttachment['browserPreview'],
  right: PreparedAttachment['browserPreview'],
) {
  return browserAttachmentMetadataJson(left) === browserAttachmentMetadataJson(right)
}

async function loadRegistry(filePath: string) {
  const raw = await runPlatformEffect(
    FileSystem.FileSystem.use((fs) => fs.readFileString(filePath, 'utf8')).pipe(
      Effect.catch((error) => (isNotFound(error) ? Effect.succeed(null) : Effect.fail(error))),
    ),
  )
  if (raw === null) return

  const decoded = safeDecodeUnknown(registrySchema, JSON.parse(raw))
  if (!decoded.success) {
    throw new Error('The prepared attachment capability registry is invalid.')
  }

  for (const capability of decoded.data.capabilities) {
    preparedAttachments.set(capability.attachment.id, {
      attachment: capability.attachment,
      realPath: normalizeCapabilityPath(capability.realPath),
      savedAt: capability.savedAt,
    })
  }
}

function ensureRegistryLoaded() {
  if (!registryFilePath) {
    return Promise.reject(new Error('The prepared attachment registry is not configured.'))
  }
  if (!loadPromise) {
    // A failed read fails the callers waiting on it only; the next caller reads the file again.
    const load: Promise<void> = loadRegistry(registryFilePath).catch((error: unknown) => {
      if (loadPromise === load) loadPromise = null
      throw error
    })
    loadPromise = load
  }
  return loadPromise
}

function writeRegistry(filePath: string) {
  const temporaryPath = `${filePath}.${globalThis.crypto.randomUUID()}.tmp`
  const capabilities = [...preparedAttachments.values()]
    .sort((left, right) => right.savedAt - left.savedAt)
    .slice(0, MAX_PERSISTED_CAPABILITIES)
    .map((capability) => ({
      ...capability,
      attachment: compactAttachment(capability.attachment),
    }))

  const content = `${JSON.stringify({ version: REGISTRY_FILE_VERSION, capabilities })}\n`
  return runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.makeDirectory(path.dirname(filePath), { recursive: true })
      yield* fs.writeFileString(temporaryPath, content, { mode: REGISTRY_FILE_MODE }).pipe(
        Effect.andThen(fs.rename(temporaryPath, filePath)),
        Effect.tapError(() => fs.remove(temporaryPath, { force: true }).pipe(Effect.ignore)),
      )
    }),
  )
}

function persistRegistry() {
  const filePath = registryFilePath
  if (!filePath) {
    return Promise.reject(new Error('The prepared attachment registry is not configured.'))
  }
  // One failed write fails its own caller only: the queue goes on, so a later write still runs.
  const write = writeQueue.then(() => writeRegistry(filePath))
  writeQueue = write.catch(() => undefined)
  return write
}

export function configurePreparedAttachmentRegistry(userDataPath: string) {
  const nextFilePath = platformPath().join(userDataPath, REGISTRY_FILE_NAME)
  if (registryFilePath === nextFilePath) return
  preparedAttachments.clear()
  registryFilePath = nextFilePath
  loadPromise = null
  writeQueue = Promise.resolve()
}

export async function rememberPreparedAttachment(attachment: PreparedAttachment, realPath: string) {
  await ensureRegistryLoaded()
  const normalizedRealPath = await realCapabilityPath(realPath)
  const publicAttachment = toPublicPreparedAttachment(attachment)
  preparedAttachments.set(attachment.id, {
    attachment: { ...publicAttachment, path: normalizedRealPath },
    realPath: normalizedRealPath,
    savedAt: Date.now(),
  })
  await persistRegistry()
}

export async function forgetPreparedAttachment(attachment: PreparedAttachment) {
  await ensureRegistryLoaded()
  const capability = preparedAttachments.get(attachment.id)
  if (!capability) return false
  if (
    !(await resolvesTo(attachment.path, capability.realPath)) ||
    !samePreparedAttachmentMetadata(capability.attachment, attachment)
  ) {
    throw new Error(`Attachment does not match prepared capability: ${attachment.name}`)
  }
  preparedAttachments.delete(attachment.id)
  try {
    await persistRegistry()
    return true
  } catch (cause) {
    preparedAttachments.set(attachment.id, capability)
    throw cause
  }
}

export async function resolvePreparedAttachmentCapability(attachment: PreparedAttachment) {
  await ensureRegistryLoaded()
  const capability = preparedAttachments.get(attachment.id)
  if (!capability) {
    throw new Error(`Attachment was not prepared by this app: ${attachment.name}`)
  }

  if (!(await resolvesTo(attachment.path, capability.realPath))) {
    throw new Error(`Attachment path does not match prepared file: ${attachment.name}`)
  }

  const prepared = capability.attachment
  if (!samePreparedAttachmentMetadata(prepared, attachment)) {
    throw new Error(`Attachment metadata does not match prepared file: ${attachment.name}`)
  }

  return prepared
}

export function resetPreparedAttachmentRegistryForTests() {
  preparedAttachments.clear()
  registryFilePath = null
  loadPromise = null
  writeQueue = Promise.resolve()
}
