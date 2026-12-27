import { render } from '@testing-library/react'
import { createEditor } from 'lexical'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  $createChangeRequestMentionNode,
  ChangeRequestMentionNode,
} from '../ChangeRequestMentionNode'

// The chip's chunk never arrives, so the node shows its fallback.
vi.mock('@/features/session-summary', () => ({
  loadSessionSummaryComponents: () => new Promise(() => undefined),
}))

function decorated(url: string, number: number) {
  const editor = createEditor({ nodes: [ChangeRequestMentionNode] })
  let element: ReactNode = null
  editor.update(
    () => {
      element = $createChangeRequestMentionNode({
        url,
        number,
        title: 'Fix',
        state: 'open',
      }).decorate()
    },
    { discrete: true },
  )
  return element
}

describe('a # chip while its chunk loads', () => {
  // Failed against decorate() in ChangeRequestMentionNode.ts, whose fallback was `#${number}`.
  it('writes a GitLab merge request with ! and a GitHub pull request with #', () => {
    const gitlab = render(<p>{decorated('https://gitlab.com/acme/app/-/merge_requests/2', 2)}</p>)
    expect(gitlab.container).toHaveTextContent(/^!2$/u)

    const github = render(<p>{decorated('https://github.com/acme/app/pull/7', 7)}</p>)
    expect(github.container).toHaveTextContent(/^#7$/u)
  })
})
