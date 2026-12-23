# Tooling

Build and static tooling: the oxfmt and `bun lint` toolchain, TypeScript posture, dependency
update traps, repository-standards checks, Effect Schema traps, and package-manager notes.
Load when touching lint or format config, `tsconfig*`, `package.json` dependencies or
`scripts/check-*`.

## Tooling Memory

- Package manager: Bun (`bun install`, `bun.lock`, `bun run`; ADR 0064). pnpm was used until then.
- A new managed worktree has no `node_modules`, so every `bun run` check failed there (`Cannot find package 'micromatch'`). The fix is a Workspace setup that runs `bun install --frozen-lockfile` (about 10 s with a warm Bun cache, root `postinstall` included) before the agent's first turn. It is committed as the shared setup in `.openwaggle/actions.json`, which worktrees read from the main checkout's working tree (ADR 0073), so the main checkout must have pulled it. OpenWaggle runs a shared setup only after each person turns it on in **Settings > Project actions > Workspace preparation** (**Check it**, then **Turn on this version**), so a fresh clone still needs that one review. A worktree created before the main checkout had the file shows **Use the project’s setup** in its Workspace setup section, and one created before your review stops its first turn until you check the setup in its Workspace setup section (the review opens by itself; **Turn on this version**) and choose **Run setup**, or choose **Continue anyway**; or run `bun install --frozen-lockfile` by hand.
- Package scripts run on Windows too (#446). Bun runs them with its own shell there, which takes a `NAME=value` prefix but has no `env`, so `env -u ELECTRON_RUN_AS_NODE …` fails there. Under pnpm, cmd.exe had neither: `pnpm dev` failed there from ec507e7be, which added the `ELECTRON_ENABLE_LOGGING=1` prefix (`env -u ELECTRON_RUN_AS_NODE` followed in 3eabf466a), `cli:dev` from #181, and `dev:debug:headed` from when it was added, until #447. `scripts/run-electron-dev.ts <vite|electron>` starts electron-vite's entry script on Node (`nodeRuntime()`, since the script itself runs on Bun) or Electron on the project, drops `ELECTRON_RUN_AS_NODE` under any casing on Windows, and forwards signals. `run-electron-dev.unit.test.ts` fails any root script with a command that starts with `env`. `start-electron-qa.ts` and `measure-main-startup.ts` use the same invocation. The electron-automation standard treats `electronDevInvocation(`, any reference to `run-electron-dev`, `'bun'` or `bunExecutable()` called with `dev`, `run dev` or `dev:debug[:headed]` in its argument list, `'bun'`, `bunExecutable()` or `npm_execpath` as the argument right before one, such a list built first (only the script, or the script then a `--` switch) in a file that names `'bun'` or `bunExecutable`, and a `bun run dev` or `bun dev` command string passed to exec or spawn, as starting the dev app, so only its listed owners may do it. The Bun checks skip `src/`, where project actions run a project's own `bun dev` or `pnpm dev`. On Windows the launcher forwards only SIGINT and SIGTERM (libuv cannot send SIGHUP there). The nightly canary runs `bun run qa:dev-app-startup` (`scripts/qa/dev-app-startup-smoke.ts`) on every OS. It runs `bun run dev` on a throwaway profile and HOME, waits for the Host's own database so the CLI cannot be the one starting a Host, then checks that the Host answers `hive list`. It drops inherited `OPENWAGGLE_*`/`PI_*` variables, because an agent shell's markers make the CLI refuse to run.
- Building from source on Windows needs Build Tools for Visual Studio 2022 with the Desktop development with C++ workload and the Spectre-mitigated MSVC v143 libs (node-pty fails with MSB8040 without them), plus Python 3, because the native rebuild sets `npm_config_build_from_source` (node-pty is patched). The #446 reporter's first `pnpm install` timed out on the large tarballs (onnxruntime-node and onnxruntime-web are over 100 MB unpacked), so #447 raised pnpm's `fetchTimeout` to 10 minutes. Bun has no per-download timeout to raise: `bun install` retries a failed request (`BUN_CONFIG_HTTP_RETRY_COUNT`, default 5), and the CI install action keeps its own three-attempt loop. The docs give `bun install --network-concurrency 3` for slow links.
- TypeScript-first tooling is preferred; do not add JavaScript configs when `.ts` is practical.
- No TypeScript `baseUrl`; preserve aliases through explicit `paths` entries.
- Strictness flags beyond `strict` live in `tsconfig.strict.json`. The renderer (`tsconfig.web.json`, `tsconfig.renderer-tests.json`), `tsconfig.node.json`, `tsconfig.shared.json` (src/shared plus the extension-sdk and waggle-core sources) and `tsconfig.website.json` extend it, and `bun check -b` checks them all through `tsconfig.json`'s references. Under `exactOptionalPropertyTypes`, `Schema.optional` decodes to `T | undefined`: widen the type, or use `Schema.optionalWith(s, { exact: true })` when the SDK type is exact (that rejects a key sent as undefined). Test fixtures that need a property absent use `omitKey` from `@/test-utils/omit-key`, and `required()` from `@/test-utils/required` replaces non-null assertions.
- Do not suppress Fallow complexity findings; refactor instead.
- Fallow cannot see exports read through `vi.mock(path, async (importOriginal) => ({ ...actual }))` (for example `actual.heldEdit`), and `tsconfig.web.json` excludes `*.test.ts(x)`, so removing such an "unused" re-export passes typecheck and dead-code but fails the component tests. After removing unused exports or barrel entries, run the full component and unit suites, not only typecheck. Exports loaded by URL `import()` (the package-release scripts) are invisible to Fallow too; they are listed in `.fallowrc.jsonc` `ignoreExports`.
- Dependency-update trap: `packages/*/dist` is gitignored but consumed by root typecheck. A stale dist built mid-bisection caused 185 phantom type errors (`AnyNoContext`/`TypeId` mismatches that looked like effect/typebox breakage). After changing any dependency version, run `bun run build:package-dependencies` before trusting typecheck results.
- Root `undici` is 8.x. `secure-fetch.ts` must wrap each DNS-pinned `Agent` in Undici's `Dispatcher1Wrapper` before passing it to Node's **global** fetch, whose bundled Undici uses the legacy dispatcher protocol. Keep `allowH2: false` on those Agents to preserve HTTP/1.1 behavior. It takes `Agent` and `Dispatcher1Wrapper` from `loadUndici()` (`src/main/adapters/undici/undici.ts`), never from an import of `undici`: in the main build that specifier resolves to Pi's stand-in, which exports neither, and undici is a file beside the main bundle that loads on first use (main-bundle.md, which also says why its loader loads Node's fetch first).
- Root `overrides` must be written the way npm reads them: a transitive pin is the parent's object (`{"@huggingface/transformers": {"onnxruntime-node": "1.23.2"}}`), never a pnpm-style `pkg>dep` key. Bun resolves both forms, so `bun install` and `bun.lock` never showed it; npm 11 refuses the whole manifest with `Override without name: <pkg>><dep>`, and `npx`/`npm exec` and `npm install` run from the repository root die before they start (`npm pkg get` still works: the failure is Arborist's ideal-tree build). The failure surfaced as an MCP server that never starts: when a package-runner resolution expires (24 h for a tag), the fallback `npx` launch fails and the Host log only said `The package runner probe exited with code 1`. The probe now keeps the runner's stderr tail in that message, and `scripts/standards/overrides-compatibility.ts` (part of `check:repository-standards`) rejects a `pkg>dep` key or a non-string nested value. Nothing in CI runs npm, so this check is the only guard.
- TanStack internal overrides (`@tanstack/history`, `router-core`, `router-generator`, `router-utils`) must move in lockstep with `@tanstack/react-router`; a pinned older `router-core` breaks at runtime with `SyntaxError: ... does not provide an export named 'getUrlScheme'` in unit suites, not at typecheck time.
- TanStack Query ≥5.102: `queryClient.query()` applies `select`, while the deprecated `fetchQuery` did not — a mechanical `fetchQuery`→`query` migration changes what test assertions receive (selected vs raw queryFn data).

