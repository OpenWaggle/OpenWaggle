import {
  type OpenedTerminal,
  openControllingTerminal,
  openLinePrompt,
} from './adapters/terminal-io/terminal-io'

export type UpdateRunChoice = 'when-idle' | 'now' | 'cancel'

export type PromptTerminal = OpenedTerminal

const RUN_PROMPT_ANSWERS: Readonly<Record<string, UpdateRunChoice>> = {
  '': 'when-idle',
  w: 'when-idle',
  n: 'now',
  c: 'cancel',
}

export function runsNoun(activeRuns: number) {
  return activeRuns === 1 ? '1 agent run' : `${activeRuns} agent runs`
}

export function runsPhrase(activeRuns: number) {
  return `${runsNoun(activeRuns)} ${activeRuns === 1 ? 'is' : 'are'}`
}

/**
 * The terminal to ask on. Not stdin when it is redirected: `curl … | bash` gives the installer the
 * script as its stdin, and with stderr redirected the question would not be seen.
 */
export function openPromptTerminal() {
  if (process.stdin.isTTY && process.stderr.isTTY) {
    const standard: PromptTerminal = {
      input: process.stdin,
      output: process.stderr,
      close: () => undefined,
    }
    return standard
  }
  return openControllingTerminal()
}

/**
 * Asks what to do with active agent Runs before an update, offering what Restart to update offers.
 * Without a terminal it waits for the Runs, as Restart when idle does by default. Ctrl-C, Ctrl-D
 * or the end of input cancels the update.
 */
export async function askRunHandling(
  activeRuns: number,
  terminal: PromptTerminal | null,
  notice: (text: string) => void,
) {
  if (!terminal) {
    notice(`${runsPhrase(activeRuns)} still working; waiting for them to finish.`)
    return 'when-idle' as const
  }
  const question = `${runsPhrase(activeRuns)} still working. Wait until they finish [W], stop them now [n], or cancel [c]? `
  const prompt = openLinePrompt(terminal)
  try {
    while (true) {
      const answer = await prompt.askLine(question)
      if (answer.kind !== 'line') return 'cancel'
      const choice = RUN_PROMPT_ANSWERS[answer.text.trim().toLowerCase().slice(0, 1)]
      if (choice) return choice
    }
  } finally {
    prompt.close()
    terminal.close()
  }
}
