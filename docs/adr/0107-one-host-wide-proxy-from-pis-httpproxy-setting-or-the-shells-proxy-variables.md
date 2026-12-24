---
status: accepted
---

# One Host-wide proxy, from Pi's httpProxy setting or the shell's proxy variables

Date: 2026-12-24

On a network that reaches the internet only through a proxy, OpenWaggle did not work. Issue #728 reports it, and a test with a local proxy confirmed it under Node: with `HTTPS_PROXY` set, a model request from Pi's provider code and a GitHub API read from the change-request service both went straight to their hosts, and the proxy saw neither. Node's `fetch` ignores the proxy variables. Pi does apply its own `httpProxy` setting and the variables, in `applyHttpProxySettings` and `configureHttpDispatcher`, but only from its CLI, RPC and interactive entry points, which OpenWaggle never runs, and neither function is exported. Some paths already worked: `gh` and `git` read the variables themselves (but the safe child environment dropped them), the web search fork's Gemini reader and Bedrock build their own proxy agents from the variables, and the Session Host browser passes them on. An app started from the Dock also never saw a proxy that a shell profile exports, because the login-shell probe did not read the variables.

## Decision

- **One proxy for the whole Host.** Model providers, source control, MCP over HTTP, web search and page reading, update checks and extension installs all go through the same proxy. There is no per-provider or per-feature proxy.
- **Pi's `httpProxy` setting is the setting.** Settings > Connections > **Network proxy** writes `httpProxy` in the user's Pi `settings.json` (`~/.pi/agent`, or `PI_CODING_AGENT_DIR`), the only place Pi reads it. The `pi` CLI and OpenWaggle use the same proxy. A project's `.pi/settings.json` cannot set it.
- **With the setting empty, the shell's variables apply.** The Host follows `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` (either case) from the environment the login shell gave it. The desktop app now reads them from the login shell when it has none.
- **`NO_PROXY` hosts and loopback go direct.** `localhost`, `127.0.0.1` and `::1` are always added, so a local model or dev server is never sent to the proxy.
- **`fetch` gets undici's proxy agent.** With a proxy set, each process installs the dispatcher Pi's `configureHttpDispatcher` would: an `EnvHttpProxyAgent` with HTTP/1.1 and CONNECT tunnels for http origins too, made the global dispatcher, with undici's `fetch` installed over Node's. The secure MCP fetch builds the same agent per target with its pinned address on the direct route.
- **For MCP over HTTP, the proxy is the trust boundary on the proxied route**, as it is for a browser behind it. The CONNECT names the host and the proxy resolves it, so the address the secure MCP fetch checked locally is not the one it reaches. Every refusal that needs no lookup stays as it was (a literal private, loopback or link-local address, a local name), and so does a refusal of a name that resolves here to such an address. A name that resolves here to a public address goes through the proxy by name. A name that does not resolve here, on a machine that only the proxy connects to the internet, goes through the proxy by name when the proxy applies to it, and the proxy's own rules decide. The direct route (`NO_PROXY` hosts and loopback) keeps the pinned address.
- **Electron's requests follow too.** The default session and electron-updater's `electron-updater` partition get the proxy as fixed rules, and the app answers the proxy's sign-in request with the credentials in the address. With no proxy they go back to the system's settings.
- **Commands get the variables.** A proxy from the setting is written into the process environment as the six variables, so git, gh, glab, package installs and the Run's shell use it. The user's own values are kept and come back when the setting is cleared. The safe child environment now passes the variables. The Session Host the desktop app starts gets the user's own variables and reads the setting itself.
- **The Run's shell hides the password.** A Run's shell commands keep the proxy variables, credentials included, so git, package managers and curl can sign in. Their output passes through ADR 0098's redactor for the password of each proxy address in the command's environment, as written and percent-decoded, so it reaches no tool result, transcript or model in clear. This holds for a proxy from the setting and for one from the shell's variables. The user name stays visible: it is not a secret, and a short one would hide ordinary words. A command whose proxy has no password gets no redactor. As ADR 0098 says of the provider credential, an agent that encodes the value before printing it can still get it out.
- **A change applies without a restart.** The desktop app applies a saved proxy at once, and the Session Host follows the settings file as it does for other Pi settings. A command already running keeps the proxy it started with.
- **A wrong proxy says so.** An address that is not `http` or `https` is refused when saved, and an error reaching the proxy reads "The proxy http://proxy:8080 failed: …". Credentials never appear in logs, Settings, errors or diagnostics: addresses are shown as `http://***@proxy:8080`, and the redactor hides `scheme://user:password@` in any text.
- **No proxy, no proxy code loaded.** The dispatcher, the resolver, the Settings writer and the Electron session rules are built into `network-proxy-module.js`, a main lazy module beside the main bundle (`scripts/vite/network-proxy-lazy-module.ts`), as the Host browser and the Workspace handoff are. The main bundle keeps the variable names, the check for a set proxy, the record of the user's own values, the IPC handlers and the loader, and hands the module its own copies of the Pi settings reader, the undici loader, that record and the logger. The module loads only once a proxy is set or Settings reads the proxy, and undici loads with it.

## Rejected

- A proxy setting of OpenWaggle's own. Pi already has one, and two would disagree.
- Following the operating system's proxy settings (PAC files, system preferences) for `fetch`. Node has no reader for them. Electron's sessions keep following them when no proxy is set.
- SOCKS proxies. undici has no SOCKS agent, so `socks5://` is refused with a message that says so.

## Consequences

- With no proxy set, the GUI startup bundle is about 7 KB and 7 modules over main (`main.startup.gui.bytes` 10,216,689 → 10,223,493, `main.startup.modules` 5,349 → 5,356), inside its stored budgets with 123 bytes to spare: the IPC handlers, the loader, the Electron session rules (which need Electron, so they stay in the main bundle and the module gets them as a function), the redaction rule, the Run shell's password redaction and the login-shell probe of the variables. `network-proxy-module.js` adds about 8 KB to the lazy modules, also inside the stored budget.
- One budget changes against origin/main (0b79bbc3d): `preload.bytes` from 27,904 to 28,160, one step of its 256 bytes, for the two preload methods that read and save the Settings field (27,949 measured).
- `pi-main-bundle:smoke` sets a proxy inside a bundle built with the main configuration and sends a request with the global `fetch` through it, after the undici checks, under Node and Electron as Node.
- With a proxy, protection against DNS rebinding for an MCP server is the proxy's: OpenWaggle checks what the name resolves to here, and the proxy may resolve it to another address.
- A proxy that inspects TLS is not covered: nothing here adds its certificate to what the Host trusts.
- Pi's own `configureHttpDispatcher` behaviour is copied, not called. A Pi release that changes it needs the same change here.
- A manual pass behind a real corporate proxy has not been done.
