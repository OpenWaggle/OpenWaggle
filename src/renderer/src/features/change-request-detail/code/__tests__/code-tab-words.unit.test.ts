import { describe, expect, it } from 'vitest'
import { codeTabWords } from '../code-tab-words'

describe('codeTabWords', () => {
  it('names the provider the Host read the request through, on any host', () => {
    expect(codeTabWords('gitlab', 'https://git.example.org/o/r/-/merge_requests/7')).toEqual({
      noun: 'merge request',
      site: 'GitLab',
    })
  })

  // Failed against hostName in code-tab-words.ts, which named every site by its host, github.com
  // included, where the Summary's rows say GitHub.
  it('names a site with no provider as its address says, a public host by its provider', () => {
    expect(codeTabWords(null, 'https://github.com/o/r/pull/7').site).toBe('GitHub')
    expect(codeTabWords(null, 'https://git.example.org/o/r/-/merge_requests/7').site).toBe(
      'git.example.org',
    )
    expect(codeTabWords(null, 'not an address').site).toBe('the host')
  })
})
