import { describe, expect, it } from 'vitest'
import { attentionNextStep } from '../../../adapters/pi/source-control-tool-guidance'
import { checkoutFailure } from '../change-request-operations'

// GitHub checkout is the one operation still run by gh, so a token does not count for it.
describe("a pull request checkout's sign-in", () => {
  const notSignedIn = {
    ok: false,
    code: 'not-authenticated',
    message: 'gh is not signed in to github.com.',
  } as const

  it('says checking out needs the gh sign-in, not a token', () => {
    expect(checkoutFailure('github', 'github.com', notSignedIn)).toEqual({
      ...notSignedIn,
      message:
        "Checking out a pull request's branch needs the gh sign-in for github.com; a token saved in Settings or a token variable is not used for it. gh is not signed in to github.com.",
    })
    expect(checkoutFailure('gitlab', 'gitlab.com', notSignedIn)).toBe(notSignedIn)
  })

  it('tells the agent that tokens serve reading, creating and merging, not checkout', () => {
    expect(
      attentionNextStep({
        kind: 'not-signed-in',
        provider: 'github',
        host: 'github.com',
        cli: 'gh',
        environmentTokenIgnored: false,
        ignoredTokenVariables: [],
      }),
    ).toContain(
      "To read, create and merge pull requests, OpenWaggle uses a token saved in Settings > Connections > Source control, then the Session Host's token variables for github.com, then the gh sign-in; the user may save a token there instead. Checking out a pull request's branch always needs the gh sign-in.",
    )
  })
})
