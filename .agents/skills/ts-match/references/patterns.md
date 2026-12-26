# Pattern helpers & structural matching reference

Read this reference when using `match(...)`, `P.*` / `p*` helpers, captures, collections, or structural pattern diagnostics.

## Pattern helper catalog (`P.*` and named `p*`)

Every `P.*` helper has a matching tree-shakable named `p*` export from `@openwaggle/ts-match` and `@openwaggle/ts-match/patterns`:

- **Wildcard:** `P._` (`pWildcard`), `P.any` (`pAny`)
- **Primitives:** `P.string`, `P.number`, `P.boolean`, `P.bigint`, `P.symbol`, `P.null`, `P.undefined`
- **Numeric & string:** `P.nan`, `P.finite`, `P.integer`, `P.regex(regex)`
- **Instances & truthiness:** `P.date` (valid `Date`), `P.error`, `P.regexp`, `P.nullish`, `P.falsy`, `P.truthy`, `P.instanceOf(Constructor)`
- **Temporal (zero-dep, native only):** `P.temporal`, `P.temporalInstant`, `P.temporalPlainDate`, `P.temporalPlainTime`, `P.temporalPlainDateTime`, `P.temporalZonedDateTime`, `P.temporalDuration`, `P.temporalPlainYearMonth`, `P.temporalPlainMonthDay`
- **Combinators:** `P.literal(value)`, `P.union(...patterns)`, `P.intersection(...patterns)`, `P.exclude(pattern)`, `P.optional(pattern)`, `P.exact(pattern)`, `P.when(predicate)`
- **Collections:** `P.array(pattern)`, `P.nonEmptyArray(pattern)`, `P.tuple([...])`, `P.rest(pattern)`, `P.record(key, value)`, `P.nonEmptyRecord(key, value)`, `P.map(key, value)` / `P.map([k, v], ...)`, `P.set(value)` / `P.set(v1, v2, ...)`
- **Captures:** `P.select()`, `P.select(name)`, `P.select(name, pattern)`, `P.collect(name, pattern)`

Literal equality uses `Object.is`. Plain objects match structurally (extra keys allowed unless wrapped in `P.exact(...)`). Bare arrays match as fixed-length tuples unless `P.rest(...)` is the final element.

## `P.intersection(...)`

Composes two or more patterns that must all match the same value. Captures (`P.select` / `P.collect`) commit only when all members succeed.

```ts
import { match, P } from '@openwaggle/ts-match'

type AuditEvent = { kind: 'create' | 'update' | 'read'; actorId?: string }
declare const event: AuditEvent

const hasActor = { actorId: P.string }
const isWrite = { kind: P.union('create', 'update') }

const label = match(event)
  .with(P.intersection(hasActor, isWrite), (v) => `${v.actorId}:${v.kind}`)
  .otherwise(() => 'read-only')
```

## Selections (`P.select`) and collection captures (`P.collect`)

- No `P.select`: handler receives the matched value.
- One anonymous `P.select()`: handler receives the selected value directly.
- Named `P.select('name', pattern?)`: handler receives an object of named captures.
- Never mix anonymous `P.select()` with named `P.select('x')` or `P.collect('xs', ...)` in one pattern.
- Use `P.collect(name, pattern)` inside repeated containers (`P.array`, `P.nonEmptyArray`, `P.record`, `P.nonEmptyRecord`, `P.map`, `P.set`):

```ts
match(['u1', 42, 'u2']).with(
  P.array(P.union(P.collect('ids', P.string), P.collect('counts', P.number))),
  ({ ids, counts }) => ({ ids, counts }),
)
```

`P.collect(...)` is not a filter—every item in the container must match the element pattern (use `P.union(...)` for mixed items). Empty matching containers produce `[]`. Collection names cannot collide with named selection names.

## Compiled structural handlers (`match.handler<T>()`)

```ts
type Item = { type: 'text'; body: string } | { type: 'count'; value: number }

const summarize = match
  .handler<Item>()
  .returnType<string>()
  .with({ type: 'text', body: P.select() }, (body) => body.trim())
  .with({ type: 'count' }, ({ value }) => `#${String(value)}`)
  .exhaustive()
```

## Common pattern diagnostics

- `ts-match: match is not exhaustive` -> add missing `.with(...)` branches or `.otherwise(...)`.
- `ts-match: invalid P.select(...) usage` -> use one anonymous selection, do not mix anonymous and named selections, and move `P.select(...)` out of repeated/negative containers (`P.array`, `P.record`, `P.map`, `P.set`, `P.exclude`); use `P.collect(name, pattern)` inside repeated containers.
- `ts-match: invalid P.collect(...) usage` -> place `P.collect(name, pattern)` only inside repeated containers, never inside `P.exclude(...)`, and do not mix with anonymous `P.select()` or collide with named `P.select(...)` names.
- `ts-match: invalid P.rest(...) usage` -> place `P.rest(...)` only as the final tuple element.
