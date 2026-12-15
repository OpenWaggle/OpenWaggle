/**
 * This Environment's identity (ADR 0080), kept in a file in the Session Host's state folder. It is
 * random and created once: the first reader writes it, and a reader that loses the race to create
 * it reads the winner's. Memory records it on every Note (#622 decision 21).
 */
import { randomUUID } from 'node:crypto'
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { safeDecodeUnknown, Schema } from '@shared/schema'
import { isEnoent, isNodeError } from '@shared/utils/node-error'
import * as Effect from 'effect/Effect'
import type { EnvironmentIdentityShape } from '../ports/environment-identity'

export const ENVIRONMENT_IDENTITY_FILE = 'environment-identity.json'
const environmentIdentityFileSchema = Schema.Struct({ environmentId: Schema.NonEmptyString })

async function readIdentity(file: string) {
  try {
    const decoded = safeDecodeUnknown(
      environmentIdentityFileSchema,
      JSON.parse(await readFile(file, 'utf8')),
    )
    if (!decoded.success) {
      throw new Error(`Invalid Environment identity file ${file}: ${decoded.issues.join('; ')}`)
    }
    return decoded.data.environmentId
  } catch (error) {
    if (isEnoent(error)) return null
    throw error
  }
}

/** Writes a new identity beside the file and links it into place, which fails if one exists. */
async function createIdentity(file: string) {
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  await writeFile(temporary, `${JSON.stringify({ environmentId: randomUUID() })}\n`, 'utf8')
  try {
    await link(temporary, file)
  } catch (error) {
    if (!isNodeError(error, 'EEXIST')) throw error
  } finally {
    await rm(temporary, { force: true })
  }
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
