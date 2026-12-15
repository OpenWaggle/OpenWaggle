import { SAMPLE_PROJECT_FOLDER_NAME, SAMPLE_PROJECTS_DIRECTORY } from '@shared/constants/first-run'

/**
 * The first prompts the first-run dialog suggests, for the project the person chose. Each one asks
 * for a reply the agent can give from the files alone, with nothing to install; the first is
 * selected.
 */
const SAMPLE_PROJECT_PROMPTS = [
  'Give me a quick tour of this project, then find and fix the bug in src/cart.js. The tests in test/cart.test.js show what is expected.',
  'Explain how this project is organized and what each file does.',
  'Add a test to test/cart.test.js for an empty cart, then tell me whether it passes.',
] as const

const PROJECT_PROMPTS = [
  'Give me a short tour of this project: what it does, how it is organized, and where to start reading.',
  'Find one small thing worth fixing in this project, explain why, and fix it.',
  'Suggest three improvements to this project, most valuable first. Do not change any files yet.',
] as const

const SAMPLE_PROJECT_TAIL = [SAMPLE_PROJECTS_DIRECTORY, SAMPLE_PROJECT_FOLDER_NAME] as const

/** Whether `projectPath` is the bundled sample project, so the suggested prompts fit it. */
export function isSampleProjectPath(projectPath: string) {
  const segments = projectPath.split(/[\\/]/u).filter((segment) => segment.length > 0)
  const [parent, folder] = segments.slice(-SAMPLE_PROJECT_TAIL.length)
  return parent === SAMPLE_PROJECT_TAIL[0] && folder === SAMPLE_PROJECT_TAIL[1]
}

export function firstRunPrompts(projectPath: string) {
  return isSampleProjectPath(projectPath) ? SAMPLE_PROJECT_PROMPTS : PROJECT_PROMPTS
}
