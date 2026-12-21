/**
 * Whether a process id is alive: `process.kill(pid, 0)` answers, and EPERM means it is, as
 * another user's.
 */
export function isProcessAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}
