import * as Effect from 'effect/Effect'
import { getSourceControlCliEnv } from '../env'
import { execFilePromise } from './feedback-gh-command'
import { typedHandle } from './typed-ipc'

const GITHUB_STAR_HOSTNAME = 'github.com'
const GITHUB_STAR_API_PATH = 'user/starred/OpenWaggle/OpenWaggle'
const GITHUB_STAR_CLI_TIMEOUT_MS = 10_000

async function runGithubStarCommand(args: readonly string[]) {
  try {
    await execFilePromise('gh', args, {
      env: getSourceControlCliEnv(),
      timeoutMs: GITHUB_STAR_CLI_TIMEOUT_MS,
    })
    return { starred: true }
  } catch {
    return { starred: false }
  }
}

export function registerGithubStarHandlers() {
  // Only HTTP 204 (exit 0) means starred. Missing `gh`, no login, 404, or a timeout answer false.
  typedHandle('github-star:check', () =>
    Effect.promise(() =>
      runGithubStarCommand(['api', '--hostname', GITHUB_STAR_HOSTNAME, GITHUB_STAR_API_PATH]),
    ),
  )

  typedHandle('github-star:star', () =>
    Effect.promise(() =>
      runGithubStarCommand([
        'api',
        '--hostname',
        GITHUB_STAR_HOSTNAME,
        '--method',
        'PUT',
        GITHUB_STAR_API_PATH,
      ]),
    ),
  )
}
