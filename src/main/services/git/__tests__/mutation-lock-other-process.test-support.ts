import { spawn } from 'node:child_process'
import { GIT_SCRIPT } from '../../../test-support/script-fixtures'

/**
 * Starts another OpenWaggle process, as far as the mutation lock goes: it takes the lock of the
 * repository whose common Git directory is `gitDir` with the product's own code, and holds it
 * until it is told to give it back or is killed. The caller kills `child` when its test ends.
 */
export async function startProcessHolding(gitDir: string) {
  const child = spawn(process.execPath, [GIT_SCRIPT.mutationLockHolder, gitDir], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const said = (word: string) =>
    new Promise<void>((resolve, reject) => {
      child.stdout.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes(word)) resolve()
      })
      child.once('exit', () => reject(new Error(`The other process ended before "${word}".`)))
    })
  await said('held')
  return {
    child,
    pid: child.pid ?? 0,
    giveBack: async () => {
      const released = said('released')
      child.stdin.write('release\n')
      await released
    },
    kill: () =>
      new Promise<void>((resolve) => {
        child.once('exit', () => resolve())
        child.kill('SIGKILL')
      }),
  }
}
