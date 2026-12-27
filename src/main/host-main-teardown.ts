import * as Exit from 'effect/Exit'

const FAILURE_EXIT_CODE = 1

/**
 * How the Session Host's Node process ends once its main effect has. `runMain` exits the process
 * itself only for a signal or a code other than 0; otherwise Node waits for the last timer and
 * socket, so a Host that had just run an agent stayed for the 15 seconds of a timer nobody waited
 * for, after it had released its profile (ADR 0110). The Host has flushed its logs and reports by
 * now, so it exits at once, always with its own code.
 */
export function hostMainTeardown(
  hostExitCode: () => number | undefined,
  exitProcess: (code: number) => void,
) {
  return (exit: Exit.Exit<unknown, unknown>) => {
    exitProcess(hostExitCode() ?? (Exit.isSuccess(exit) ? 0 : FAILURE_EXIT_CODE))
  }
}
