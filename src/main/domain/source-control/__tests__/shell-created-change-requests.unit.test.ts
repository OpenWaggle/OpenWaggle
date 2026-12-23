import { describe, expect, it } from 'vitest'
import { changeRequestsCreatedByCommand } from '../shell-created-change-requests'

function createdUrls(command: string, output: string) {
  return changeRequestsCreatedByCommand(command, output).map((identity) => identity.url)
}

describe('changeRequestsCreatedByCommand', () => {
  it.each([
    {
      provider: 'GitHub',
      command: 'git push -u origin feat && gh pr create --fill --base main',
      output: 'Creating pull request for feat into main in o/r\n\nhttps://github.com/o/r/pull/12\n',
      created: ['https://github.com/o/r/pull/12'],
    },
    {
      provider: 'GitLab',
      command: 'glab mr create --fill --yes',
      output:
        'Creating merge request for feat into main in group/app\n\n!7 Add it (feat)\n https://gitlab.com/group/app/-/merge_requests/7\n',
      created: ['https://gitlab.com/group/app/-/merge_requests/7'],
    },
    {
      provider: 'TanStack Source',
      command: 'GH_PROMPT_DISABLED=1 src pr create --fill',
      output: 'https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/702\n',
      created: ['https://source.tanstack.com/@OpenWaggle/OpenWaggle/pull/702'],
    },
  ])('reads the $provider request the create command printed', ({ command, output, created }) => {
    expect(createdUrls(command, output)).toEqual(created)
  })

  it.each([
    {
      cli: 'gh',
      command: 'gh pr create --fill; true',
      output:
        'a pull request for branch "feat" into branch "main" already exists:\nhttps://github.com/o/r/pull/12\n',
    },
    {
      cli: 'glab',
      command: 'glab mr create --fill --yes || true',
      output:
        'Failed to create merge request. Created recently?\nAnother open merge request already exists for this source branch: !7\n https://gitlab.com/group/app/-/merge_requests/7\n',
    },
  ])('links nothing when $cli says the request already exists', ({ command, output }) => {
    expect(createdUrls(command, output)).toEqual([])
  })

  it('takes a GitHub-shaped URL gh printed from any host as GitHub, as gh answered it', () => {
    expect(
      changeRequestsCreatedByCommand('gh pr create --fill', 'https://ghe.acme.io/o/r/pull/4\n'),
    ).toMatchObject([{ provider: 'github', host: 'ghe.acme.io', number: 4 }])
  })

  it('reads one request per create command when a script creates two', () => {
    const command = 'gh pr create --fill; cd ../other && gh pr create --fill'
    const output = 'https://github.com/o/r/pull/12\nhttps://github.com/o/other/pull/3\n'

    expect(createdUrls(command, output)).toEqual([
      'https://github.com/o/r/pull/12',
      'https://github.com/o/other/pull/3',
    ])
  })

  it.each([
    {
      case: 'the create command is text in a string',
      command: 'echo "run gh pr create next" && gh pr view 12 --json url -q .url',
      output: 'https://github.com/o/r/pull/12\n',
    },
    {
      case: 'the create command is in a comment',
      command: 'curl -s https://example.com # gh pr create',
      output: 'https://github.com/o/r/pull/12\n',
    },
    {
      case: 'the URL is in the arguments of the command',
      command: 'gh pr create --title Fix --body "Follow-up to https://github.com/o/r/pull/12"',
      output: 'https://github.com/o/r/pull/12\n',
    },
    {
      case: 'another command of the script names the request number',
      command: 'gh pr create --fill || gh pr view 12 --json url -q .url',
      output: 'https://github.com/o/r/pull/12\n',
    },
    {
      case: 'the script also lists requests',
      command: 'gh pr create --fill && gh pr list',
      output: 'https://github.com/o/r/pull/12\nhttps://github.com/o/r/pull/11\n',
    },
    {
      case: 'more request URLs are printed than create commands ran',
      command: 'gh pr create --fill && cat links.txt',
      output: 'https://github.com/o/r/pull/12\nhttps://github.com/o/r/pull/11\n',
    },
    {
      case: 'the printed URL is of a provider whose create command did not run',
      command: 'gh pr create --fill',
      output: 'https://gitlab.com/group/app/-/merge_requests/7\n',
    },
    {
      case: 'the output prints no URL',
      command: 'gh pr create --fill',
      output: 'a pull request for branch "feat" into branch "main" already exists\n',
    },
    {
      case: 'the URL is inside a line of text',
      command: 'gh pr create --fill',
      output: 'see https://github.com/o/r/pull/12 for details\n',
    },
  ])('links nothing when $case', ({ command, output }) => {
    expect(createdUrls(command, output)).toEqual([])
  })

  it('reads a create command after a heredoc body that mentions another request', () => {
    const command = [
      "gh pr create --title Fix --body-file - <<'EOF'",
      'Replaces gh pr list output and https://github.com/o/r/pull/3',
      'EOF',
    ].join('\n')

    expect(createdUrls(command, 'https://github.com/o/r/pull/12\n')).toEqual([
      'https://github.com/o/r/pull/12',
    ])
  })
})
