# `matchBy` & compiled discriminant dispatch reference

Read this reference when using nested/tuple property paths, `.cases(...)`, `group(...)`, `.partial(...)`, `.when(...)`, or `matchBy.handler`.

## Property paths

`matchBy(value, path)` reads a discriminant tag and dispatches by exact equality (`Object.is`-safe tag matching for non-map paths; object keys for `.cases({...})`). Handlers receive the full narrowed input value.

- Direct key: `matchBy(action, 'type')`
- Nested dot path: `matchBy(event, 'meta.kind')`
- Tuple path (required for symbols or keys containing `.`): `matchBy(event, ['meta', EVENT_KIND])`

## Builder methods

- **`.with(...tags, handler)`**: default style for application code; evaluates eagerly with short-circuiting. Use variadic `.with('start', 'resume', handler)` to share one handler across a few tags. A member whose tag is a union (`{ status: 'live' | 'loading' }`) can have its tags handled in separate `.with` calls; it is narrowed tag by tag and drops out once every tag is handled.
- **`.when(predicate, handler)`**: add an extra runtime predicate inside `matchBy` without dropping into `match`. Type-guard predicates narrow the remaining union.
- **`.returnType<T>()`**: constrain every subsequent branch handler return type directly at the branch site.
- **`.cases({...})`**: compact exhaustive object map for finite, non-nullish, collision-free tags. Avoid inline `.cases({...})` inside loops—use `matchBy.handler<T>()(path).cases({...})` instead.
- **`.cases((group) => [...])`**: grouped cases with full contextual inference and universal tag support (`null`, `undefined`, boolean/number/string collisions). Prefer variadic `group('a', 'b', handler)` for best tag autocomplete.
- **`.cases([...])`**: tuple/grouped entries (`[tag, handler]`, `[[tag1, tag2], handler]`, `group(...)`).
- **`.partial(...).otherwise(fallback)`**: handle a subset of tags before a fallback.

## Compiled handlers (`matchBy.handler<TValue>()(path)`)

Use `matchBy.handler` for loops, `.map(...)`, reducers, and event listeners:

```ts
import { matchBy } from '@openwaggle/ts-match'

type CartAction =
  | { type: 'addItem'; sku: string; quantity: number }
  | { type: 'applyCoupon'; code: string }
  | { type: 'clearCart'; reason: string }
type CartEffect =
  | { type: 'lineItemAdded'; sku: string; quantity: number }
  | { type: 'discountApplied'; code: string }
  | { type: 'cartCleared'; reason: string }
declare const actions: readonly CartAction[]

const routeAction = matchBy
  .handler<CartAction>()('type')
  .returnType<CartEffect>()
  .with('addItem', (a) => ({ type: 'lineItemAdded', sku: a.sku, quantity: a.quantity }))
  .with('applyCoupon', (a) => ({ type: 'discountApplied', code: a.code }))
  .with('clearCart', (a) => ({ type: 'cartCleared', reason: a.reason }))
  .exhaustive()

const effects = actions.map(routeAction)
```

- Compiles tag-only chains into an O(1) lookup table once at creation time.
- Preserves path autocomplete, tag autocomplete, exhaustiveness, and annotation-free handler inference.

## Grouped cases example

```ts
type JobStatus =
  | { state: 'queued' | 'running'; id: string }
  | { state: 'done'; result: string }
  | { state: 'failed'; error: string }
declare const status: JobStatus

const label = matchBy(status, 'state').cases((group) => [
  group('queued', 'running', (s) => `in-flight:${s.id}`),
  group('done', (s) => `done:${s.result}`),
  group('failed', (s) => `failed:${s.error}`),
])
```

## Common `matchBy` diagnostics

- `ts-match: matchBy is not exhaustive` -> add missing tags or use `.partial(...).otherwise(...)` / `.otherwise(...)`.
- `ts-match: this matchBy tag is already handled by an earlier branch` -> remove the duplicate tag.
- `ts-match: invalid matchBy path` -> fix the property path; use tuple paths for symbols or dotted keys.
- `ts-match: object-map cases cannot represent null or undefined tags` (or key collisions like `1` and `'1'`) -> use `.with(...)`, `.cases((group) => [...])`, or tuple entries.
