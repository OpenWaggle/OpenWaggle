import { OPENWAGGLE_EXTENSION_BROKER } from '@shared/constants/extension-broker'
import { type DecodingSchema, safeDecodeUnknown } from '@shared/schema'
import {
  extensionSqliteClosePayloadSchema,
  extensionSqliteGetPayloadSchema,
  extensionSqliteMigratePayloadSchema,
  extensionSqliteOpenPayloadSchema,
  extensionSqliteQueryPayloadSchema,
  extensionSqliteRunPayloadSchema,
  extensionSqliteTransactionPayloadSchema,
} from '@shared/schemas/extension-broker-host-capabilities'
import type {
  ExtensionInvokeInput,
  ExtensionInvokeSuccessValue,
} from '@shared/types/extension-broker'
import type { Effect as EffectType } from 'effect/Effect'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import type { ExtensionSqliteHostError } from '../errors'
import type { ExtensionPackageScope } from '../extensions/types'
import {
  ExtensionSqliteHost,
  type ExtensionSqliteHostShape,
  type ExtensionSqliteOwner,
} from '../ports/extension-sqlite-host'
import { auditedFailure, auditedSuccess } from './extension-capability-broker-audit'
import { unsupportedMethod } from './extension-capability-broker-openwaggle-common'

const { CAPABILITY, METHOD, FAILURE_CODE } = OPENWAGGLE_EXTENSION_BROKER

interface SqliteRouteInput {
  readonly invocation: ExtensionInvokeInput
  readonly packageScope: ExtensionPackageScope
  readonly timestamp: number
}

type SqliteOperation<A> = (
  host: ExtensionSqliteHostShape,
  owner: ExtensionSqliteOwner,
  payload: A,
) => EffectType<ExtensionInvokeSuccessValue, ExtensionSqliteHostError>

function failure(
  input: SqliteRouteInput,
  code: (typeof FAILURE_CODE)[keyof typeof FAILURE_CODE],
  message: string,
  issues?: readonly string[],
) {
  return auditedFailure({
    invocation: input.invocation,
    code,
    message,
    ...(issues !== undefined ? { issues } : {}),
    timestamp: input.timestamp,
  })
}

function resultBase(input: SqliteRouteInput) {
  return {
    extensionId: input.invocation.extensionId,
    contributionId: input.invocation.contributionId,
    capability: CAPABILITY.SQLITE,
  } as const
}

/**
 * The extension is the one the broker authorized, never one a payload names: the handle ids a
 * package holds are checked against this owner, so two packages cannot reach each other's files.
 */
function routeDecoded<A>(
  input: SqliteRouteInput,
  schema: DecodingSchema<A>,
  operate: SqliteOperation<A>,
) {
  const decoded = safeDecodeUnknown(schema, input.invocation.payload)
  if (!decoded.success) {
    return failure(
      input,
      FAILURE_CODE.INVALID_PAYLOAD,
      'Invalid extension SQLite payload.',
      decoded.issues,
    )
  }
  const owner = { extensionId: input.invocation.extensionId, packageScope: input.packageScope }
  return Effect.gen(function* () {
    const host = yield* Effect.serviceOption(ExtensionSqliteHost)
    if (Option.isNone(host)) {
      return yield* failure(
        input,
        FAILURE_CODE.UNSUPPORTED_CAPABILITY,
        'The SQLite capability is not available in this runtime.',
      )
    }
    const value = yield* operate(host.value, owner, decoded.data)
    return yield* auditedSuccess({
      invocation: input.invocation,
      timestamp: input.timestamp,
      value,
    })
  }).pipe(Effect.catch((error) => failure(input, FAILURE_CODE.INVALID_PAYLOAD, error.message)))
}

function routeOpen(input: SqliteRouteInput) {
  const base = resultBase(input)
  return routeDecoded(input, extensionSqliteOpenPayloadSchema, (host, owner, payload) =>
    host.open({ owner, name: payload.name }).pipe(
      Effect.map((opened) => ({
        ...base,
        method: METHOD.OPEN,
        databaseId: opened.databaseId,
        name: opened.name,
      })),
    ),
  )
}

function routeQuery(input: SqliteRouteInput) {
  const base = resultBase(input)
  return routeDecoded(input, extensionSqliteQueryPayloadSchema, (host, owner, payload) =>
    host.query({ owner, ...payload }).pipe(
      Effect.map((rows) => ({
        ...base,
        method: METHOD.QUERY,
        databaseId: payload.databaseId,
        rows,
      })),
    ),
  )
}

function routeGet(input: SqliteRouteInput) {
  const base = resultBase(input)
  return routeDecoded(input, extensionSqliteGetPayloadSchema, (host, owner, payload) =>
    host
      .get({ owner, ...payload })
      .pipe(
        Effect.map((row) => ({ ...base, method: METHOD.GET, databaseId: payload.databaseId, row })),
      ),
  )
}

function routeRun(input: SqliteRouteInput) {
  const base = resultBase(input)
  return routeDecoded(input, extensionSqliteRunPayloadSchema, (host, owner, payload) =>
    host.run({ owner, ...payload }).pipe(
      Effect.map((result) => ({
        ...base,
        method: METHOD.RUN,
        databaseId: payload.databaseId,
        ...result,
      })),
    ),
  )
}

function routeTransaction(input: SqliteRouteInput) {
  const base = resultBase(input)
  return routeDecoded(input, extensionSqliteTransactionPayloadSchema, (host, owner, payload) =>
    host.transaction({ owner, ...payload }).pipe(
      Effect.map((results) => ({
        ...base,
        method: METHOD.TRANSACTION,
        databaseId: payload.databaseId,
        results,
      })),
    ),
  )
}

function routeMigrate(input: SqliteRouteInput) {
  const base = resultBase(input)
  return routeDecoded(input, extensionSqliteMigratePayloadSchema, (host, owner, payload) =>
    host.migrate({ owner, ...payload }).pipe(
      Effect.map((result) => ({
        ...base,
        method: METHOD.MIGRATE,
        databaseId: payload.databaseId,
        ...result,
      })),
    ),
  )
}

function routeClose(input: SqliteRouteInput) {
  const base = resultBase(input)
  return routeDecoded(input, extensionSqliteClosePayloadSchema, (host, owner, payload) =>
    host.close({ owner, ...payload }).pipe(
      Effect.map(() => ({
        ...base,
        method: METHOD.CLOSE,
        databaseId: payload.databaseId,
        closed: true,
      })),
    ),
  )
}

const SQLITE_ROUTES = new Map<string, (input: SqliteRouteInput) => ReturnType<typeof routeOpen>>([
  [METHOD.OPEN, routeOpen],
  [METHOD.QUERY, routeQuery],
  [METHOD.GET, routeGet],
  [METHOD.RUN, routeRun],
  [METHOD.TRANSACTION, routeTransaction],
  [METHOD.MIGRATE, routeMigrate],
  [METHOD.CLOSE, routeClose],
])

export function routeSqliteCapability(input: SqliteRouteInput) {
  const route = SQLITE_ROUTES.get(input.invocation.method)
  return route === undefined ? unsupportedMethod(input) : route(input)
}
