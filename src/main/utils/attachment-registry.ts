import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Schema, safeDecodeUnknown } from '@shared/schema'
import { preparedAttachmentSchema } from '@shared/schemas/validation'
import type { PreparedAttachment } from '@shared/types/agent'
import { isEnoent } from '@shared/utils/node-error'
import { toPublicPreparedAttachment } from './attachment-preparation'
import { browserAttachmentMetadataJson } from './browser-attachment-metadata'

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
  return path.normalize(filePath)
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
  let raw: string
  try {
    raw = await fs.readFile(filePath, 'utf8')
  } catch (error) {
    if (isEnoent(error)) return
    throw error
  }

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

async function writeRegistry(filePath: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`
  const capabilities = [...preparedAttachments.values()]
    .sort((left, right) => right.savedAt - left.savedAt)
    .slice(0, MAX_PERSISTED_CAPABILITIES)
    .map((capability) => ({
      ...capability,
      attachment: compactAttachment(capability.attachment),
    }))

  try {
    await fs.writeFile(
      temporaryPath,
      `${JSON.stringify({ version: REGISTRY_FILE_VERSION, capabilities })}\n`,
      { encoding: 'utf8', mode: REGISTRY_FILE_MODE },
    )
    await fs.rename(temporaryPath, filePath)
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined)
    throw error
  }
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
  const nextFilePath = path.join(userDataPath, REGISTRY_FILE_NAME)
  if (registryFilePath === nextFilePath) return
  preparedAttachments.clear()
  registryFilePath = nextFilePath
  loadPromise = null
  writeQueue = Promise.resolve()
}

export async function rememberPreparedAttachment(attachment: PreparedAttachment, realPath: string) {
  await ensureRegistryLoaded()
  const normalizedRealPath = normalizeCapabilityPath(await fs.realpath(realPath))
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
  const requestedPath = normalizeCapabilityPath(await fs.realpath(attachment.path))
  if (
    requestedPath !== capability.realPath ||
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

  const requestedPath = normalizeCapabilityPath(await fs.realpath(attachment.path))
  if (requestedPath !== capability.realPath) {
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
