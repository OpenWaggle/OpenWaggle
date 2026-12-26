---
name: ts-match
description: Use when writing or reviewing code with @openwaggle/ts-match: match, matchBy, P patterns, exhaustive unions, isMatching, assertMatching, or its ESLint rules.
---

# ts-match usage skill

`@openwaggle/ts-match` is a zero-dependency TypeScript-first pattern matching library for exhaustive discriminated-union dispatch (`matchBy`), structural matching (`match`), compiled hot-path handlers (`.handler`), promise-aware matching (`.promise`), runtime guards/assertions (`isMatching` / `assertMatching`), and optional ESLint flat-config rules (`@openwaggle/ts-match/eslint`).

Keep plain `if` when a simple condition is clearer.

It needs TypeScript 6.0.2 or later. On 5.x, handler return literals widen to `string`.

## Quick decision guide

| Scenario                                                                         | Preferred API                                                              |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Closed discriminated union switched on one key or nested path                    | `matchBy(value, 'type').with(...).exhaustive()`                            |
| Reusable / hot-path / `.map(...)` discriminant dispatcher                        | `matchBy.handler<Action>()('type').cases({...})` or `.with().exhaustive()` |
| Structural, tuple, array, record, Map/Set, or capture (`P.select` / `P.collect`) | `match(value).with(...).exhaustive()` or `.otherwise(...)`                 |
| Reusable / hot-path / `.map(...)` structural matcher                             | `match.handler<Event>().with(...).exhaustive()`                            |
| Lock one return type at every branch (reducers, UI renderers, DTOs)              | Chain `.returnType<State>()` right after `match(...)` or `matchBy(...)`    |
| Discriminant dispatch needing an extra runtime condition on some values          | `matchBy(value, 'type').when(predicate, handler)`                          |
| Compose reusable patterns that must all match one value                          | `P.intersection(patternA, patternB)` / `pIntersection(...)`                |
| Input itself is `Promise<T>` or `T \| PromiseLike<T>`                            | `match.promise(source)` / `matchBy.promise(source, path)`                  |
| Promise-backed input returning `{ ok, value \| error }` instead of rejecting     | `.safeExhaustive()` or `.safeOtherwise(fallback)` on promise builders      |
| Non-throwing runtime type guard or `.filter(...)` predicate                      | `isMatching(pattern)` / `isMatching(pattern, value)`                       |
| Throwing boundary validation with `mismatchPath` and `reason`                    | `assertMatching(pattern, value)` (throws `PatternMismatchError`)           |
| Enforce idiomatic `ts-match` usage in ESLint v9+ flat config                     | `import tsMatch from '@openwaggle/ts-match/eslint'`                        |

## Valid imports

```ts
import { assertMatching, group, isMatching, match, matchBy, P } from '@openwaggle/ts-match'
import type { InferPattern, MatchByPath, MatchedValue, MatchPromiseResult } from '@openwaggle/ts-match'
```

Focused subpaths: `@openwaggle/ts-match/match`, `/match-by`, `/patterns`, `/assertions`, `/errors`, `/group`, `/eslint`. Never import from `src`, `dist`, or internal files.

## Hard rules for agents

- Import only public APIs listed here or in `README.md`; never invent helpers or use internal paths.
- Always finalize every `match` / `matchBy` / `.handler` chain with a terminal (`.exhaustive()`, `.otherwise(...)`, `.cases(...)`, `.safeExhaustive()`, or `.safeOtherwise(...)`).
- Prefer chained `matchBy(value, 'type').with(...).exhaustive()` for closed discriminated unions.
- Use `matchBy.handler<T>()(path)` or `match.handler<T>()` in hot loops, reducers, and `.map(...)` callbacks—never inline `.cases({...})` inside a loop or manually annotate `Extract<...>` handlers.
- Chain `.returnType<Expected>()` when every branch must return one domain type so mistakes fail at the offending branch.
- Use variadic `.with(tag1, tag2, handler)` for a small number of shared tags; reach for `.cases((group) => [...])` only when many branches are grouped or need universal tags (`null`/`undefined`/collisions).
- Use `.promise(...)` only when the matched input itself may be promise-backed—not merely because a handler is `async`.
- Never silence `ts-match:` compiler diagnostics with casts (`as`), `any`, `as const` workarounds, or a rewrite to `switch`. Read the `ts-match:` payload first and fix the modeled issue.

## Canonical patterns

```ts
type Action = { type: 'start'; id: string } | { type: 'done'; id: string } | { type: 'cancel'; id: string }
type State = { status: 'running' | 'finished'; id: string }
declare const action: Action
declare const profile: { type: 'user'; profile: { name: string } } | { type: 'guest' }
declare function startState(id: string): State
declare function finishState(id: string): State

// Discriminated union dispatch
const next = matchBy(action, 'type')
  .returnType<State>()
  .with('start', (a) => startState(a.id))
  .with('done', 'cancel', (a) => finishState(a.id))
  .exhaustive()

// Compiled hot-path handler
const formatAction = matchBy
  .handler<Action>()('type')
  .cases({
    start: (a) => `start:${a.id}`,
    done: (a) => `done:${a.id}`,
    cancel: (a) => `cancel:${a.id}`,
  })

// Structural match with selection
const name = match(profile)
  .with({ type: 'user', profile: { name: P.select('name', P.string) } }, ({ name }) => name)
  .otherwise(() => 'Guest')
```

## Instead of X, write Y

| Avoid                                                              | Prefer                                                          |
| ------------------------------------------------------------------ | --------------------------------------------------------------- |
| `match(v).with({ type: 'a' }, ...).with({ type: 'b' }, ...)`       | `matchBy(v, 'type').with('a', ...).with('b', ...)`              |
| Inline `matchBy(v, 'type').cases({...})` inside a loop / `.map()`  | `matchBy.handler<T>()('type').cases({...})`                     |
| Manual `(v: Extract<A, { type: 'x' }>) => ...` case-map annotation | `matchBy.handler<A>()('type').cases({ x: (v) => ... })`         |
| Dropping out of `matchBy` into `match` for one extra predicate     | `matchBy(v, 'type').when(pred, handler).with(...)`              |
| `match.promise(resolved)` just because a handler is `async`        | `await match(resolved).with(..., async () => ...).exhaustive()` |
| `P.array(P.select('id'))`                                          | `P.array(P.collect('ids', P.string))`                           |

## Detailed references (load only when needed)

- Read [`references/patterns.md`](references/patterns.md) when using `P.*` / `p*` helpers, `P.intersection`, `P.select`, `P.collect`, `P.exact`, collections (`P.array`/`P.record`/`P.map`/`P.set`), or `P.temporal.*`.
- Read [`references/match-by.md`](references/match-by.md) when using nested/tuple paths, `.cases(...)`, `group(...)`, `.partial(...)`, `.when(...)`, or `matchBy.handler`.
- Read [`references/promises-and-errors.md`](references/promises-and-errors.md) when using `.promise`, safe terminals, `isMatching`/`assertMatching`, `PatternMismatchError`/`NonExhaustiveMatchError`, or `@openwaggle/ts-match/eslint`.
