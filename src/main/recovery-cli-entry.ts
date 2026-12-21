import { cliExitCodeForKind } from './cli-error'
import { flushCliOutput } from './cli-output-flush'
import { writeRecoveryCliError } from './recovery-cli-output'
import { commandProcess } from './host-shell/command-process'

export function startRecoveryCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'recovery') return false
  const reportFailure = async (error: unknown) => {
    const kind = writeRecoveryCliError(error, argv.includes('--json'))
    await flushCliOutput().catch(() => undefined)
    commandProcess.exit(cliExitCodeForKind(kind))
  }
  try {
    void commandProcess
      .ready()
      .then(async () => {
        const { runRecoveryCli } = await import('./recovery-cli')
        const exitCode = await runRecoveryCli(argv.slice(1))
        await flushCliOutput()
        commandProcess.exit(exitCode)
      })
      .catch(reportFailure)
  } catch (error) {
    void reportFailure(error)
  }
  return true
}
