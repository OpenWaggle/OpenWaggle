// Writes its first argument to stdout and exits with its second (default 0). It sets the exit
// code instead of exiting, so a pipe still gets the whole write.
process.stdout.write(process.argv[2] ?? '')
process.exitCode = Number(process.argv[3] ?? 0)
