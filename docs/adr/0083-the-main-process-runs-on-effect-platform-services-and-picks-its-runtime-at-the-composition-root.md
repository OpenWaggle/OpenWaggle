---
status: accepted
---

# The main process runs on Effect platform services and picks its runtime at the composition root

ADR 0079 makes the Session Host a program of its own that owns machine work. PR 1 moved that work into the Host. PR 2 makes the Host run with no Electron API, so that a server can run it. Its hard part is not Electron. It is that the Host's code calls Node directly in hundreds of places, so the runtime is chosen everywhere at once rather than in one place.

This ADR records how the main process gets off that, and how PR 2 is split. ADR 0084 (the standalone Host on Node 26, its secrets) and ADR 0085 (the Host's headless browser) are reserved for the two later PRs.

## Context

In December 2026, before PR 2a, 627 of the 2,724 production files under `src/main` imported a Node built-in: `path` in 331, `crypto` in 228, `fs/promises` in 215, `fs` in 83, `os` in 68, `child_process` in 30, `net` in 19 and 25 other modules in fewer. `src/shared` imported none. 1,203 of the 2,716 test files did too, mostly to build fixtures on disk. Only 89 of the 627 production files were Effect code at all.

Both Effect runtimes already provided `NodeServices.layer` (`runtime.ts` for the Host, `gui-runtime.ts` for the window), and no service used it. The Local Session server is `node:net`. The Host runs through a `ManagedRuntime`, not `NodeRuntime.runMain`.

A spike ran the Host outside Electron, with Electron stubbed, on Node and on Bun. Native modules are Node-API, so one build served both. On a cold start the Host listened after 420 to 431 ms on Node and 545 to 574 ms on Bun, and a CLI Run took 595 to 598 ms against 1,730 to 1,733 ms. Fifteen seconds after that Run the Host held 264 MB on Node and 554 to 567 MB on Bun. Warm, Bun listened first (247 to 260 ms against 289 to 319 ms) and ran the CLI Run faster (369 to 372 ms against 419 to 436 ms), but its memory after a Run stayed about twice Node's. Node is the first standalone runtime; Bun stays possible.

T3 Code's server is the reference. It starts through `NodeRuntime.runMain` with `NodeServices.layer` (`apps/server/src/binCli.ts`), keeps its secrets in owner-only files written through Effect's FileSystem (`ServerSecretStore.ts`), and lints Node built-in imports with `effecttsgo/node-builtin-import`. It allows exceptions by a disable comment per file, about 185 in its server's sources.

## Decision

- **The standalone Host runs on Node 26, bundled.** It ships as today's bundle with a Node 26 binary beside it, and becomes one executable through Node's single executable applications in PR 3. Code the desktop app shares with the Host stays compatible with Electron 45's Node 24.22: no Node 26 API outside the standalone Host's own entry, and `@types/node` stays at 24.
- **Effect is the core, and the runtime is chosen once, at the composition root.** The runtime is a set of Effect platform layers: FileSystem, Path, the child process spawner, Stdio and Terminal (`NodeServices.layer`), plus sockets, HTTP and streams from `@effect/platform-node`. The standalone Host starts with `NodeRuntime.runMain` and `NodeServices.layer` (ADR 0084). The desktop app keeps Electron's lifecycle and its `ManagedRuntime`. Bun is a later swap of those layers for `@effect/platform-bun`'s, made at the composition root and nowhere else.
- **One build of the platform services per process.** `src/main/install-node-platform-services.ts`, imported by the main entry before any module that runs code, builds `NodeServices.layer` once for the life of the process and installs it in `src/main/platform/platform-services.ts`. The Host and window runtimes take it from there (`PlatformServicesLive`). Code that is not an Effect yet runs its platform effects through `runPlatformEffect`, and synchronous code reads Path through `platformPath()`. No module builds a platform layer or a runtime of its own; each Vitest tier that runs main code installs the same services in a setup file.
- **All of `src/main` moves onto the platform services.** File access goes through `FileSystem`, paths through `Path`, processes through `ChildProcess` and `ChildProcessSpawner` (`effect/process`), sockets through `effect/socket` with `NodeSocket` and `NodeSocketServer` (the Local Session server included), HTTP through `effect/http` with `NodeHttpServer` and `NodeHttpClient`, and streams through `Stream` and `Sink`, with `NodeStream` and `NodeSink` where a library hands over a Node stream.
- **A lint rule refuses Node built-ins in main production code.** `openwaggle/main-node-builtins` refuses every Node or Bun built-in import in production files under `src/main` (static, type-only, `export from`, `import()`, an `import()` type, `require` and `process.getBuiltinModule`), except the modules its owner table allows inside each owner's folder. There is no per-line exception, as everywhere in this repository. A file that still needs a refused module is listed in `scripts/main-node-builtin-pending.json`. Lint reports an entry its file no longer needs, repository standards report an entry whose file is gone, and no-cheating refuses a new entry. The list is empty before PR 2a merges. Tests are outside the rule: they build fixtures on the real disk, and the Vitest tiers are not the runtime the Host ships on.
- **The allow-list.** `NODE_BUILTIN_OWNERS` in `scripts/oxlint/rules/main-node-builtins.ts` holds it with a reason per entry:
  - `crypto`, `os`, `module` and `async_hooks` in `src/main/adapters/platform/`. No Effect service covers synchronous digests and HMAC on hot paths, `timingSafeEqual`, or the secret store's ciphers; home and temporary folders, the host name, CPUs and EOL; resolving installed packages and native addons; or an `AsyncLocalStorage` that follows Promise code an Effect context cannot reach. A random id needs no import: `globalThis.crypto.randomUUID()`. Effect code takes digests, HMACs and random bytes from `effect/crypto`; the adapter's `hashing.ts` and `random.ts` are for synchronous code. Its other modules are `platform-info.ts` (`os`), `package-resolution.ts` (`module`) and `async-context.ts` (`async_hooks`).
  - `worker_threads`, `module`, `crypto`, `os`, `fs`, `fs/promises`, `path` and `child_process` in `src/main/adapters/process-entries/`. A worker or child-script entry is a program of its own, started by path with its values as data, that loads no library so it starts fast (#537), and a person may run one under their own Node. Its launcher builds the `Worker`, or the embedding child's fork with an IPC channel, which no Effect service offers.
  - `fs`, `fs/promises`, `path`, `os`, `module` and `child_process` in the boot shim (`src/main/boot.ts`, `src/main/boot/`). It runs before the main bundle and Effect load, enables the compile cache and prelaunches the desktop app's Host, and loading Effect there would cost every launch.
  - Node's network and process modules in `src/main/adapters/extension-egress/`. The trusted extension egress guard patches those modules so extension code cannot reach the network around it, and it has to import what it guards.
  - `sqlite` in `src/main/browser-import/`, which reads other browsers' cookie databases (the SQLite library standard).
- **No built-in for performance.** A hot path that measures slower on Effect (git status, file watching, terminal I/O, startup) keeps Effect and is made faster: batch calls into one run, reuse the services instead of building layers per call, keep a long-lived process or stream instead of one spawn per request. Each migration measures its hot paths before and after and records the numbers.
- **PR 2 ships as three pull requests.** 2a moves `src/main` onto the platform services with this rule (this ADR). 2b is the standalone Host on Node 26 with its composition root and owner-only secret files (ADR 0084). 2c is the Host's headless browser when no app is connected (ADR 0085). They are worked in parallel, and 2a merges first.

## Considered Options

- **Keep `node:*` imports and stub Electron only.** The spike shows the Host runs that way on Node and Bun. Rejected: the runtime would still be chosen in 627 files, tests could not swap a file system, and a Bun Host would depend on Bun's Node compatibility file by file.
- **T3 Code's rule with a disable comment per file.** Rejected. Inline suppressions are banned here (`openwaggle/no-lint-directive-comments`), and a comment per file lets the exceptions grow one at a time. Owner folders keep each exception in one table with its reason.
- **Allow `path` everywhere.** `node:path` does no I/O and behaves the same on Node and Bun. Rejected: Path is an Effect service, and its platform semantics (Windows or POSIX) are the runtime's to choose like the rest.
- **Run Effect in every worker and child entry.** It would remove the process-entries exception, but each entry would bundle and start the Effect runtime, against #537's reason for plain entries. Rejected for now; the entries stay small programs with an owner folder.
- **Bun for the standalone Host now.** Rejected for 2b. It started and ran slower cold and held about twice Node's memory after a Run in the spike, and better-sqlite3 and the Pi SDK are not verified on it. It remains a layer swap later.

## Consequences

- Every area of `src/main` is rewritten onto Effect services. Promise and synchronous code changes its error values: a platform failure is a `PlatformError` whose `reason._tag` (`NotFound`, `PermissionDenied` and so on) replaces Node's `code`, and its message reads differently.
- `ChildProcess` differs from `node:child_process` in ways that matter here. A command without `env` inherits the whole environment, so each spawn passes the env helpers' environment; `extendEnv` stays off. On POSIX a child is detached into its own process group by default and its group is signalled when the spawn's scope closes. Each spawn checks its working folder first. Effect 4.2.1 adds `exitStatus`, which tells a signal from an exit code.
- The platform services must be installed before any platform effect runs. A module that reads Path at load time fails; it reads Path where it needs it.
- The desktop app's startup graph grows by the two platform modules (`main.startup.modules` 5,136 to 5,152). The services are built once, in about 2 ms on a cold start.
- The extension egress guard, the boot shim, the cookie reader and the process entries keep Node imports. Moving the guard and the entries into their owner folders is part of 2a.
- Code shared with the desktop app cannot use a Node 26 API until Electron ships one.

## Implementation notes

- The rule, its owner table and the pending list landed first, with 623 pending files (the boot shim and the cookie reader's `sqlite` were owned from the start). `src/main/standards/agents-resolver.ts` was the first file moved, with the platform services bridge.
- Measured on Node 24.14 on an M-series Mac at a load average of about 5: a file read through `FileSystem` (37 µs) matched `fs.readFile` (44 µs), 100 concurrent reads in one Effect run took 0.98 ms against 1.39 ms with `Promise.all`, `platformPath().join` cost what `path.join` costs (0.1 µs), and `git status` through the spawner took 29.3 ms against 26.7 ms with `execFile`. That last gap is the first thing the git area measures and closes.
