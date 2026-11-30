import { TERMINAL } from '@shared/constants/resource-limits'
import { Schema, SchemaCheck } from '@shared/schema'
import type {
  DesktopTerminalCommand,
  DesktopTerminalResult,
} from '@shared/types/desktop-terminal-service'
import { terminalEnvironmentSchema, terminalInputIncarnationSchema } from './terminal'

const MAX_DESKTOP_TERMINAL_ID_LENGTH = 8192
const MAX_DESKTOP_TERMINAL_TEXT_LENGTH = 4 * 1024 * 1024
const MAX_DESKTOP_TERMINAL_PORTS = 1024
const MAX_DESKTOP_TERMINAL_SNAPSHOTS = 4096

const id = Schema.String.pipe(
  Schema.check(SchemaCheck.minLength(1)),
  Schema.check(SchemaCheck.maxLength(MAX_DESKTOP_TERMINAL_ID_LENGTH)),
)
const integer = Schema.Number.pipe(
  Schema.check(SchemaCheck.int()),
  Schema.check(SchemaCheck.nonNegative()),
)
const text = Schema.String.pipe(
  Schema.check(SchemaCheck.maxLength(MAX_DESKTOP_TERMINAL_TEXT_LENGTH)),
)
const target = { ownerKey: id, terminalId: id }
const dimensions = {
  cols: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(TERMINAL.MIN_COLS, TERMINAL.MAX_COLS)),
  ),
  rows: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(TERMINAL.MIN_ROWS, TERMINAL.MAX_ROWS)),
  ),
}
const identity = Schema.Struct({
  generation: id,
  sequence: integer,
  incarnation: Schema.optionalKey(terminalInputIncarnationSchema),
})
const open = Schema.Struct({
  ...target,
  ...dimensions,
  cwd: id,
  env: Schema.optionalKey(terminalEnvironmentSchema),
  inputGeneration: Schema.optionalKey(id),
})

function command<K extends string, A>(operation: K, input: Schema.Codec<A>) {
  return Schema.Struct({
    service: Schema.Literal('terminal'),
    operation: Schema.Literal(operation),
    input,
  })
}

export const desktopTerminalCommandSchema: Schema.Codec<DesktopTerminalCommand> = Schema.Union([
  command('getActivitySnapshot', Schema.Struct({})),
  command('open', open),
  command('restart', open),
  command(
    'write',
    Schema.Struct({
      ...target,
      data: Schema.String.pipe(
        Schema.check(SchemaCheck.maxLength(TERMINAL.MAX_PROJECT_ACTION_INPUT_BYTES)),
      ),
      identity: Schema.optionalKey(identity),
      intent: Schema.optionalKey(
        Schema.Struct({ kind: Schema.Literal('project-action'), executionId: id }),
      ),
    }),
  ),
  command(
    'sendInputNow',
    Schema.Struct({
      ...target,
      incarnation: Schema.optionalKey(terminalInputIncarnationSchema),
    }),
  ),
  command(
    'acknowledgeOutput',
    Schema.Struct({ ...target, outputGeneration: integer, endOffset: integer }),
  ),
  command('migrateOwner', Schema.Struct({ fromOwnerKey: id, toOwnerKey: id })),
  command('resize', Schema.Struct({ ...target, ...dimensions })),
  command('clear', Schema.Struct(target)),
  command('assessClose', Schema.Struct(target)),
  command('close', Schema.Struct({ ...target, deleteHistory: Schema.Boolean })),
  command('closeAllForOwner', Schema.Struct({ ownerKey: id, deleteHistory: Schema.Boolean })),
  command('closeAllUnderPath', Schema.Struct({ directoryPath: id, deleteHistory: Schema.Boolean })),
  command('attachSurface', Schema.Struct({ terminalKey: id, surfaceId: integer })),
  command('detachTerminal', Schema.Struct({ ...target, surfaceId: integer })),
  command('detachSurface', Schema.Struct({ surfaceId: integer })),
  command('closeAll', Schema.Struct({})),
])

