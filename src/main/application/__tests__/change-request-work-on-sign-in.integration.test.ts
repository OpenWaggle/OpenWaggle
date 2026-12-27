import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { runGit } from '../../adapters/git/run-git'
import { gitHostCredentialEnvironment } from '../../services/git/git-host-credential'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import {
  git,
  page,
  repositories,
  SAME_REPOSITORY,
  workOnWith,
} from './change-request-work-on.test-support'

/*
 * How Git signs in for Work on this (#702 PR 5): a TanStack Source fetch went out with Git's own
 * sign-in only, so a person with a token saved in Settings and no `src` login could not fetch a
 * private repository's head, and the failure said nothing of how to sign in.
 */

const HOST = 'source.example.test'
const TOKEN = 'tsp_saved\\token'

/** What `git credential fill` answers for `host`, with a global helper of another account. */
async function filled(host: string, environment: Readonly<Record<string, string>>) {
  const root = await temporaryTestDirectory('ow-git-sign-in-')
  const globalConfig = path.join(root, 'gitconfig')
  await writeFile(
    globalConfig,
    `[credential "https://${HOST}"]\n\thelper = "!f() { echo username=someone-else; echo password=other-token; }; f"\n`,
  )
  const result = await runGit(root, ['credential', 'fill'], {
    input: `protocol=https\nhost=${host}\n\n`,
    env: {
      GIT_CONFIG_GLOBAL: globalConfig,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      ...environment,
    },
  })
  return result.code === 0 ? result.stdout : null
}

describe('Git sign-in for Work on this', () => {
  // change-request-work-on-head.ts ran `git fetch` with networkGitOptions alone.
  it("presents the resolver's token to its host in place of the person's helpers", async () => {
    const environment = gitHostCredentialEnvironment({ host: HOST, token: TOKEN })

    const answer = await filled(HOST, environment)

    expect(answer).toContain('username=x-access-token\n')
    expect(answer).toContain(`password=${TOKEN}\n`)
    expect(answer).not.toContain('other-token')
    // The token is in no argument and no setting, only in the variable the helper reads.
    expect(Object.values(environment).filter((value) => value.includes(TOKEN))).toEqual([TOKEN])
  })

  it('leaves other hosts and a missing credential to Git', async () => {
    expect(
      await filled(
        'elsewhere.example.test',
        gitHostCredentialEnvironment({ host: HOST, token: TOKEN }),
      ),
    ).toBeNull()
    expect(await filled(HOST, gitHostCredentialEnvironment(null))).toContain('password=other-token')
  })

  it('fetches with a credential, and a failed fetch says how to sign in', async () => {
    const { root, project } = await repositories()
    const advice = 'Save a token for the host in Settings.'
    const signedIn = workOnWith(page(project, SAME_REPOSITORY), {
      gitSignIn: { credential: { host: HOST, token: TOKEN }, advice: null },
    })
    expect(await signedIn.call()).toMatchObject({ status: 'started', branch: 'feature' })

    await git(project, ['branch', '-D', 'feature'])
    await git(project, ['remote', 'set-url', 'origin', path.join(root, 'gone.git')])
    const signedOut = workOnWith(page(project, SAME_REPOSITORY), {
      gitSignIn: { credential: null, advice },
    })
    const refused = await signedOut.call()
    expect(refused).toMatchObject({ status: 'refused', reason: 'fetch-failed' })
    expect(refused.status === 'refused' && refused.message.endsWith(advice)).toBe(true)
  })
})
