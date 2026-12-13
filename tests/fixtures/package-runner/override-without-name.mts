// Fails as npm 11 does on the root manifest's scoped `pkg>dep` override key, with its reason on
// stderr. The reason is written here, not passed in: on Windows the probe runs through cmd.exe,
// whose command line escapes a `>` in an argument as `^>`. It sets the exit code instead of
// exiting, since a pipe on POSIX is async and a write just before `process.exit` could be lost.
process.stderr.write('npm error Override without name: @scope/pkg>dep\n')
process.exitCode = 1