const ports = Schema.Array(integer).pipe(
  Schema.check(SchemaCheck.maxItems(MAX_DESKTOP_TERMINAL_PORTS)),
)
const portPreviews = Schema.Array(Schema.Struct({ host: id, port: integer, url: id })).pipe(
  Schema.check(SchemaCheck.maxItems(MAX_DESKTOP_TERMINAL_PORTS)),
)
const attach = Schema.Struct({
  inputIncarnation: Schema.optionalKey(terminalInputIncarnationSchema),
  history: text,
  outputBytes: integer,
  outputGeneration: integer,
  readiness: Schema.NullOr(
    Schema.Struct({
      phase: Schema.Literals(['spawning', 'awaiting-prompt', 'ready']),
      generation: integer,
    }),
  ),
  pendingInputBytes: Schema.optionalKey(integer),
  running: Schema.Boolean,
  cwdMissing: Schema.optionalKey(Schema.Boolean),
  exitCode: Schema.optionalKey(Schema.Number),
  processName: Schema.NullOr(text),
  ports,
  portPreviews: Schema.optionalKey(portPreviews),
  projectActionPending: Schema.Boolean,
})
const write = Schema.Union([
  Schema.Struct({
    status: Schema.Literals(['written', 'queued']),
    acceptedBytes: integer,
    identity: Schema.optionalKey(identity),
  }),
  Schema.Struct({
    status: Schema.Literal('rejected'),
    acceptedBytes: Schema.Literal(0),
    identity: Schema.optionalKey(identity),
    reason: Schema.Literals([
      'empty',
      'input-too-large',
      'queue-full',
      'terminal-not-open',
      'stale-generation',
      'stale-sequence',
      'sequence-gap',
      'sequence-conflict',
      'project-action-pending',
    ]),
  }),
])

function result<K extends string, A>(operation: K, value: Schema.Codec<A>) {
  return Schema.Struct({
    service: Schema.Literal('terminal'),
    operation: Schema.Literal(operation),
    value,
  })
}

export const desktopTerminalResultSchema: Schema.Codec<DesktopTerminalResult> = Schema.Union([
  result(
    'getActivitySnapshot',
    Schema.Struct({
      revision: integer,
      truncated: Schema.Boolean,
      summaries: Schema.Array(
        Schema.Struct({
          ...target,
          activityStatus: Schema.Literals(['unknown', 'idle', 'running']),
          processName: Schema.NullOr(text),
          ports,
          portPreviews: Schema.optionalKey(portPreviews),
          projectActionPending: Schema.Boolean,
        }),
      ).pipe(Schema.check(SchemaCheck.maxItems(MAX_DESKTOP_TERMINAL_SNAPSHOTS))),
    }),
  ),
  result('open', attach),
  result('restart', attach),
  result('write', write),
  result(
    'sendInputNow',
    Schema.Union([
      Schema.Struct({ status: Schema.Literal('released'), releasedBytes: integer }),
      Schema.Struct({
        status: Schema.Literals(['already-ready', 'terminal-not-open']),
        releasedBytes: Schema.Literal(0),
      }),
    ]),
  ),
  result(
    'migrateOwner',
    Schema.Struct({
      terminalIds: Schema.Array(id).pipe(
        Schema.check(SchemaCheck.maxItems(MAX_DESKTOP_TERMINAL_SNAPSHOTS)),
      ),
    }),
  ),
  result(
    'assessClose',
    Schema.Union([
      Schema.Struct({
        disposition: Schema.Literal('safe'),
        reason: Schema.Literals(['dead', 'idle']),
      }),
      Schema.Struct({
        disposition: Schema.Literal('confirm'),
        reason: Schema.Literals(['active', 'uncertain']),
        processNames: Schema.Array(text).pipe(
          Schema.check(SchemaCheck.maxItems(MAX_DESKTOP_TERMINAL_SNAPSHOTS)),
        ),
        ports,
      }),
    ]),
  ),
  result('acknowledgeOutput', Schema.Null),
  result('resize', Schema.Null),
  result('clear', Schema.Null),
  result('close', Schema.Null),
  result('closeAllForOwner', Schema.Null),
  result('closeAllUnderPath', Schema.Null),
  result('attachSurface', Schema.Null),
  result('detachTerminal', Schema.Null),
  result('detachSurface', Schema.Null),
  result('closeAll', Schema.Null),
])