## A count-based ratchet is defeated by swapping one error for another

The first version of `scripts/check-renderer-test-types.ts` compared per-file error counts
against a baseline. A deliberately broken mock in a file that already had errors kept the
total identical and passed. The check is binary per file instead: files not on
`scripts/renderer-test-type-exemptions.json` must have zero errors, and an exempt file
that becomes clean fails as a stale exemption so the list can only shrink.

## Two exported types with the same name in sibling modules is a live trap here

`store/sessions/types.ts` and `store/session-details/types.ts` both export
`SessionSummaryRow` with different shapes, and each module had its own
`hydrateSessionSummary`. A change meant for the session list was made to the detail-side
function: it typechecked, its own test passed, and the feature was simply absent until the
app was opened. The detail-side function is now `hydrateSessionDetailSummary`.

`bun run check:repository-standards` fails on any *new* duplicate exported type name under
`src/`, against a checked-in `KNOWN_DUPLICATE_EXPORTED_TYPES` list that can only shrink
(resolving one without removing it from the list also fails). `packages/extension-sdk`
deliberately mirrors shared types as its public surface, so the check is scoped to `src/`.

Rules considered and rejected as noise: duplicate *declared* function names (241 existing)
and duplicate *exported* function names (14). Only the type-name variant was both low-noise
and pointed at the actual trap. Note the function I edited was not exported at all, so an
export-only rule would never have caught it — the durable catch for that half is the
integration test on the live `listSessions` path.

