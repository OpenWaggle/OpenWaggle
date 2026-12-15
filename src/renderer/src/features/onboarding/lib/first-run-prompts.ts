import { SAMPLE_PROJECT_FOLDER_NAME, SAMPLE_PROJECTS_DIRECTORY } from '@shared/constants/first-run'

/**
 * The first prompt the checklist suggests, for where the person chose to work. Each one asks for a
 * reply the agent can give from the files alone, with no command to run and nothing to install.
 */
export type FirstRunWorkspace = 'sample-project' | 'project' | 'chat'

export const FIRST_RUN_PROMPTS: Readonly<Record<FirstRunWorkspace, string>> = {
  'sample-project':
    'Give me a quick tour of this project, then find and fix the bug in src/cart.js. The tests in test/cart.test.js show what is expected.',
  project:
    'Give me a short tour of this project: what it does, how it is organized, and where to start reading.',
  chat: 'What can you help me with? Suggest three things to try with you as a coding agent.',
}

const SAMPLE_PROJECT_TAIL = [SAMPLE_PROJECTS_DIRECTORY, SAMPLE_PROJECT_FOLDER_NAME] as const

/** Whether `projectPath` is the bundled sample project, so the suggested prompt fits it. */
export function isSampleProjectPath(projectPath: string) {
  const segments = projectPath.split(/[\\/]/u).filter((segment) => segment.length > 0)
  const [parent, folder] = segments.slice(-SAMPLE_PROJECT_TAIL.length)
  return parent === SAMPLE_PROJECT_TAIL[0] && folder === SAMPLE_PROJECT_TAIL[1]
}

export function firstRunWorkspace(projectPath: string | null) {
  if (!projectPath) return 'chat' satisfies FirstRunWorkspace
  return isSampleProjectPath(projectPath)
    ? ('sample-project' satisfies FirstRunWorkspace)
    : ('project' satisfies FirstRunWorkspace)
}
