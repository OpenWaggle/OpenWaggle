// Speaks the validated helper protocol (src/main/utils/validated-child-process.ts): writes `ready`,
// waits for its parent's line on stdin, then writes its first argument and ends.
process.stdout.write('ready')
process.stdin.once('data', () => {
  process.stdout.write(process.argv[2] ?? '')
})
process.stdin.resume()