## Lint and format toolchain (oxfmt + bun lint, ADR 0064)

One config, `oxlint.config.mts`, is run by `bun scripts/lint.ts` through a pinned Bun canary (`bun x bun@<BUN_LINT_VERSION> lint --no-script`) and by oxlint (`--runner=oxlint`, the fallback); oxfmt (`.oxfmtrc.json`) formats JS/TS only — its Markdown table padding mangled escaped backticks, its CSS pass re-indented Tailwind `@utility` blocks, and JSONC gained trailing commas, so those stay out; 0.83 formats `.astro` natively, which would restyle the website's 29 Astro files, so `**/*.astro` is ignored too. The config reproduces the gating rules of the removed tools per file scope (Biome: src/packages/fixtures/functions; ESLint: TS in src/packages/scripts/website/functions). Findings: ESLint's `import-x/no-cycle` never traversed `.ts` files (no `import-x/extensions` setting), so it was a no-op. oxlint's `import/no-cycle` found 126 real runtime cycles; they are fixed and the rule is on at `error`. Several oxlint equivalents are stricter than Biome's rules (`unicorn/no-array-for-each`, `prefer-tag-over-role`, `no-autofocus`, `exhaustive-deps`, `new-for-builtins`, `no-redeclare` on type+value pairs); Biome's `noForEach` is ported as `openwaggle/no-for-each`, the rest are off and listed in the config header. oxlint's `preserve-caught-error` (AggregateError) and `no-unreachable` (do…while with `continue`) false positives are scoped off per file. The rule tests run oxlint's RuleTester through `scripts/oxlint/__tests__/lint-rule.ts`, which collects reports instead of asserting so the old Linter-style assertions still read the same.

- ts-match rules come from the library itself since `@openwaggle/ts-match` 1.8.0: `oxlint.config.mts` loads `@openwaggle/ts-match/eslint` as the `ts-match` jsPlugin and runs its `strict` rules (`no-switch`, `require-terminal`, `prefer-match-by`, `no-inline-cases-in-loop`); oxlint runs that ESLint plugin unchanged. The library has no else-if rule, so `openwaggle/prefer-match-over-else-if` stays local. Its plugin type is not oxlint's `Plugin`, so `lint-rule.ts` cannot run its rules without a cast; a real `oxlint` run checks them.
- `matchBy` in ts-match 1.8.0 does not narrow a union member whose discriminant is itself a union (`{ kind: 'ready' | 'failed' }`) when its tags are handled in separate `.with('ready')` / `.with('failed')` calls, so `.exhaustive()` fails to type-check. Variadic `.with('ready', 'failed', h)` and the `.cases({ ... })` map both narrow it correctly; `ExtensionSessionSummarySection` and `SidebarUpdateButton` use `.cases({ ... })` for that reason.

## Lint and type-check timing

Measured under load (load average 20-27 on 14 cores): oxlint over 1-3 files takes 3-5 s because the config is type-aware, so tsgolint builds the project program even without `--type-check`. The pinned `bun lint` canary took 7-21 s on the same small file lists. TypeScript 7 (`tsc` is the native compiler) checks all of `tsconfig.node.json` in 2.4-3.4 s and an incremental `tsc -b tsconfig.web.json` in 3-4.5 s. Pi loads extensions through jiti, which also resolves an extensionless dynamic `import()` of a `.ts` file.

Rules carry no ID scheme. `.agents/standards.md` names a public lint rule by its config name and gives each OpenWaggle rule its source; a finding cites the lint rule, the check step or `no-cheating/<kind>`, or a standards section. The former rule catalogue and its ID check were removed so that no rule exists without a public or OpenWaggle source.

## Filed under "Session-owned Browser preview (ADR 0031, September 2026)"

Under pnpm 11 (before ADR 0064), a script run could implicitly install when workspace manifests changed, including a version-only main merge, and that install ran Electron's native postinstall in the middle of Node verification. The rule that outlived it: finish manifest synchronization before rebuilding native modules for the intended runtime, and do not overlap native rebuilds and tests.

