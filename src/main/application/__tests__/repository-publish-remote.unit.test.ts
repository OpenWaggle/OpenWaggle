import { describe, expect, it } from 'vitest'
import { cloneUrlIsOnHost } from '../repository-publish-remote'

describe('cloneUrlIsOnHost', () => {
  it.each([
    ['https://github.com/mona/widgets.git', 'github.com'],
    ['https://source.tanstack.com/@mona/widgets.git', 'source.tanstack.com'],
    ['https://gitlab.example.test:8443/acme/platform/widgets.git', 'gitlab.example.test:8443'],
  ])('accepts the plain URL %s on %s', (url, host) => {
    expect(cloneUrlIsOnHost(url, host)).toBe(true)
  })

  it.each([
    ['another host', 'https://elsewhere.example.test/mona/widgets.git'],
    ['plain http', 'http://github.com/mona/widgets.git'],
    ['ssh', 'ssh://git@github.com/mona/widgets.git'],
    ['credentials', 'https://mona:secret@github.com/mona/widgets.git'],
    ['a user name', 'https://mona@github.com/mona/widgets.git'],
    ['a space', 'https://github.com/mona/wid gets.git'],
    ['a semicolon', 'https://github.com/mona/widgets;rm.git'],
    ['a command substitution', 'https://github.com/mona/$(touch x).git'],
    ['a backtick', 'https://github.com/mona/`x`.git'],
    ['a single quote', "https://github.com/mona/it's.git"],
    ['a query', 'https://github.com/mona/widgets.git?x=1'],
    ['a path that normalises', 'https://github.com/mona/../widgets.git'],
    ['a host that normalises', 'https://GitHub.com/mona/widgets.git'],
    ['not a URL', 'github.com/mona/widgets.git'],
  ])('refuses %s', (_label, url) => {
    expect(cloneUrlIsOnHost(url, 'github.com')).toBe(false)
  })
})
