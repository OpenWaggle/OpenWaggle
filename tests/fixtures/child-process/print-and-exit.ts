// Writes its first argument to stderr and its second to stdout, each as a line, then exits with
// the code in its third.
const [stderr = '', stdout = '', code = '0'] = process.argv.slice(2)
process.stderr.write(`${stderr}\n`)
process.stdout.write(`${stdout}\n`)
process.exit(Number(code))
