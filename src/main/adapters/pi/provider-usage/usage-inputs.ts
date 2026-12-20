import {
  getAgentDir,
  readStoredCredential,
  resolveConfigValueOrThrow,
} from '@earendil-works/pi-coding-agent'
import { TIME_UNIT } from '@shared/constants/time'
import { readEnvironmentVariables } from '../../../env'
import { platformPath } from '../../../platform/platform-services'
import { sha256 } from '../../platform/hashing'

/**
 * A provider credential as the usage readers see it: read from Pi's `auth.json` without a lock,
 * a write, or a refresh (ADR 0091). Pi renews an OAuth sign-in only when a model request needs
 * it; a usage read that renewed it could spend a rotated refresh token another Pi process still
 * holds and sign that process out.
 */
export type PiUsageCredential =
  | {
      readonly type: 'oauth'
      readonly access: string
      /** When the access token expires, in epoch milliseconds, when Pi stored it. */
      readonly expires?: number
      readonly accountId?: string
    }
  | { readonly type: 'api_key'; readonly key: string }

/** Reads one provider's stored credential; tests point it at their own `auth.json`. */
export type PiUsageCredentialSource = (providerId: string) => PiUsageCredential | undefined

/** Pi's own one-off read: no store, no lock, no key resolution, no refresh. */
export function piStoredUsageCredentials(authPath?: string) {
  const source: PiUsageCredentialSource = (providerId) => {
    const stored = readStoredCredential(
      providerId,
      authPath ?? platformPath().join(getAgentDir(), 'auth.json'),
    )
    if (stored?.type === 'oauth') {
      if (typeof stored.access !== 'string' || stored.access === '') return undefined
      const accountId = stored.accountId
      return {
        type: 'oauth',
        access: stored.access,
        ...(Number.isFinite(stored.expires) && stored.expires > 0
          ? { expires: stored.expires }
          : {}),
        ...(typeof accountId === 'string' && accountId !== '' ? { accountId } : {}),
      }
    }
    if (stored?.type === 'api_key' && typeof stored.key === 'string' && stored.key.trim() !== '') {
      return { type: 'api_key', key: stored.key.trim() }
    }
    return undefined
  }
  return source
}

/** A Pi key reference that names a shell command (`!op read …`). */
function isKeyCommand(key: string) {
  return key.startsWith('!')
}

export type ResolvedUsageKey =
  | { readonly kind: 'key'; readonly key: string }
  | { readonly kind: 'command' }
  | { readonly kind: 'none' }

/**
 * The API key a stored credential names: a literal or `$VARIABLE` reference, resolved as Pi does.
 * A shell command is never run to read usage, since a poll would run it every few minutes. With
 * no stored key, the provider's own environment variable, as Pi falls back to it.
 */
export function resolveUsageApiKey(
  credential: PiUsageCredential | undefined,
  environmentVariable: string,
) {
  const none: ResolvedUsageKey = { kind: 'none' }
  const keyOf = (key: string) => {
    const resolved: ResolvedUsageKey = { kind: 'key', key }
    return resolved
  }
  if (credential?.type === 'oauth') return keyOf(credential.access)
  if (credential?.type === 'api_key') {
    if (isKeyCommand(credential.key)) return { kind: 'command' } satisfies ResolvedUsageKey
    try {
      return keyOf(resolveConfigValueOrThrow(credential.key, 'API key'))
    } catch {
      return none
    }
  }
  const fromEnvironment = readEnvironmentVariables([environmentVariable])[environmentVariable]
  return fromEnvironment ? keyOf(fromEnvironment) : none
}

/** A credential's identity for the cooldown and the kept rows, never the secret itself. */
export function credentialFingerprint(providerId: string, secret: string) {
  return sha256(`${providerId}\n${secret}`, 'hex')
}

/**
 * Reading values out of a provider's usage answer. Every answer is unchecked JSON, so each field
 * is read on its own and a field that is missing or malformed is unknown, never zero.
 */

const SECONDS_PER_HOUR = TIME_UNIT.SECONDS_PER_MINUTE * TIME_UNIT.MINUTES_PER_HOUR
const SECONDS_PER_DAY = SECONDS_PER_HOUR * TIME_UNIT.HOURS_PER_DAY
const DAYS_PER_WEEK = 7
/** Epoch values below this are seconds, above it milliseconds (year 33658 in seconds). */
const EPOCH_MILLISECONDS_FROM = 1_000_000_000_000
const PERCENT = 100
/** Percents keep one decimal. */
const TENTHS = 10

/** A JSON object's fields, each still unknown. */
export type UsageFields = ReadonlyMap<string, unknown>

export function fieldsOf(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const fields: UsageFields = new Map(Object.entries(value))
  return fields
}

export function fieldsAt(fields: UsageFields | undefined, name: string) {
  return fieldsOf(fields?.get(name))
}

/** A finite number, or a numeric string such as `"62500.00"`; blank is unknown. */
export function numberOf(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function nonEmptyStringOf(value: unknown) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Epoch seconds or milliseconds, or an ISO 8601 time, as epoch milliseconds. */
export function timestampOf(value: unknown) {
  const number = numberOf(value)
  if (number !== undefined) {
    if (number <= 0) return null
    return number < EPOCH_MILLISECONDS_FROM ? number * TIME_UNIT.MILLISECONDS_PER_SECOND : number
  }
  if (typeof value !== 'string') return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

/** Percent used, rounded to one decimal so the payload's float tail does not reach the row. */
export function percentOf(value: number) {
  return Math.max(0, Math.round(value * TENTHS) / TENTHS)
}

export function usedPercentOf(used: number, limit: number) {
  return limit > 0 ? percentOf((used / limit) * PERCENT) : null
}

/** A rolling window's name from its length: "5 hours", "Day", "Week", "30 days". */
export function windowLabel(seconds: number | undefined) {
  if (seconds === undefined || seconds <= 0) return 'Limit'
  if (seconds % SECONDS_PER_DAY === 0) {
    const days = seconds / SECONDS_PER_DAY
    if (days === 1) return 'Day'
    return days === DAYS_PER_WEEK ? 'Week' : `${String(days)} days`
  }
  if (seconds % SECONDS_PER_HOUR === 0) {
    const hours = seconds / SECONDS_PER_HOUR
    return hours === 1 ? 'Hour' : `${String(hours)} hours`
  }
  const minutes = Math.round(seconds / TIME_UNIT.SECONDS_PER_MINUTE)
  return `${String(minutes)} min`
}

/** A window id from its name: `5 hours` → `5-hours`. */
export function windowId(label: string) {
  return label.toLowerCase().replaceAll(/[^a-z0-9]+/gu, '-')
}

const MONEY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const COUNT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })

export function formatUsd(amount: number) {
  return MONEY.format(amount)
}

export function formatCount(amount: number) {
  return COUNT.format(amount)
}
