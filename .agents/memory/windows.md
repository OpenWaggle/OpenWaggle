# Windows

Windows-only behavior of the shells, `cmd.exe`, Git Bash (MSYS) and Electron paths that OpenWaggle
works around. Load when touching how OpenWaggle starts a process on Windows (the agent's bash tool,
`cmd.exe` lines, package runners), or Windows startup paths. The MCP package-runner probe
is also in `mcp`.

The `windows-native-helpers.yml` lane (advisory, per PR when their files change) runs the Git Bash
and `cmd.exe` tests below on a real Windows runner; `ci.yml` runs only on Ubuntu.

## Agent bash: the command travels in a variable (#583, Pi 1.10)

Pi before 1.10 ran Git Bash as `bash -c <command>`. Node quotes that argument for the C runtime
(backslashes doubled only before a quote), but the MSYS runtime Git Bash is built on reads every
`\\` inside a quoted argument as `\`, so commands lost half their backslashes, inside single quotes
and quoted heredocs too. Only the legacy WSL launcher, which Pi feeds over stdin, was spared. Since
Pi 1.10 (earendil-works/pi#12340) Pi itself hands Git Bash the command in `PI_BASH_COMMAND`
(`commandTransport: 'env'`; its runner unsets the variable and fails when it is missing), so
OpenWaggle's own hook is gone and `pi-run-session.ts` passes only `spawnHook: markAgentRun`. A
custom Windows shell whose executable is not `bash`/`bash.exe` (or a WindowsApps stub) stays on
argv. The Git Bash integration test runs in the `windows-native-helpers` workflow. PowerShell is not
affected. Pi 1.10 sends its own `!command` config values the same way.

## `cmd.exe` and a quoted bare batch name (#585)

`cmd.exe` sets `%~dp0` of a batch file started as a quoted bare name (`"npx"`, found through PATH)
to the working folder instead of the file's. npm's `npx.cmd` finds `node.exe` and `npx-cli.js`
through `%~dp0`, so it ran `node <cwd>\node_modules\npm\bin\npx-cli.js` and failed with
MODULE_NOT_FOUND. Name a batch file by its full path in a `cmd.exe /c` line, as cross-spawn does
(`windowsCommandPath` in `mcp-package-runner-probe.ts`, which searches PATH only, not the working
folder).

## Electron's default profile in a scratch home (#579)

`app.getPath('userData')` throws "Failed to get 'userData' path" when `USERPROFILE` has no
`AppData\Roaming`, as nightly scratch homes do. `configureAppStoragePaths` asks for it only
to compare it with `OPENWAGGLE_USER_DATA_DIR`, and with an override it now treats the failure as "not
the default profile".

Electron only throws there while the home has no `AppData\Local` either. In a home with `Local` and
no `Roaming` it exits with code 3 inside `app.getPath('userData')`, which no `catch` sees. The main
compile cache creates `AppData\Local` in the scratch home when `LOCALAPPDATA` is not passed on, and
`buildSafeElectronEnvironment` does not pass it, so `bun run dev:debug` failed at launch on Windows.
`prepareQaHome` (`electron-qa-home.ts`) now creates `AppData\Roaming` there. The nightly smoke
inherits `LOCALAPPDATA`, so it did not catch this.
