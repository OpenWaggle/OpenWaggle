# OpenWaggle Agent Standards

Root `AGENTS.md` is the entrypoint; this file holds the repository's rules. Every rule here has one of two sources:

- **A public lint rule.** The rule's name is the rule, and its public documentation says what it checks. `oxlint.config.mts` turns each one on, sets its options and says which files it covers.
- **OpenWaggle itself.** Each OpenWaggle rule names its source in parentheses: an ADR (`ADR 0064`), a memory topic (`memory: testing`), an OpenWaggle lint rule (`openwaggle/<name>`, documented in `scripts/oxlint/rules/`), a check step (`bun scripts/check/run.ts --list`), a fix commit, or `4bd0325e2`, the last change to this file before the Bun migration (`git show 4bd0325e2:.agents/standards.md`).

A finding cites a lint rule by its name (`typescript/no-floating-promises`), a check by its step id (`dependency-pins`) or no-cheating kind (`no-cheating/cast`), and any other rule by its section here (`standards.md#pi-runtime`).

## Lint rules

The full set is `oxlint.config.mts`, which also records why each rule that is off stays off. The ones reviews cite most, by area:

- Types: `typescript/consistent-type-assertions`, `typescript/no-explicit-any`, `typescript/no-non-null-assertion`, `typescript/no-unsafe-argument`, `typescript/no-unsafe-assignment`, `typescript/no-unsafe-call`, `typescript/no-unsafe-member-access`, `typescript/no-unsafe-return`, `typescript/no-unsafe-type-assertion`, `typescript/ban-ts-comment`, `typescript/no-unnecessary-condition`.
- Promises and `this`: `typescript/no-floating-promises`, `typescript/no-misused-promises`, `typescript/await-thenable`, `typescript/return-await`, `typescript/unbound-method`, `typescript/only-throw-error`.
- Imports: `import/no-cycle`, `typescript/consistent-type-imports`, `node/no-process-env`.
- React: `react/rules-of-hooks`, `react/jsx-key`, `react/refs`, `react/immutability`, `react/purity`, `react/set-state-in-effect`, `react/static-components`, the `jsx-a11y/*` rules, the `@tanstack/query/*` and `@tanstack/router/*` rules.
- Size and shape: `complexity`, `max-lines`, `max-lines-per-function`, `curly`, `no-console`.

## Type safety

- TypeScript stays `strict` with the strongest practical strictness flags (`4bd0325e2`). A tsconfig change may only check more, measured by effect on every source file (`no-cheating/tsconfig`).
- Instead of casts, use `satisfies`, explicit annotations, generics, type guards, discriminated unions and Effect Schema (`4bd0325e2`).
- A function with a body infers its return type; where inference is too wide, type the returned value, not the function (`openwaggle/no-unneeded-return-type`, which removes the annotation).
- `@total-typescript/shoehorn` only in tests, for partial mocks or intentionally invalid inputs (`openwaggle/no-shoehorn-outside-tests`).
- Validate runtime inputs at boundaries with the Effect Schema helpers in `src/shared/schema.ts` and the schemas under `src/shared/schemas/` (`4bd0325e2`).
- Read a fixed key with dot access, never `x['name']`; decoded outside data has declared fields, and a map keyed by a runtime value takes a variable key (`openwaggle/no-literal-key-lookup`, which fixes it).
- An optional property is exact: write `?: T`, never `?: T | undefined`, and have a caller with no value leave the key out (`...(x === undefined ? {} : { x })`); schema fields use `Schema.optionalWith(X, { exact: true })`. Keep `| undefined` only where the data really carries an explicit undefined, with a comment containing `explicit undefined` that says why (`openwaggle/no-optional-undefined`).
- No silent parse fallbacks: log structured context or surface a visible error (`4bd0325e2`).
- No inline suppressions of any kind: fix the code, or change the shared config once with the reason there (`openwaggle/no-lint-directive-comments`, `openwaggle/no-architecture-ignore-comments`, `no-cheating/suppression`).
- Import types at the top of the file, not as inline `import()` types (`openwaggle/no-inline-import-types`).

## ts-match

