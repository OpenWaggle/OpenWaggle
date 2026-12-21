import { describe, expect, it } from 'vitest'
import { fetchFailureReason } from '../fetch-failure'

const NPM_COMMAND =
  'npm install @qa/does-not-exist --prefix /private/var/folders/x/T/staging/npm --legacy-peer-deps --no-audit --no-fund'

// QA of 5fd648188: the Extensions page showed npm's whole command line and output, cut off.
describe('fetchFailureReason', () => {
  it.each([
    [
      'a package npm does not have',
      `${NPM_COMMAND} failed with code 1:\nnpm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@qa%2fdoes-not-exist - Not found\nnpm error 404 The requested resource could not be found.`,
      'the package was not found on npm.',
    ],
    [
      'npm offline',
      `${NPM_COMMAND} failed with code 1:\nnpm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/x failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org`,
      'could not reach npm (ENOTFOUND).',
    ],
    [
      'another npm error',
      `${NPM_COMMAND} failed with code 1:\nnpm error code ERESOLVE\nnpm error ERESOLVE unable to resolve dependency tree\nnpm error While resolving: x@1.0.0`,
      'ERESOLVE unable to resolve dependency tree',
    ],
    ['npm with no output', `${NPM_COMMAND} failed with code 1`, 'npm failed with code 1.'],
  ])('says %s in a line', (_case, message, expected) => {
    expect(fetchFailureReason(message, 'npm')).toBe(expected)
  })

  it.each([
    [
      'git’s first error line',
      "git clone https://git.example.test/owner/missing /tmp/staging/git/x failed with code 128:\nCloning into '/tmp/staging/git/x'...\nfatal: repository not found",
      'fatal: repository not found',
    ],
    [
      'Pi’s hint when git wanted a password',
      'git clone https://h/o/r /tmp/s failed with code 128:\nfatal: could not read Username for https://h: terminal prompts disabled\ngit cannot ask for a password or passphrase while pi runs.',
      'fatal: could not read Username for https://h: terminal prompts disabled git cannot ask for a password or passphrase while pi runs.',
    ],
    ['a message that is no command failure', 'Pi installed nothing.', 'Pi installed nothing.'],
  ])('keeps %s', (_case, message, expected) => {
    expect(fetchFailureReason(message, 'git')).toBe(expected)
  })

  it('clips a long line to 300 characters', () => {
    expect(fetchFailureReason('x'.repeat(400), 'git')).toHaveLength(300)
  })
})
