# Promises, boundary assertions, errors, and ESLint plugin reference

Read this reference when using `.promise`, safe terminals, `isMatching` / `assertMatching`, error classes, or `@openwaggle/ts-match/eslint`.

## Promise builders (`match.promise` & `matchBy.promise`)

Use promise builders when the matched **input itself** is `Promise<T>` or `T | PromiseLike<T>`. Pass the promise-producing expression directly instead of awaiting into a temporary variable first.

```ts
import { matchBy } from '@openwaggle/ts-match'

type Order = { state: 'paid'; id: string } | { state: 'pending'; id: string }
type OrderDecision = { type: 'ship'; id: string } | { type: 'review' }
declare function fetchOrder(id: string): Promise<Order>
declare const orderId: string

const outcome = await matchBy
  .promise(fetchOrder(orderId), 'state')
  .returnType<OrderDecision>()
  .with('paid', (order) => ({ type: 'ship', id: order.id }))
  .otherwise(() => ({ type: 'review' }))
```

- Handlers receive `Awaited<TInput>` and may return sync values or promises.
- Normal terminals (`.exhaustive()`, `.otherwise(...)`) return `Promise<...>` and reject on input rejection, predicate/handler throws, or defensive non-exhaustiveness. `.otherwise(...)` is a pattern fallback, not a `catch` block.
- Safe terminals (`.safeExhaustive()`, `.safeOtherwise(handler)`) exist only on promise builders and resolve to `MatchPromiseResult<T>` (`{ ok: true; value: T } | { ok: false; error: unknown }`).
- If the input is already resolved, prefer plain `match(...)` / `matchBy(...)` even when handlers are `async`.

## Runtime guards, assertions, and error classes

- `isMatching(pattern)` / `isMatching(pattern, value)`: non-throwing type guard. Hoist `const isEvent = isMatching(P.exact(...))` in hot loops (frozen `P.*` patterns skip per-call analysis).
- `assertMatching(pattern, value)`: narrows `value` or throws `PatternMismatchError` with:
  - `mismatchPath` (e.g., `'$.user.age'`, `'$.items[1]'`)
  - `reason` (e.g., `'expected P.number, received "42"'`, `'missing required property'`)
  - readable `valuePreview` and `patternPreview` (formatted via `preview(...)`, exported from `@openwaggle/ts-match/errors`)
  - non-enumerable `value` and `pattern`
- `NonExhaustiveMatchError`: thrown on unexpected runtime values in `.exhaustive()` / exhaustive `.cases(...)`; exposes `matcher`, `path`, `tag`, `valuePreview`, and non-enumerable `value`.

## ESLint v9+ flat-config plugin (`@openwaggle/ts-match/eslint`)

Zero runtime dependencies; pure-AST rules with configurable severity:

```js
import tsMatch from '@openwaggle/ts-match/eslint'

export default [
  tsMatch.configs.recommended, // or tsMatch.configs.strict
]
```

Rules:

- `ts-match/require-terminal` (`recommended`: `error`, `strict`: `error`) — flags unfinalized `match` / `matchBy` / `.handler` chains missing `.exhaustive()`, `.otherwise(...)`, `.cases(...)`, `.safeExhaustive()`, or `.safeOtherwise(...)`.
- `ts-match/no-inline-cases-in-loop` (`recommended`: `warn`, `strict`: `error`) — flags inline `matchBy(...).cases({...})` / `.partial({...})` inside loops or array callbacks and recommends `matchBy.handler<T>()(path)`.
- `ts-match/prefer-match-by` (`recommended`: `warn`, `strict`: `error`) — flags exhaustive `match(x).with({ k: 'a' }, ...)` chains where every branch matches one literal discriminant key and recommends `matchBy(x, 'k')`. Pass `{ checkSwitch: true }` to also flag member-expression `switch (x.k)` statements without enabling `no-switch`.
- `ts-match/no-switch` (`recommended`: `off`, `strict`: `error`) — bans `switch` statements and suggests `matchBy(obj, 'prop')` or `match(value)`.

## CLI skill helper

```bash
pnpm exec ts-match skill install          # copies skills/ts-match into .agents/skills/ts-match
pnpm exec ts-match skill install --target claude --symlink
pnpm exec ts-match skill print            # prints SKILL.md to stdout
pnpm exec ts-match skill path             # prints local path to SKILL.md
```
