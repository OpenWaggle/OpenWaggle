import { type BashOperations, createLocalBashOperations } from '@earendil-works/pi-coding-agent'
import { trackToolProcessGroup } from '../../tool-process-groups/tool-process-group-tracker'

/**
 * Pi's own shell execution for the bash tool, each call's process group recorded while it runs,
 * so a Host that dies mid-call leaves the next Host a record of what to kill
 * (`tool-process-group-reaper.ts`). Pi's timeouts, aborts and errors pass through unchanged.
 */
export function recordedProcessGroupOperations() {
  let local: BashOperations | undefined
  const operations: BashOperations = {
    exec: (command, cwd, options) => {
      // Made on the first command: a Run that runs none never needs it.
      local ??= createLocalBashOperations()
      const shell = local
      return trackToolProcessGroup(() => shell.exec(command, cwd, options))
    },
  }
  return operations
}
