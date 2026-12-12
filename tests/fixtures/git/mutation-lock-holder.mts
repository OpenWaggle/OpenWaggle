// Another OpenWaggle process, as far as the Git mutation lock goes. Takes the lock of the
// repository whose common Git directory its first argument names, with the product's own code,
// prints `held`, and holds it until a line arrives on stdin (it then gives the lock back and
// prints `released`) or it is killed.
import { acquireGitMutationFileLock } from '../../../src/main/services/git/mutation-lock-file.ts'

const WAIT_LIMIT_MS = 60_000

try {
  const release = await acquireGitMutationFileLock(process.argv[2] ?? '', WAIT_LIMIT_MS)
  process.stdout.write('held\n')
  process.stdin.once('data', () => {
    void release().then(() => {
      process.stdout.write('released\n')
      process.exit(0)
    })
  })
} catch (error) {
  process.stderr.write(String(error))
  process.exitCode = 1
}
