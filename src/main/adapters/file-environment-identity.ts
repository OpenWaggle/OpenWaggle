/**
 * This Environment's identity (ADR 0080), kept in a file in the Session Host's state folder. It is
 * random and created once: the first reader writes it, and a reader that loses the race to create
 * it reads the winner's. Memory records it on every Note (#622 decision 21).
 */
import { safeDecodeUnknown, Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import type { EnvironmentIdentityShape } from '../ports/environment-identity'
import { isAlreadyExists, isNotFound } from '../platform/platform-file-errors'
import { runPlatformEffect } from '../platform/platform-services'
import { readFileText, throughTemporaryFile } from './platform-file-access'

export const ENVIRONMENT_IDENTITY_FILE = 'environment-identity.json'
const environmentIdentityFileSchema = Schema.Struct({ environmentId: Schema.NonEmptyString })

async function readIdentity(file: string) {
  try {
    const decoded = safeDecodeUnknown(
      environmentIdentityFileSchema,
      JSON.parse(await readFileText(file)),
    )
    if (!decoded.success) {
      throw new Error(`Invalid Environment identity file ${file}: ${decoded.issues.join('; ')}`)
    }
    return decoded.data.environmentId
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

/** Writes a new identity beside the file and links it into place, which fails if one exists. */
async function createIdentity(file: string) {
  const text = `${JSON.stringify({ environmentId: globalThis.crypto.randomUUID() })}\n`
  await runPlatformEffect(
    throughTemporaryFile(file, text, { removeAfter: 'always' }, (fs, temporary) =>
      fs.link(temporary, file),
    ).pipe(Effect.catchIf(isAlreadyExists, () => Effect.void)),
  )
}

async function loadOrCreateIdentity(file: string) {
  const existing = await readIdentity(file)
  if (existing !== null) return existing
  await createIdentity(file)
  const created = await readIdentity(file)
  if (created === null) throw new Error(`The Environment identity file ${file} was not created.`)
  return created
}

export function createFileEnvironmentIdentity(file: string) {
  let loaded: Promise<string> | undefined
  const identity: EnvironmentIdentityShape = {
    current: () =>
      Effect.tryPromise({
        try: () => {
          loaded ??= loadOrCreateIdentity(file).catch((error: unknown) => {
            loaded = undefined
            throw error
          })
          return loaded
        },
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }),
  }
  return identity
}
