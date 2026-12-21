import { useEffect } from 'react'

/** Keeps GitHub star prompt dismissal synchronized with persisted Settings and other windows. */
export function useGitHubStarPromptSync() {
  useEffect(() => {
    let disposed = false
    let stop: (() => void) | undefined
    void import('../lib/github-star-prompt-controller')
      .then(({ startGitHubStarPromptSync }) => {
        if (!disposed) stop = startGitHubStarPromptSync()
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      stop?.()
    }
  }, [])
}
