# Architecture and conventions

Repository-wide warnings and the architecture direction every change must respect: the
Electron main/preload/renderer split, hexagonal main process, Pi SDK imports only under
`src/main/adapters/pi/`, provider metadata mirrored from Pi, the Host-wide network proxy, and the
no-legacy-compatibility rule.
Load before any non-trivial change; it is short.

## Active Warnings

- The working tree may contain another agent's active refactor. Treat dirty files as intended future shape unless there is clear evidence otherwise.
- Legacy vendor-specific agent configuration has been removed; keep this repository centered on `AGENTS.md` and `.agents/`.
- Legacy agent memory files were removed. Add durable OpenWaggle memory here or to focused skills.
- `docs/agents/` holds the agent-facing guides (issue tracker, triage labels, domain, design, release) that AGENTS.md links. Change them only when the work changes what they describe.

## Current Architecture Direction

- OpenWaggle is an Electron desktop coding-agent UI on top of Pi.
- Main-process architecture is hexagonal: domain, ports, adapters, application services, IPC, stores.
- Pi SDK imports belong in `src/main/adapters/pi/` only.
- Provider/model/auth metadata must mirror Pi through `ModelRuntime`, project-scoped runtime services, and OpenWaggle-owned ports.
- OpenWaggle must not maintain a parallel `src/main/providers/` registry.
- OpenWaggle extension UI direction is ADR-0006: model visual contributions as surface/runtime/execution, default to a framework-neutral federated-module runtime with `mount(context)`, and do not expand placeholder route/content experiments as a parallel legacy runtime.

## Network proxy (ADR 0107, #728)

- Everything OpenWaggle sends goes through one Host-wide proxy: Pi's `httpProxy` setting, else `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` from the login shell. `network-proxy-module.ts` applies it (`refreshHostProxy`, `setHostProxySetting`) and loads the rest from the `network-proxy-module.js` lazy module only once a proxy is set; loopback is always in `NO_PROXY`.
- A new `fetch` caller needs nothing: with a proxy set, `host-proxy-dispatcher.ts` installs undici's `EnvHttpProxyAgent` as the global dispatcher and undici's `fetch` over Node's (a copy of Pi's `configureHttpDispatcher`, which only Pi's own entry points run). A caller that passes its own `dispatcher` must build it with `hostProxyDispatcher(undici, proxy, connect)`, as the secure MCP fetch does.
- A child process gets the proxy through the environment: the setting's proxy is written into `process.env` as all six variables, and `getSafeChildEnv` passes them. Electron's default and `electron-updater` sessions get it as Chromium rules and sign-in answers computed in `adapters/network-proxy/shell-session-proxy.ts` (in the network proxy lazy module, no Electron import, types included) and applied through the desktop-shell port `ShellProxy` (`ports/desktop-shell/shell-proxy.ts`, binding `desktop-shell/shell-proxy.ts`, adapter `adapters/electron/electron-shell-proxy.ts`), which the desktop composition hands in. The standalone Host loads that module, so it imports nothing from `adapters/electron/`: `cli-entry-graph` and `host-entry-graph` fail on a value import or re-export from there (they skip `import type`).
- Show a proxy address only through `redactProxyAddress`; `redact.ts` also hides `scheme://user:password@`.
- Bun's `fetch` follows the proxy variables and Node's does not: prove a proxy bypass under Node. `src/main/test-support/forward-proxy.ts` is a recording CONNECT proxy for tests.

## Filed under "Tooling Memory"

- Do not add legacy compatibility for removed pre-Pi surfaces unless explicitly requested.
