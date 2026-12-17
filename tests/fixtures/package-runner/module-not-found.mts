// Fails as `npx.cmd` did when `cmd.exe` gave it the wrong `%~dp0` (#585): Node could not find
// `npx-cli.js` and printed its error line before the stack and the error's properties, so the last
// lines of stderr never named the module. It sets the exit code instead of exiting, since a pipe on
// POSIX is async and a write just before `process.exit` could be lost.
process.stderr.write(
  [
    'node:internal/modules/cjs/loader:1386',
    '  throw err;',
    '  ^',
    '',
    "Error: Cannot find module 'C:\\work\\node_modules\\npm\\bin\\npx-cli.js'",
    '    at Function._resolveFilename (node:internal/modules/cjs/loader:1383:15)',
    '    at node:internal/main/run_main_module:36:49 {',
    "  code: 'MODULE_NOT_FOUND',",
    '  requireStack: []',
    '}',
    '',
    'Node.js v24.20.0',
    '',
  ].join('\n'),
)
process.exitCode = 1
