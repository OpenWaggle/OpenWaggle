import type { UIMessage } from '@shared/types/chat-ui'
import { linkedChangeRequestIdentityFromUrl } from '@shared/utils/change-request-url'
import { render, screen } from '@testing-library/react'
import { createEditor } from 'lexical'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { UserMessageBubble } from '@/features/chat/components/UserMessageBubble'
import {
  $createChangeRequestMentionNode,
  ChangeRequestMentionNode,
} from '@/features/composer/components/nodes/ChangeRequestMentionNode'

/*
 * Two surfaces write `!` or `#` from an address with their own copy of GitLab's merge request
 * shape, since they cannot load `change-request-url` (`renderer.chat-ready.requests`): the watch
 * provenance above a delivered message and the `#` chip while its chunk loads. Each must read the
 * addresses the Host stores (lower-case scheme, no sign-in part, a project under a namespace) as
 * GITLAB_PATH in change-request-url.ts does, so a change there fails here. Other spellings are not
 * tied: the copies take a one-segment path the parser refuses.
 */

vi.mock('@/shared/lib/ipc', () => ({ api: { copyToClipboard: vi.fn() } }))
vi.mock('@/features/workspace-files/hooks', () => ({ useOpenWorkspaceFile: () => vi.fn() }))
vi.mock('@/features/session-summary', () => ({
  SessionMessageImages: () => null,
  useSessionMessageImageResources: () => [],
  // The chip's chunk never arrives, so the node shows its fallback.
  loadSessionSummaryComponents: () => new Promise(() => undefined),
}))

const ADDRESSES = [
  'https://gitlab.com/acme/app/-/merge_requests/7',
  'https://git.corp.example:8443/group/sub/app/-/merge_requests/7',
  'https://gitlab.com/group/sub/deeper/app/-/merge_requests/7',
  'https://gitlab.com/acme/app/-/merge_requests/7/',
  'https://gitlab.com/acme/app/-/merge_requests/7/diffs',
  'https://gitlab.com/acme/app/-/merge_requests/7/diffs?x=1#abc',
  'http://gitlab.example.test/acme/app/-/merge_requests/7',
  'https://gitlab.com/acme/app/-/merge_requests/07',
  'https://github.com/acme/app/pull/7',
  'https://source.tanstack.com/@acme/app/pull/7',
]

/** `!7` or `#7`, as change-request-url reads the address. */
function parserSign(url: string) {
  return linkedChangeRequestIdentityFromUrl(url)?.provider === 'gitlab' ? '!7' : '#7'
}

function watchMessage(url: string) {
  const message: UIMessage = {
    id: 'u-watch',
    role: 'user',
    parts: [{ type: 'text', content: 'Checks finished' }],
    createdAt: new Date(Date.UTC(2026, 9, 22, 7, 3)),
    metadata: { changeRequestWatch: { url, number: 7, title: 'Fix CI' } },
  }
  return message
}

function chipFallback(url: string) {
  const editor = createEditor({ nodes: [ChangeRequestMentionNode] })
  let element: ReactNode = null
  editor.update(
    () => {
      element = $createChangeRequestMentionNode({
        url,
        number: 7,
        title: 'Fix CI',
        state: 'open',
      }).decorate()
    },
    { discrete: true },
  )
  return element
}

describe("the copies of GitLab's address shape", () => {
  it.each(ADDRESSES)('read %s as change-request-url does', (url) => {
    const sign = parserSign(url)

    render(<UserMessageBubble message={watchMessage(url)} />)
    expect(screen.getByText(`Watch · ${sign} Fix CI`)).toBeInTheDocument()

    const chip = render(<p>{chipFallback(url)}</p>)
    expect(chip.container).toHaveTextContent(new RegExp(`^${sign}$`, 'u'))
  })

  it('holds GitLab and other addresses, so the table tests both answers', () => {
    const signs = new Set(ADDRESSES.map(parserSign))

    expect(signs).toEqual(new Set(['!7', '#7']))
  })
})
