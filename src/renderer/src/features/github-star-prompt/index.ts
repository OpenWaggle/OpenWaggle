export { useGitHubStarPromptSync } from './hooks/useGitHubStarPromptSync'

/** Counts a sent prompt without adding the star-prompt controller to the eager startup graph. */
export function recordPromptSent() {
  return import('./lib/github-star-prompt-controller')
    .then((module) => module.recordPromptSent())
    .catch(() => undefined)
}