## Filed under "Access Modes And Authorization Memory"

- An Effect Schema `Struct` DELETES keys it does not declare, and a union annotated
  `Schema.Schema<SomeUnion>` makes that invisible to the compiler when the field is optional. A field
  added to a response type but not to its schema is silently dropped at the IPC boundary. This is how
  the approval scope was lost with the whole scoped-grant feature inert and every unit test green:
  the tests answered the broker directly and never crossed the schema. Any response field needs a
  decode test through the real schema.

## Filed under "Electron E2E launches ignore a running dev app, but a dirty tree blocks checkouts"

The dev server rewrites `src/renderer/src/routeTree.gen.ts` (import ordering only, no route change). Any script that checks out commits in sequence fails on every checkout while that file is dirty. Stop the dev server before such a loop.

## Filed under "Extension panel shortcuts are a separate, conflict-free map"

An Effect `Schema.Record` whose key schema is a refinement drops keys that fail the refinement instead of failing the decode. A saved map with a bad key would load with that entry silently gone. Validate keys with a filter on the whole record when a present invalid value has to fail closed.

## Filed under "Error reports (Sentry) and provider attribution"

Adding a dependency with `bun add` runs the root `postinstall` (`electron-builder install-app-deps`), which rebuilds native modules for Electron in the shared checkout and can fail half way on node-pty; pass `--ignore-scripts` and run `bun run prepare:native:node` or `prepare:native:electron` deliberately instead.

## Vendored skills and ADR numbers are checked offline (November 2026)

- `skills-lock.json` lists every `.agents/skills/<id>` directory: under `firstParty`, or under `skills` with each upstream's repository, path, full commit SHA and content hash. The content hash hashes each file's text with LF line endings and no trailing newlines, so the upstream copies that lost their final newline still count as pristine. A skill built from two sources (`write-a-skill`: one repository's SKILL.md plus another's scripts and license) has two upstreams, each with a `files` list, or one of them without a list covering the rest. `check:repository-standards` recomputes local hashes only; upstream hashes are stored when `bun scripts/skills-lock.ts record <id> --fetch` runs, and `drift` fetches each upstream one commit deep into `node_modules/.cache/openwaggle/skills-upstream/`. Fetching blobs lazily from a blobless clone took seconds per file, which is why the script uses shallow full fetches instead.
- Finding the vendored ref: list every blob id in the upstream's history (`git rev-list --all --objects`) and look up the local files' `git hash-object` ids; the commit where all of a skill's files match is the ref. Several upstreams had moved or renamed the skill since (`skill-creator` to `skills/skill-creator`, `diagnose` to `diagnosing-bugs`), which `drift` reports as moved or removed.
- The lock's upstream path for one skill sits under the legacy agent directory, so `skills-lock.json` is in the forbidden-reference exemptions.
- ADR numbers: twelve numbers were already shared by two ADRs each before the check existed. Those pairs are frozen in `scripts/standards/adr-numbering.ts` because code comments and docs cite them by number; renumbering would change what those citations mean. The 0063 pair was renumbered (parents-show-their-running-workers became 0065) because its references could be told apart by topic: refusal kinds and CLI machine output stay 0063, Running Workers, Done below and Ready to read moved to 0065.

## The check runner and its measurements (November 2026)

`scripts/check/run.ts` runs `check` and `verify` as a step graph (`scripts/check/steps.ts`; add a
step there and list it in a gate). Measured on a 14-core Mac at load 6-13: the old `check` chain
took 83-97 s plus 54-75 s of package smoke, run one after another; the graph's critical path is
the package smoke. Findings that shaped it:

- `tsconfig.node.json` included `packages/**/*.ts`, which matched the built
  `packages/*/dist/*.d.ts` whenever a package build had run, so the node program differed between
  a clean checkout (CI) and a local tree, and a typecheck running beside a package build could
  read half-written declarations. The dist folders are excluded now.
- TypeScript 7 `tsc -b` over the three projects: 11-13 s cold, 0.4 s with nothing changed,
  1.2-2.4 s after a function-body or renderer edit, but 8-13 s after an edit that changes a
  main-process or shared export (web and renderer-tests re-check against the new declarations).
  `bun check -b`: 3.1-4.2 s for any of these, and the same errors
  with the same locations on a probe set across the projects, including declaration-emit errors
  (TS4094). CI (4 vCPU, medians of 5): `bun check -b` 9.1 s cold against 45 s for
  `tsc -b --force`. So `bun check -b` is the one checker, locally and in CI (ADR 0064).
  The old `typecheck:tests` ran `tsc -b --force` twice (about 30 s).
