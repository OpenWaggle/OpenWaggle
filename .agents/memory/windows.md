# Windows

Windows-only behavior of the shells, `cmd.exe`, Git Bash (MSYS) and Electron paths that OpenWaggle
works around. Load when touching how OpenWaggle starts a process on Windows (the agent's bash tool,
`cmd.exe` lines, package runners), or Windows startup paths. Related findings stay in their topics:
the MCP package-runner probe in `mcp`, the profile override in `session-host`.

The `windows-native-helpers.yml` lane (advisory, per PR when their files change) runs the Git Bash
and `cmd.exe` tests below on a real Windows runner; `ci.yml` runs only on Ubuntu.

## Agent bash: the command travels in a variable (#583)

Pi runs Git Bash as `bash -c <command>`. Node quotes that argument for the C runtime (backslashes
doubled only before a quote), but the MSYS runtime Git Bash is built on reads every `\\` inside a
quoted argument as `\`, so commands lost half their backslashes, inside single quotes and quoted
heredocs too. Only the legacy WSL launcher, which Pi feeds over stdin, was spared. The bash tool's
`spawnHook` (`windows-bash-command.ts`) puts the command in `OPENWAGGLE_BASH_COMMAND` and has Bash
run `export -n OPENWAGGLE_BASH_COMMAND; eval "${OPENWAGGLE_BASH_COMMAND?}"`, on Windows and only
when Pi's `getShellConfig()` uses argv (resolved once per Run). It runs as `-c` does except that a
syntax error exits 1, not 2, with an `eval:` message prefix; `?` makes a bash that never got the
variable fail instead of running nothing. PowerShell is not affected. Pi's own
`!command` config values still go through `bash -c` on Windows; report upstream rather than patch.

## `cmd.exe` and a quoted bare batch name (#585)

`cmd.exe` sets `%~dp0` of a batch file started as a quoted bare name (`"npx"`, found through PATH)
to the working folder instead of the file's. npm's `npx.cmd` finds `node.exe` and `npx-cli.js`
through `%~dp0`, so it ran `node <cwd>\node_modules\npm\bin\npx-cli.js` and failed with
MODULE_NOT_FOUND. Name a batch file by its full path in a `cmd.exe /c` line, as cross-spawn does
(`windowsCommandPath` in `mcp-package-runner-probe.ts`, which searches PATH only, not the working
folder).

## Electron's default profile in a scratch home (#579)

`app.getPath('userData')` throws "Failed to get 'userData' path" when `USERPROFILE` has no
`AppData\Roaming`, as QA and nightly scratch homes do. `configureAppStoragePaths` asks for it only
to compare it with `OPENWAGGLE_USER_DATA_DIR`, and with an override it now treats the failure as "not
the default profile".
