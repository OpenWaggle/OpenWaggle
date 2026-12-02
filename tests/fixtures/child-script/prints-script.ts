// A child script entry for the ChildScriptRuntime contract: it prints what it was run as and its job.
process.stdout.write(`script ${process.argv[2] ?? ''}`)
