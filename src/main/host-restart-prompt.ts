import { openLinePrompt } from './adapters/terminal-io/terminal-io'
import type { PromptTerminal } from './host-update-prompt'
import { restartRunsPhrase } from './session-host/session-host-restart-text'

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
