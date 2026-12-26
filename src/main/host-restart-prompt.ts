import { openLinePrompt } from './adapters/terminal-io/terminal-io'
import { type PromptTerminal, runsPhrase } from './host-update-prompt'

/** What the restart question says about the Runs it stops; `null` when they cannot be counted. */
export function restartRunsPhrase(activeRuns: number | null) {
  return activeRuns === null
    ? 'The Session Host does not answer, so its agent runs cannot be counted; any it has'
    : `${runsPhrase(activeRuns)} still working; ${activeRuns === 1 ? 'it' : 'they'}`
}

const RESTART_ANSWERS: ReadonlySet<string> = new Set(['y', 'yes'])

/**
 * Asks whether to restart the Session Host now, which stops its active agent Runs. There is no
 * "when idle": those Runs already fail on git and GitHub (ADR 0109). Only `y` or `yes` restarts; Ctrl-C,
 * Ctrl-D, the end of input or any other answer cancels. Without a terminal the caller refuses
 * first, so this always has one.
 */
export async function askRestartConfirmation(activeRuns: number | null, terminal: PromptTerminal) {
  const question = `${restartRunsPhrase(activeRuns)} will stop. Restart the Session Host now [y], or cancel [N]? `
  const prompt = openLinePrompt(terminal)
  try {
    const answer = await prompt.askLine(question)
    return answer.kind === 'line' && RESTART_ANSWERS.has(answer.text.trim().toLowerCase())
  } finally {
    prompt.close()
    terminal.close()
  }
}