- The repository standards check spent most of its time stripping comments: five rules each
  stripped the same file. One shared result plus one `git ls-files` pass took it from 3.8 s to
  2.1 s here. The stripper once removed block comments with a regex, which read the `/*` in a glob
  string like `'src/**'` as a comment and dropped the code after it, hiding it from every rule
  (#537). Code files are now parsed (`parseSync` from vite) and exactly their comments blanked,
  about 0.4 s more over the repository; `code-from-strings.ts` reads the syntax tree itself.
- `code-from-strings.ts` (no JavaScript from a string) checks every code file but `.d.ts`, tests
  included, and flags sinks, not strings: test inputs and extension sources written to files are
  data. It follows values only through same-file declarations (`const`/`let`/`var` and
  `function`, so a declared function handed to `evaluate` is typed), so it also treats SCREAMING_CASE
  names and names ending in Expression/Script/Source/Code handed to a page method as text (an
  imported function so named is a false positive), counts `evaluate`/`evaluateHandle`/`addInitScript`
  only on a receiver named like a page, and counts a name for a runtime (`NODE_BINARY`, `nodePath`,
  `execPath`) as a runtime. An argument array counts only with a runtime executable (the call's, the
  `{ command, args }` sibling, `execArgv`, or the array's first element): an earlier version also
  flagged any array opening with `-e` kept or returned for a later spawn, which hit `grep -e` and
  docker `-e` arrays. Arrays and objects inside `expect(…)` or its matchers are data. Command files
  (shell incl. `.bash` and extensionless files with a shell shebang, workflows, `.husky/*`,
  Dockerfile*, Makefile, `.ps1`, `.cmd`) are matched per logical line (continuations joined), with
  quoted arguments blanked and the runtime in command position (`code-from-strings-command-line.ts`);
  package.json is read as JSON for its `scripts` values only and actions.json for its `command`
  values (`code-from-strings-commands.ts`). Hooks, Docker, Make, `.ps1`/`.cmd`/`.bash`, extensionless
  files and files under a folder named node_modules get only the no-JavaScript rules
  (`javaScriptOnlyGlobs`/`nodeModulesGlobs` in `check-repository-standards.ts`), since the
  forbidden-reference rule would flag the benchmark Dockerfile's agent names. A text gate skips the
  parse for files without a trigger token (about four in five). One more alternative in the gate
  regex cost it JSC's fast scan (+90 ms over the repository), so later gate tokens are `includes`
  checks tested apart. The full standards check runs in about 4.3-4.6 s wall, 3.7-3.9 s user.
  `.pi/**` is scanned; the JavaScript-file rule reads every listed file name, ignored folders
  included. A folder named node_modules is no exemption for the no-JavaScript rules: an installed
  one is git-ignored, so never listed. `javascript-files.ts` also fails a non-TypeScript file whose
  shebang runs node, bun or deno, and an inline JavaScript `<script>` in an `.html` page.
  Known gaps (standards.md lists them): a runtime from a shell variable or a template substitution,
  a launcher by path, options with values before `-e`, container and remote commands, Dockerfile
  `CMD`/`ENTRYPOINT` shell forms, unread command files (`.mcp.json`, editor JSON, `.zsh`, `.bat`),
  `on*=` attributes, `javascript:` URLs and Astro `is:inline` scripts. The launcher-argument run
  is capped at eight: unbounded, a digit word as option value or number backtracked exponentially.
- Vite prints a four-line `configLoader: 'native'` notice on every Vitest run because the root
  package.json has no `"type": "module"`; the test scripts and the runner set
  `VITE_CONFIG_NATIVE_IGNORE_WARNING=true` rather than changing the module type.
- The package smoke's Bun consumer install once failed with `No version matching "^3.981.0" found
  for specifier "@aws-sdk/core"` and passed on the next run: a registry or cache hiccup, not a gate
  regression.

## No-cheating is a check step, never an in-session hook

The maintainer removed the end-of-turn agent gate (`.pi/extensions/quality-gates.ts`) because it prompted and posted into the conversation; no tool may ask the maintainer for permission. Its anti-cheat checks became the `no-cheating` step (`scripts/no-cheating/`), which compares the working tree with the merge base with `origin/main`. Base texts come from one `git cat-file --batch` process: 2,114 changed files take 1 to 1.6 s. `git ls-files -co` still lists a tracked file deleted from the working tree, so subtract `git ls-files --deleted`. `no-cheating/tsconfig` compares effect, because diffing `include`/`references` blocked a move of `scripts/` into a stricter project: `scripts/tsconfig-strictness` resolves the projects reachable from `tsconfig.json` with `typescript/unstable/async` (`new API({ cwd, fs: { readFile } })`, then `parseConfigFile`; `unstable/sync` fails under Bun on `stdout._handle.fd`). The `readFile` callback returning `undefined` falls back to disk and `null` means missing, which lets the base commit's configs run over today's file list. TypeScript asks for real paths, so on macOS map `/private/tmp` as well as `/tmp`. In TypeScript 7 `strict` defaults to true. Bun cannot tell a hand-edited `bun.lock` (`bun install --frozen-lockfile`, with `--dry-run` or `--lockfile-only`, accepted a changed version), and the TanStack route generator reruns forever over an in-memory fs, so neither is checked.

## Lint autofixes are unsafe on index reads while noUncheckedIndexedAccess is off (November 2026)

`src/main` does not check `noUncheckedIndexedAccess` yet, so `Record<string, boolean>[key]` types as `boolean` although a missing key reads `undefined`. `no-unnecessary-boolean-literal-compare --fix` rewrote `skillToggles[toggleId] !== false` (missing key means enabled) into `skillToggles[toggleId] &&` (missing key means disabled) and 8 provider-catalog tests failed. Review every autofix of that rule and of `no-unnecessary-condition` on an indexed read; make the type say so instead (`Partial<Record<…>>`). To clear a strict flag in one area before `tsconfig.node.json` turns it on, type-check a git-ignored `.tmp/<name>/<flag>.json` that extends `../../tsconfig.node.json` with `composite: false`, `noEmit: true`, `rootDir: "../.."` and the one flag, then filter `bunx tsc -p` output by path; a whole-project run takes about 9 s. `noPropertyAccessFromIndexSignature` is off on purpose: fixed keys are read with dot access, and `openwaggle/no-literal-key-lookup --fix` rewrites `x['prop']` to `x.prop`. Under `exactOptionalPropertyTypes` the agent-kernel port's optional `piSessionFile` is filled with `piSessionFileField(session.sessionFile)` (`adapters/pi/agent-kernel/pi-session-file-field.ts`), which omits the key until Pi has written the file.

## Extension SDK public types are printed from its schemas (November 2026)

`@openwaggle/extension-sdk` 0.3 keeps its Effect schemas in `packages/extension-sdk/src/internal/` (ADR 0066). The host imports them as `@openwaggle/extension-sdk/internal/<module>`: the vite and vitest configs alias `@openwaggle/extension-sdk` to the `src` folder, so a subpath resolves to the source file. The exception is `src/shared/schema.ts`, which `electron-builder.ts` loads through jiti (no tsconfig paths), so it keeps relative paths into `packages/extension-sdk/src/internal/`; `electron-builder-config-imports.unit.test.ts` fails an alias there. Public object types are printed, not hand-written. `scripts/generate-extension-sdk-types.ts` opens `tsconfig.build.json` with `typescript/unstable/async` (the sync API crashes under Bun on `stdout._handle.fd`), reads each `SchemaType<typeof x>` alias in `src/internal/type-sources/`, and writes `src/generated/` plus a both-ways type-equality test. Union members are sorted by printed text with `null`/`undefined` last, because the checker's type-id order changes between runs. Generated object types stay `type` aliases (an oxlint override turns `consistent-type-definitions` off there): an interface loses the implicit index signature, so a value would stop passing where a `Record` is expected. The build runs `scripts/prune-package-declarations.ts`, which deletes declarations no export reaches, so `dist/internal/*-schemas.d.ts` is never published, and `api-snapshots` fails on any published `.d.ts` importing `effect`. After a schema change, run `bun run extension-sdk-types:generate`. The `extension-sdk-types` check step fails on drift. Effect's `JSONSchema.make` emits nothing for a `Schema.filter`, so each manifest string filter passes `{ jsonSchema }` from `internal/manifest-json-schema.ts` for the published manifest JSON Schema, and `published-json-schemas-extension-manifest.unit.test.ts` checks the filter and the pattern agree on samples. Change both together. That schema also drops Effect's `additionalProperties: false`, because OpenWaggle strips undeclared manifest keys. extension-react may not import the SDK's `/internal/*`, `/validation` or `/testing` (`scripts/repository-package-boundaries.ts`).

## Typecheck: fix node-project errors before trusting renderer "unrelated types" (November 2026)

`bun check -b` and `tsc -b` compile `src/shared/**` in both `tsconfig.node.json` and
`tsconfig.renderer-tests.json`; the renderer project resolves those imports through the node
project's emitted `.typecheck/node` declarations. While the node project has errors it does not
emit, so renderer files see a stale `Settings` (or any shared type) beside the source one and
report `TS2719 … Two different types with this name exist, but they are unrelated` plus bogus
`TS2379/TS2353` in stores and tests. Fix every node-project error first and re-run; do not refactor
renderer code against those messages. `rm -rf .typecheck` also clears the stale emit.

## Effect 4 keeps Effect 3's observable behaviour through repo shims (November 2026)

OpenWaggle runs on `effect` 4.2.1 (since PR #617; platform, sql and the rest merged into `effect`). Effect 4 changed behaviour the type checker does not see; these shims keep Effect 3's, and their tests say what each guards:

- Decoding: use `SchemaParse.decodeUnknown{Sync,Result,Effect}` or the `@shared/schema` helpers, never `Schema.decodeUnknown*` directly. They fail with a `ParseError` whose message is Effect 3's issue tree with the refused value (`reportInput`), and rethrow what a throwing getter threw; Effect 4's own Result decoder replaces that error. `formatIssues`/`formatIssueTree` (`packages/extension-sdk/src/internal/schema-issues.ts`) reproduce Effect 3's ArrayFormatter/TreeFormatter, including the union search tree that names `value.method: Missing`.
- A missing required key: Effect 3 passed `undefined` to the field's schema, Effect 4 refuses it. `unknownField` and the lenient array/record schemas restore the old reading.
- `parseOptions` annotations are gone; `withExcessPropertiesRefused` replaces `parseOptions: { onExcessProperty: 'error' }`, and `makeJsonSchema` describes it as the schema it guards.
- JSON Schema: `makeJsonSchema` ports `JSONSchema.make`; every MCP and published schema stayed byte-identical. A check on `Schema.suspend` throws, so a checked JSON value uses `checkableJsonValueSchema`.
- `Effect.runPromise` rejects with the squashed cause, not a FiberFailure: `isInterruptedRunRejection` recognises an interrupted run, and `prettyCause` keeps the one-line interrupt text in user-facing messages.
- FiberRefs are gone and context references are inherited by forks; `makeFiberLocal` keeps the non-inherited lock grants.
- SQLite: Effect 4's `@effect/sql-sqlite-node` runs on `node:sqlite`, a second SQLite in the Host process (#371), so `src/main/services/sqlite-client.ts` ports the Effect 3 driver onto better-sqlite3. `sqlite-client.unit.test.ts` holds the outcomes recorded from the old driver; a failed COMMIT now rolls back instead of leaving the connection inside the transaction. The SQLite error is at `sqlError.cause.cause` (Effect 4's reason sits between).
- Unchanged, checked: no process keep-alive outside `runMain` (unused here) in 4.1.5 and 4.2.1 (4.2.0 changed `HttpRouter` and `Layer.forkMemoMap`, not `Effect.provide`), despite the migration guide; production code provides Contexts, never layers, to `Effect.provide`, so layer memoization changes nothing. Changed on purpose and harmless: `Effect.try`/`tryPromise` without `catch` fail with `UnknownError` ("An error occurred in …") instead of `UnknownException`.

## A .d.ts beside a .ts of the same name is ignored (November 2026)

TypeScript treats `x.d.ts` next to `x.ts` as that file's own declaration output and leaves it out of the program, so an ambient `declare module` in it never applies: `tests/fixtures/lazy-external-requires/fake-external.d.ts` beside `fake-external.ts` still failed with TS2307 until it was renamed `fake-external-module.d.ts`. Give a hand-written declaration file a base name no `.ts` file in its folder has.

## Bun lockfile dedupe (December 2026)

- Bun never raises a hoisted `bun.lock` entry for a newer dependent; it nests a second copy. Deleting a root entry by hand makes `bun install` re-resolve much of the lock. To dedupe, replace the root line with the newer Bun-resolved line copied from its nested entry, delete the nested duplicates, then run `bun install` (no changes) and `bun install --frozen-lockfile`.
- `check:no-cheating` refuses deleting a test whose code lived in a patch (it cannot see patch code); keep a test of what OpenWaggle still does.

## src/main on Effect platform services (PR 2a, ADR 0089, December 2026)

- `openwaggle/main-node-builtins` refuses `node:*` in `src/main` outside the named owner folders listed in ADR 0089 (boot shim, process-entries, platform adapter, http-server, extension-egress, browser-import's sqlite, protected-files, terminal-io, pi-sync-hooks, file-watching, exit-writes); `main-node-builtin-owners.unit.test.ts` fails on an unused allowance or an owner the ADR does not name. No exception for performance: optimise on Effect instead.
- Async durable writes in `src/main` go through `writeFileAtomically(file, text, { durable: true })` or `writeFileSynced` (open, writeAll, sync); synchronous ones go through `adapters/exit-writes/`.
- Effect 4.2.1's `FileSystem.realPath` is Node's JavaScript realpath on POSIX: it keeps the typed letter case on case-insensitive APFS, where `fs.promises.realpath` returned the stored case. Compare, key or persist real paths through `adapters/filesystem/real-path-as-stored.ts` (`realPathOf` in Git code) or dev/ino. Bun's realpath is native, so only the Node tier (`node node_modules/vitest/vitest.mjs`) shows a case bug; PR 2a found a data-loss move check and a dozen refusals this way.
- The installed FileSystem and spawner fail in Node's words (`platform/file-system-in-system-words.ts`): message, name and code are Node's, the reason tag stays. A PlatformError main code builds itself goes through `systemFailure`.
- Effect has no synchronous FileSystem, no O_NONBLOCK or raw open flags, no X_OK, no streaming directory read and no `persistent: false` watch, and `File.Info` has no ctime or nanosecond birth time: those needs live in the owner folders. `NodeChildProcessSpawner` puts a POSIX child in its own group and kills the group on scope close; pass `detached: false` for Git and inherited-stdio installers.
- `@effect/platform-node-shared` 4.2.1 hangs a NodeSocket write after the peer closed; OpenWaggle carries a bun patch (`patches/@effect__platform-node-shared@4.2.1.patch`, test `effect-node-socket-closed-write.integration.test.ts`) until upstream fixes it.
- The main bundle is one file: a dynamic import inside it still loads at startup; only a lazy-module file moves code out, and a lazy module that uses Effect bundles its own copy. Effect's socket stack (~104 KB, ~70 modules) is the startup cost ADR 0089 accepted.
- `realPathAsStored` keeps resolved folders (`real-path-folders.ts`) and trusts one only when its mtime is over 2 s (`UNSETTLED_MS`) older than its read; each kept answer rechecks every folder it relied on.
- Git children run with `detached: false` (`adapters/git/child-process-run.ts`): Effect's default puts a child in its own group and signals that group when the run's scope closes, which killed the credential-cache and fsmonitor daemons Git starts. `git-process-tree.ts` stops a whole tree itself.
- `getGitStatus` asks `rev-parse --is-inside-work-tree --abbrev-ref HEAD` in one child (`status-work-tree.ts`), one spawn fewer per refresh; a `safe.directory` refusal still reads as no repository.
- The Performance Gate measures with main's scripts (`bun scripts/perf-gate/ab-run.ts --base <base> --head <head>` from `.tmp/perf-gate/base` reproduces it), so a change to how a process is started needs its classifier (`scripts/bench/session-host-command-line.ts`) on main first: #640's Node Host was counted as `main` RSS, and `ab-sample` `stop()` SIGKILLed it before it removed `host.sock`, so the warm start skipped the prelaunch (`host-socket-present`, +70-100 ms).
- `package.runtime.bytes` counts every file under the runtime packages in `node_modules`, so a model that transformers.js downloaded into `node_modules/.bun/@huggingface+transformers@*/node_modules/@huggingface/transformers/.cache` (its default cache when no `cacheDir` is set; a run of `scripts/capture-website-screenshots.ts` leaves it there) reads as 177 MB against a 42 MB budget, and `perf:budgets:update` then writes that. Before believing a jump in that metric, look for the `.cache` directory and delete it.

## A dev app's model download inflates the package budget (December 2026)

Before #694 the Session Host never configured the Session embedding model, so a development app (hidden `dev:debug` included) let transformers.js download it into its own package, `node_modules/@huggingface/transformers/.cache/` (about 129 MB). `package.runtime.bytes` measures that package's directory, so the `perf-budgets` step reported a jump such as 42 MB to 177 MB. The Host now downloads into `userData/models/session-embedding/<revision>`. A `.cache` folder left there by an older run still counts: delete it and measure again before `perf:budgets:update`, and never commit a budget it raised.