Prefer `@openwaggle/ts-match` when pattern matching, exhaustive union handling, runtime guards or boundary assertions gain clarity or type safety from it; keep plain TypeScript for simple guard clauses or binary predicates (`4bd0325e2`, `openwaggle/prefer-match-over-else-if`). The library's own rules from `@openwaggle/ts-match/eslint` run at `strict` (`ts-match/no-switch`, `ts-match/require-terminal`, `ts-match/prefer-match-by`, `ts-match/no-inline-cases-in-loop`). Load `.agents/skills/ts-match/SKILL.md` before writing multi-branch discriminant or shape logic, runtime shape guards or boundary assertions; it is the skill the package ships, installed with `bunx ts-match skill install --force` and pinned in `skills-lock.json`.

## Main process architecture

Main-process code follows hexagonal architecture (ADR 0001, `openwaggle/main-architecture-boundaries`):

- Domain: pure business logic. No Electron, Node fs/process, SQL, Pi SDK or store imports.
- Ports: Effect service interfaces. No vendor SDKs or stores.
- Adapters: infrastructure and vendor code. App Pi SDK imports stay under `src/main/adapters/pi/`; `packages/pi-*` may import Pi SDKs.
- Application services: orchestration through ports. No direct store, IPC or Pi SDK imports.
- IPC handlers: transport only. Decode input, call an application service, return DTOs.
- Stores: persistence details behind ports and services.

In the renderer:

- A fire-and-forget `void api.*()` call handles its rejection, or it becomes an unhandled renderer error reported as a bare code (`openwaggle/no-uncaught-void-ipc`).
- No `typeof api.*` guards. The `api` proxy answers every name with a function, so the guard is always true; check a real capability with `'name' in api` (`openwaggle/no-api-typeof-guard`: a long paste vanished because such a guard never ran its fallback; `useAutoTextAttachment.component.test.tsx` covers the fix).
- No `navigator.clipboard`. The main window's permission handlers grant only media, so Chromium rejects every browser clipboard read and write in the app while a jsdom stub resolves in tests; use `api.copyToClipboard`, `api.readFromClipboard` or `api.readClipboardImage` (`openwaggle/no-browser-clipboard`: Copy branch name failed with "Write permission denied."; `SessionSummaryWorkspaceRows.component.test.tsx` covers the fix).

## Pi runtime

OpenWaggle is a UI and product shell over Pi, not a parallel runtime (ADR 0002, ADR 0051, `4bd0325e2`). Load `.agents/skills/pi-integration/SKILL.md` before Pi adapter, session projection, provider/auth/model, resource loading, MCP adapter or run orchestration work.

- Keep Pi-native session, tool, provider, model, auth, thinking-level and compaction semantics end to end.
- Provider, model and auth metadata come from Pi through OpenWaggle ports, never a parallel registry (`AGENTS.md`, `openwaggle/main-architecture-boundaries`).
- Translate Pi details into OpenWaggle-owned DTOs only at adapter boundaries.
- Add tool or runtime layers only as Pi-native extensions behind ports.
- Project resources resolve `.openwaggle > .pi > .agents` for skills, extensions, prompts and themes. Project config is `.openwaggle/settings.json`, with Pi settings under the nested `pi` key.
- Portable Waggle policy goes in `packages/waggle-core` with no Pi, OpenWaggle or Electron imports; Pi-specific Waggle behaviour goes in `packages/pi-waggle` (ADR 0004).

## Publishable package boundaries

`check:repository-standards` enforces these imports (`4bd0325e2`, `scripts/repository-package-boundaries.ts`):

- `packages/extension-sdk` stays browser-safe: no Electron, Node built-ins, Pi SDK, renderer stores, main-process services or app internals.
- `packages/waggle-core` stays runtime-neutral: no Pi SDK, Electron, Node built-ins, renderer stores or app services.
- `packages/extension-react` may use `@openwaggle/extension-sdk` and React peers, but no renderer components, app CSS, Tailwind internals, Electron or app services.
- `packages/pi-waggle` may import Pi SDKs, but not Electron, renderer stores or app services.

## Electron runtime

Load `.agents/skills/electron-runtime/SKILL.md` for child-process env, native ABI, packaging, CDP or startup issues.

