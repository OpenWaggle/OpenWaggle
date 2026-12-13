// Writes its first argument to stderr and exits with its second (default 1). It sets the exit
// code instead of exiting, so a pipe still gets the whole write.
process.stderr.write(process.argv[2] ?? '')
process.exitCode = Number(process.argv[3] ?? 1)
