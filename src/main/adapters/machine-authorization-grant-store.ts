import { parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import { jsonObjectSchema, storedAuthorizationGrantSchema } from '@shared/schemas/validation'
import {
  type AgentAuthorizationScopeKey,
  authorizationScopeKeysMatch,
  isAgentAuthorizationCapability,
  type ScopedAuthorizationGrant,
} from '@shared/types/agent-authorization-grants'
import type { JsonObject, JsonValue } from '@shared/types/json'
import { createLogger } from '../logger'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import { fileTextIfPresent, writeFileAtomically } from './platform-file-access'

/*
 * Approvals kept on this machine (ADR 0101, issue #702 PR 3): today the pull request tools'
 * "Always allow", which must not travel with the project's `.openwaggle/settings.json` to a
 * teammate. One JSON file in the Session Host's state folder, beside its database:
 *
 *   { "grants": [{ "requester", "requesterId", "capability", "resource", "grantedAt" }] }
 *
 * A file is not a migration, and it is the person's alone (mode 0600). Like the project file, a
 * grant this build cannot read (a newer build's capability, say) is skipped and kept as written,
 * and so is every top-level key it does not know. A file that is not a JSON object fails every
 * read and is never overwritten: the caller treats that as no grant.
 *
 * The Host loads this file with the pull request tools' module (pull-request-tools-module-file.ts),
 * the first time a pull request write asks, a grant is kept, or Settings lists or revokes one. Every
 * call reads the file again, so a grant another process kept counts on the next ask.
 */

const logger = createLogger('machine-authorization-grants')

export const MACHINE_AUTHORIZATION_GRANTS_FILE = 'authorization-grants.json'
const GRANTS_KEY = 'grants'
const JSON_INDENT_SPACES = 2
const FILE_MODE = 0o600

/** One entry of `grants`: the grant it decodes to, or the raw JSON a write puts back unchanged. */
interface StoredEntry {
  readonly grant: ScopedAuthorizationGrant | null
  readonly raw: JsonValue
}

interface StoredGrants {
  readonly fields: JsonObject
  readonly entries: readonly StoredEntry[]
}

const EMPTY: StoredGrants = { fields: {}, entries: [] }

function decodeEntry(raw: JsonValue) {
  const decoded = safeDecodeUnknown(storedAuthorizationGrantSchema, raw)
  if (!decoded.success || !isAgentAuthorizationCapability(decoded.data.capability)) {
    const entry: StoredEntry = { grant: null, raw }
    return entry
  }
  const { requester, requesterId, capability, resource, grantedAt } = decoded.data
  const entry: StoredEntry = {
    grant: {
      requester,
      requesterId,
      capability,
      ...(resource === undefined ? {} : { resource }),
      grantedAt,
    },
    raw,
  }
  return entry
}

/** Each file and skipped count already logged. */
const loggedSkips = new Set<string>()

async function readStored(file: string) {
  const text = await runPlatformEffect(fileTextIfPresent(file))
  if (text === undefined) return EMPTY
  const decoded = safeDecodeUnknown(
    jsonObjectSchema,
    text.trim().length > 0 ? parseJsonUnknown(text) : {},
  )
  if (!decoded.success) {
    throw new Error(`${file} does not hold a JSON object, so it was neither read nor overwritten.`)
  }
  const fields: JsonObject = decoded.data
  const list = fields[GRANTS_KEY] ?? []
  if (!Array.isArray(list)) {
    throw new Error(`The "${GRANTS_KEY}" in ${file} is not a list, so it was left as it is.`)
  }
  const entries = list.map(decodeEntry)
  const skipped = entries.filter((entry) => entry.grant === null).length
  // Read on every pull request write it decides: logged once per file and count.
  const logged = `${String(skipped)}:${file}`
  if (skipped > 0 && !loggedSkips.has(logged)) {
    loggedSkips.add(logged)
    logger.warn('Skipped approvals on this machine that this build cannot read', { file, skipped })
  }
  const stored: StoredGrants = { fields, entries }
  return stored
}

function writeStored(file: string, stored: StoredGrants, entries: readonly StoredEntry[]) {
  const body = { ...stored.fields, [GRANTS_KEY]: entries.map((entry) => entry.raw) }
  return runPlatformEffect(
    writeFileAtomically(file, `${JSON.stringify(body, null, JSON_INDENT_SPACES)}\n`, {
      mode: FILE_MODE,
      durable: true,
    }),
  )
}

/**
 * One read-change-write at a time per file, across every store over the same folder. A Host has
 * one such file, so the tails are kept rather than cleaned up.
 */
const fileTails = new Map<string, Promise<unknown>>()

function inFileQueue<A>(file: string, work: () => Promise<A>) {
  const run = (fileTails.get(file) ?? Promise.resolve()).then(work, work)
  fileTails.set(
    file,
    run.catch(() => undefined),
  )
  return run
}

function matches(entry: StoredEntry, key: AgentAuthorizationScopeKey) {
  return entry.grant !== null && authorizationScopeKeysMatch(entry.grant, key)
}

/** The approvals kept in `directory`, the Session Host's state folder outside tests. */
export function createMachineAuthorizationGrantStore(directory: string) {
  const file = platformPath().join(directory, MACHINE_AUTHORIZATION_GRANTS_FILE)
  return {
    /** Every grant this build can apply. Throws when the file cannot be read. */
    list: async () => {
      const stored = await inFileQueue(file, () => readStored(file))
      return stored.entries.flatMap((entry) => (entry.grant ? [entry.grant] : []))
    },
    /** Keeps a grant, replacing one for the same key. */
    grant: (key: AgentAuthorizationScopeKey, grantedAt = Date.now()) =>
      inFileQueue(file, async () => {
        const stored = await readStored(file)
        const grant: ScopedAuthorizationGrant = {
          requester: key.requester,
          requesterId: key.requesterId,
          capability: key.capability,
          ...(key.resource === undefined ? {} : { resource: key.resource }),
          grantedAt,
        }
        const entries = [
          ...stored.entries.filter((entry) => !matches(entry, key)),
          { grant, raw: { ...grant } },
        ]
        await writeStored(file, stored, entries)
      }),
    /** Removes the grant for `key`; true when there was one. */
    revoke: (key: AgentAuthorizationScopeKey) =>
      inFileQueue(file, async () => {
        const stored = await readStored(file)
        const entries = stored.entries.filter((entry) => !matches(entry, key))
        if (entries.length === stored.entries.length) return false
        await writeStored(file, stored, entries)
        return true
      }),
  }
}