- Main-process environment access goes through `src/main/env.ts` (`4bd0325e2`, `node/no-process-env`), and child processes get their environment from the env helpers, never a spread of `process.env` (`4bd0325e2`).
- Code a worker thread or child process runs is a typed TypeScript module that the main build emits as its own file (`scripts/vite/main-worker-entries.ts`) and that is started by path, with its values passed as data: `workerData` for a worker, one JSON argument for a child script started through `ChildScriptRuntime` (`src/main/adapters/process-entries/child-script-launcher.ts`, `src/main/child-script-job.ts`), never `-e` or `--eval` source (maintainer decision on #537; `code-from-strings.ts` below covers every form the 'No JavaScript runs from a string' bullet lists). An entry a user's own Node runs is unpacked from `app.asar` (`kind: 'user-node-script'`). The main bundle starts an entry at `path.join(__dirname, <file name>)`, beside itself, unless the entry is `startedFrom: 'other-worker'`: the OCR entry is started by tesseract.js inside the parser worker, from the path the parser job carries (`check:main-bundle`: `scripts/main-bundle-worker-entries.ts`). Never write JavaScript in a string for a worker: no `new Worker(source, { eval: true })`, no `data:` URL module, no values spliced into code (maintainer decision on #537, `check:repository-standards`: `scripts/standards/code-from-strings.ts`).
- Code that runs in a page is typed TypeScript too, with its values passed as data: a preload of its own (a preload build entry in `electron.vite.config.ts`, loaded by path) driven over IPC and answered on `webContents.ipc`, built as one self-contained file because a sandboxed preload can require only `electron` (`check:preload-bundle`: `scripts/preload-bundle-requires.ts` refuses a shared chunk in `out/preload` and any module an entry loads beyond its allowlist); a self-contained page function run through CDP `Runtime.callFunctionOn` with JSON arguments (`callBrowserPreviewPageFunction`, whose modules `browser-preview-page-functions-self-contained.unit.test.ts` checks); or an isolated-world script the main build emits (`kind: 'isolated-world'` in `MAIN_WORKER_ENTRIES`), run unmodified and then called through a typed no-argument function (`runBrowserPreviewIsolatedWorldScript`). Only two senders take source text OpenWaggle did not write: a dependency's own page script sent unmodified, Playwright's InjectedScript read from the installed package (`playwrightInjectedScriptDeclaration`), which reaches the page only from `browser-preview-playwright-runtime.ts` through its own `Runtime.callFunctionOn`, and the expression the agent's browser tool asks to evaluate (`evaluateBrowserPreviewAgentExpression`). No shared page-call helper takes a function declaration as text: `callBrowserPreviewPageFunction` and `callBrowserPreviewPageFunctionOn` take typed functions (maintainer decision on #537).
- No JavaScript runs from a string, anywhere, tests and scripts included. Code that runs in another process, thread or page is a typed TypeScript module the build emits when the app needs it, started by path with its values passed as data (`workerData`, argv JSON, env, IPC), never spliced into source. That rules out `eval` (direct or indirect), `Function` and `new Function` (and a function's own constructor, `Object.getPrototypeOf(async () => {}).constructor`), any load of `node:vm` (`import`, `require`, `module.require`, `createRequire(…)(…)`, `process.getBuiltinModule`), a JavaScript runtime (`process.execPath`, `node`, `bun`, `deno`, `tsx`, `ts-node`, Electron run as Node, `childScriptRuntime.executable()`) started with `-e`, `--eval`, `-p`, `--print`, `--input-type`, `-` or a heredoc: as arguments when the executable is a runtime (the call's, the one beside the arguments in a `{ command, args }` object, `execArgv`, or the array's own first element; an array whose executable is another tool or unknown passes, and so does an array or object an assertion compares with), or as a command line in code, a shell script (`.sh`, `.bash`, or an extensionless file with a `sh`, `bash`, `zsh`, `dash` or `ksh` shebang), a workflow, a package.json `scripts` value, a git hook, a Dockerfile, a Makefile, a PowerShell or cmd script or a `.openwaggle/actions.json` `command` (continued lines joined; the runtime must be in command position: after a separator, `(`, `$(`, a backtick, `run:`, `RUN`, a shell keyword, a PowerShell `$name =` or the quoted argument of `sh -c` or `cmd /c`, optionally after assignments and launchers with their options such as `env`, `npx`, `timeout 30`, `sudo -u root`, `nohup`, `xargs` or `xvfb-run`; quoted arguments are blanked first, so `docker run node -e X=1`, `echo node -e` and `echo 'a; node -e b'` pass), a workflow step using `actions/github-script` or whose `shell:` is a JavaScript runtime (`shell: node {0}`), `executeJavaScript*`, a page function given as text (`page.evaluate('…')`, `addInitScript({ content })`, CDP `Runtime.evaluate` through `send`, `sendCommand`, `Session.post` or `client.Runtime.evaluate(…)`), `setTimeout('…')`, a JavaScript `Blob`, `import('data:…')`, and a worker from source text (the `eval` option or a `data:` URL). A typed function handed to a driver that serializes it, with its values as arguments (`page.evaluate(fn, arg)`, `Runtime.callFunctionOn`), passes, and so does a string only written to a file, parsed or asserted on: the rule flags sinks, not strings. The only page-source senders are the functions `PAGE_SOURCE_SENDERS` names. The rule is syntactic and best effort: it follows values only through the file's own declarations, so review what it cannot see. Three heuristics remain: `evaluate`, `evaluateHandle` and `addInitScript` count only on a receiver named like a page (page, frame, window, app, handle, locator, element, worker, context, browser, tab, view, target, inspector, driver); an argument to a page method named like source text (SCREAMING_CASE, or ending in Expression, Script, Source or Code) counts as text unless the file declares it as a function, so an imported function with such a name is flagged; and a variable or function named for a runtime (`NODE_BINARY`, `nodePath`, `getElectronPath`, `execPath`, `argv0`) counts as a runtime executable. A command line is a text match, so these get past it: a runtime named through a shell variable (`$NODE -e`) or a template substitution (`` execSync(`${process.execPath} -e …`) ``), a launcher given by path (`/usr/bin/env node -e`), runtime options that take a value before the flag (`node -r x -e`), the command a container or remote host runs (`docker run image node -e`, `ssh host node -e`), Dockerfile `CMD` and `ENTRYPOINT` shell forms, and Makefile lines prefixed with `-`. Not read at all: `.mcp.json`, editor and extension JSON command entries, `.zsh`, `.bat`, `.fish` and `justfile` files, an `env -S` or assignment shebang, inline `on*=` HTML attributes, `javascript:` URLs, and Astro `is:inline` or `define:vars` scripts. `.d.ts` files are skipped (maintainer decision on #537, `check:repository-standards`: `scripts/standards/code-from-strings.ts`).
- A worker entry checks its `workerData` with plain type guards rather than Effect Schema or ts-match, so it bundles no library and starts fast; the main side checks each reply before using it (#537, `src/main/utils/attachment-parser-job.ts`).
- Native modules keep separate Node and Electron rebuild paths, and a bug that only appears after packaging is verified in a packaged build (`4bd0325e2`).
- Main-process code logs through the structured loggers (`4bd0325e2`, `no-console`).
- Automated runs route window show and focus, native dialogs and external applications through the automation policy (`4bd0325e2`, `check:repository-standards`: `scripts/standards/electron-automation.ts`).
- Main production code runs on Effect platform services: FileSystem, Path, the child process spawner, sockets, HTTP and streams from `effect` and `@effect/platform-node`, never a Node or Bun built-in. Only the owner folders in `NODE_BUILTIN_OWNERS` import the built-ins their entry names, each with its reason, and no file is exempt by name. The composition root installs the services once per process; code that is not an Effect yet runs them through `runPlatformEffect` or reads Path through `platformPath()` (`src/main/platform/platform-services.ts`), and builds no layer or runtime of its own (ADR 0089, `openwaggle/main-node-builtins`).
- A real path that is compared, kept as a key or persisted comes from `realPathAsStored` (or `realPathOf` in Git code), never `FileSystem.realPath`, which keeps the typed letter case; its test runs on the Node tier too, since Bun hides the difference (ADR 0089). A file failure a person reads keeps Node's message and code: the installed FileSystem gives them, and a failure main code makes itself goes through `systemFailure` (ADR 0089).
- Electron sits behind the desktop shell ports in `src/main/ports/desktop-shell/`. Only `src/main/adapters/electron/` and `src/preload/electron-transport.ts` import Electron; main code uses the bindings in `src/main/desktop-shell/` (ADR 0064, `openwaggle/desktop-shell-boundary`).

## Renderer

`docs/renderer-architecture.md` holds the detailed renderer rules (ADR 0003).

- React 19 with the React Compiler: no `React.memo`, `React.FC` or `forwardRef` (`4bd0325e2`, `openwaggle/no-react-legacy-patterns`). Chat and composer components compile with the React Compiler (check `react-compiler`).
- `useMemo` and `useCallback` only for identity an external API needs, not render optimization (`4bd0325e2`).
- Prefer focused Zustand selectors and feature-owned hooks over prop-drilled controller objects (`4bd0325e2`, `openwaggle/jsx-max-props`).
- Features live under `src/renderer/src/features/<feature>/` and import each other through public indexes (`4bd0325e2`, `openwaggle/renderer-import-boundaries`).
- Shared primitives live under `src/renderer/src/shared/` and `src/renderer/src/shell/`; use them instead of raw buttons (`4bd0325e2`, `openwaggle/no-raw-renderer-buttons`; website templates: `scripts/standards/astro-raw-buttons.ts`).
- Styles use the design tokens: no arbitrary snapped values, raw hex or Tailwind palette colours. The per-file exemption list only shrinks (ADR 0024, `openwaggle/renderer-design-token-guardrails`, `no-cheating/only-shrinks`).
- React Doctor reports nothing (`AGENTS.md`, check `react-doctor`).

## Testing

- Unit, integration and component tests live in nearby `__tests__/` folders; route-adjacent TanStack Router test files use the configured ignored filename pattern (`4bd0325e2`, `openwaggle/test-colocation`).
- Tests verify behaviour through public interfaces, with typed builders, `satisfies` and Shoehorn helpers instead of casts: `fromPartial` for a partial fixture that still matches the shape, `fromAny` only for intentionally invalid input, `fromExact` when the test must supply the full type (`4bd0325e2`). A response field gets a decode test through the real schema: an Effect Schema `Struct` drops keys it does not declare, which once lost the approval scope while every test that answered the broker directly stayed green (memory: tooling).
- A mocked `@/shared/lib/ipc` answers like the real bridge (memory: testing).
- Mock only what leaves the process: the network, child processes, Electron, the clock, and files outside a temporary directory. Code inside the process runs for real. The test-suite audit before v1 found tests that only checked their own mocks and rewrote them against real collaborators (renderer `vi.mock` calls 203 → 85 in those files).
- A test earns its place by catching a change no other test catches. Before adding a case, find the subject's existing tests and add a row to their `it.each` table instead of a near-copy (test-suite audit).
- Test a behaviour once, at the lowest tier that can show it (test-suite audit).
- Constants, getters, re-exports, types and a mock's value passed straight through get no test (test-suite audit).
- A regression test says which bug it guards, in its name or a one-line comment (test-suite audit).
- Avoid `vi.mock` hoisting races: import the subject dynamically after the mock setup when needed (`4bd0325e2`).
- A test that spawns many real child processes is an integration test, and a large module graph loads once in `beforeAll` with its own timeout (memory: testing).
- A new test file should cover a statement or branch arm no other test covers. Zero unique coverage is a candidate for review, not a verdict: contract and refusal tests legitimately show none (check `coverage-uniqueness`, advisory).
- Never skip, focus or delete a test to get a change through (`no-cheating/test`).
- A test that reads a repository file or directory names it by its full repository path as a literal, such as `const WORKFLOW = '.github/workflows/release.yml'` then `path.join(root, WORKFLOW)`, or `'website/public/screenshots'` for a directory of two segments or more. Never build the path from pieces (`'..', '.github', 'workflows'`) or from a path relative to the test. The pre-push hook selects tests by those literals, so a test that hides its subject runs only in CI (ADR 0099, `scripts/check/affected-unit-tests.ts`).

## Tooling and style

- TypeScript for project tooling and config files when it is supported (`4bd0325e2`, `check:repository-standards`).
- The repository holds no JavaScript: no tracked or untracked-but-not-ignored `.js`, `.cjs`, `.mjs` or `.jsx` file, no JavaScript disguised as an asset (`host-runtime.js.raw`), no JavaScript imported as text (`?raw`), no file that is not TypeScript by name (extensionless included) whose shebang runs `node`, `nodejs`, `bun` or `deno` (a `tsx` or `ts-node` shebang runs TypeScript and passes), and no inline `<script>` with a body and a JavaScript type (none, `module`, `text/javascript` and kin, `text/babel`, `text/jsx`) in an `.html` page; a script loaded by `src` and a data block (`application/json`, `importmap`) pass. A folder named node_modules is no exemption: the input is the repository's file list, which never holds the installed one (it is ignored), so this rule and the code-from-strings rule read a file listed under one like any other. Write TypeScript (`.ts`, `.tsx`, `.mts`, `.cts`) (maintainer decision on #537, `check:repository-standards`: `scripts/standards/javascript-files.ts`).
- No TypeScript `baseUrl`; use explicit `paths` entries (`4bd0325e2`, `check:repository-standards`).
- `while (true)`, not `for (;;)` (`4bd0325e2`, `openwaggle/no-infinite-for-loop`).
- Numeric literals outside tests are named `SCREAMING_SNAKE_CASE` constants (`4bd0325e2`, `openwaggle/no-inline-magic-numbers`).
- A change does not make the app slower or heavier by accident: `performance/perf-budgets.json` follows the measurement, and a raised budget turns the advisory `Performance Gate` check red until a maintainer adds `perf-budget-increase` (or the `dependency-bump` skill does, after the fixes it lists failed); timing and memory regressions are reported on the pull request, never failed. No size or count ceiling lives in code: a bundle or package size is a metric in that file (`scripts/perf-gate/budget-metrics.ts`), so the `perf-budgets` step only checks that the file equals the measurement, and any author fixes it with `bun run perf:budgets:update`. `no-cheating/budget` leaves these files to the gate (check `perf-budgets`, CI `Performance Gate`, `.agents/verification.md`).
- A script that decides from its own path whether to run its `main` uses `isInvokedDirectly` or `runWhenInvokedDirectly` (`scripts/support/direct-invocation.ts`), or Bun's `import.meta.main`, never a comparison of `import.meta.url` with `process.argv[1]`'s file URL. Only the helper reads `process.argv[1]` (checked in `scripts/` outside `__tests__`; the rule also flags `Bun.argv`, `process['argv']`, `.at(1)`, `.slice(1)`, a destructure of index 1, and these through a name the file binds to the list: `const argv = process.argv`, `const { argv } = process`, `import { argv } from 'node:process'`; a list passed in as a parameter gets past it), and the Pi bundle smoke entry, which finds the files bundled beside it from its path but never decides from it whether to run: Node keeps `argv[1]` as typed and resolves symlinks in `import.meta.url`, so through a symlink the script exits 0 without running (#556, `check:repository-standards`: `scripts/standards/code-from-strings.ts`).
- A script a workflow runs with plain `node` loads only Node built-ins and relative files named in full (`./support/direct-invocation.ts`), and a sparse checkout of it lists every file it loads: Node's type stripping resolves no extensionless import, alias or package (`scripts/__tests__/workflow-node-script-imports.unit.test.ts`).
- Bun only: `bun install`, `bun run`, `bunx`. No npm, pnpm, yarn or tsx (ADR 0064).
- oxfmt formats JavaScript and TypeScript with `.oxfmtrc.json` (ADR 0064, check `format`).
- Change generated files only by running their generator (`no-cheating/generated-file`; the usage statistics catalog, API snapshots and package docs have their own check steps).
- A skill copied from another repository is pinned in `skills-lock.json`; record an edit to it, with the reason, through `bun scripts/skills-lock.ts record <skill> --reason "<why>"` (`check:repository-standards`: `scripts/standards/skills-lock.ts`, memory: tooling).
- ADR numbers are unique and contiguous, and each ADR is listed in the index in `docs/architecture.md`. The numbers two ADRs already shared are frozen in `scripts/standards/adr-numbering.ts` (`check:repository-standards`, `no-cheating/only-shrinks`, memory: tooling).

## Dependencies

`docs/dependency-updates.md` says when and how to move a pin.

- Direct dependencies and catalog entries are exact versions; `workspace:` and `catalog:` references pass, and so does a direct dependency pinned to one GitHub commit, `github:<owner>/<repo>#<40-character sha>` (`docs/dependency-updates.md`, `check:repository-standards`, check `dependency-pins`).
- A pin that is not npm's `latest`, or that something holds where it is, and every GitHub commit pin, has a line in `DEPENDENCIES.md` (check `dependency-pins`).
- A release-age exception in `bunfig.toml` names one exact `name@version` with its reason, and goes once that version is seven days old (`docs/dependency-updates.md`). This holds for `@openwaggle/ts-match` too. Pi packages are the exception: every `@earendil-works/pi-*` package the `pi-runtime` catalog pins or `bun.lock` resolves is always exempt, by its bare name (check `pi-runtime`).
- A root `overrides` entry is written the way npm reads it: a transitive pin is the parent's object (`{"@huggingface/transformers": {"onnxruntime-node": "1.23.2"}}`), never pnpm's `pkg>dep` key. npm 11 refuses a `pkg>dep` key with `Override without name`, and `npx`/`npm exec` and `npm install` then die before they start, which is how an `npx`-launched MCP server stops starting. Bun resolves both forms, so `bun install` never showed it (`check:repository-standards`: `scripts/standards/overrides-compatibility.ts`, memory: tooling, mcp).

## Git

- Commit subjects are Conventional Commits: `feat`, `fix`, `docs`, `test`, `chore`, `refactor`, `perf`, `ci`, `build` or `revert` (check `commits`, the `commit-msg` hook).
- Hooks always run, and force pushes are refused: the `pre-push` hook refuses a push that drops commits, and `.pi/extensions/git-guardrails.ts` blocks skipping hooks and force pushing, with no prompt. The exception is a lease push that replays an agent's own `ow/*` PR branch onto main (`.agents/verification.md`, git-guardrails skill).
- Commit, push, reset, clean, checkout, restore or delete branches only when the maintainer approved that exact action, and never overwrite work you did not create. The exceptions are an `implementer` Worker in its own worktree, which commits locally on that worktree's branch and never pushes (`AGENTS.md`, hive-orchestration skill), and the Session running the `dependency-bump` skill, which creates, commits, pushes and replays onto main its own `ow/deps-YYYY-MM-DD` branch.

## No cheating

A finding is fixed in code. A false positive gets a `.fallowrc.jsonc`, `doctor.config.ts` or `oxlint.config.mts` entry with its reason, never a suppression comment (`AGENTS.md`, Definition of Done).

The `no-cheating` check step (`bun run check:no-cheating`, `scripts/no-cheating/`) fails a change that gets through by checking less. It compares the working tree with the merge base with `origin/main`, runs in `check`, `verify` and CI, asks nothing, and prints one `file:line [no-cheating/<kind>] message` line per finding:

- `suppression`: a new lint or type-check directive comment.
- `cast`: a new `as any`, `as unknown as` or `as never`, including in files lint does not cover.
- `tsconfig`: a source file no project reachable from `tsconfig.json` checks any more, or a strictness flag that got weaker for some file.
- `lint-config`: a rule turned off or down to a warning, a new ignore or exemption entry, a raised limit or a check option turned off in `oxlint.config.mts`, `.fallowrc.jsonc` or `doctor.config.ts`, with no comment saying why.
- `budget`: a raised output, first-turn prefix, memory token or syntax performance budget, or a lowered coverage threshold.
- `only-shrinks`: a new entry in a list that only shrinks: the design-token and renderer-test type exemptions, the legacy ADR numbers, and the files over the size limits (`OVERSIZED_FILES` in `oxlint.config.mts`). `scripts/no-cheating/ratchets.ts` lists what it watches.
- `test`: a new `.skip`, `.only` or `.todo`, a `skipIf` or `runIf` with no comment saying when it runs, or a deleted test file whose code still exists.
- `generated-file`: a published JSON Schema or the syntax language metadata that differs from what its generator writes.
- `open-record`: a new `Record<string, unknown>`, `[key: string]: unknown` or `Schema.Record({ key: Schema.String, value: Schema.Unknown })`; decode outside data into a declared type, or give a genuine map its value type. A file is compared by how many it holds.

## Docs and memory

- User docs in `website/src/content/docs/` follow the `write-docs` skill (ADR 0061).
- Significant technical findings go in the matching `.agents/memory/<topic>.md`, within its token cap (`AGENTS.md`, `check:repository-standards`: `scripts/standards/agent-memory.ts`).
- Prose follows the `unslop` skill (`.agents/skills/unslop/SKILL.md`).
