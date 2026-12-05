import { describe, expect, it } from 'vitest'
import { hydrateSessionMessage } from '../message-hydration'
import type { SessionNodeRow } from '../types'

const COPY_ONLY_FILE = {
  id: 'attachment-budget',
  kind: 'file',
  origin: 'user-file',
  name: 'budget.xlsx',
  path: '/Users/me/Documents/budget.xlsx',
  mimeType: 'application/octet-stream',
  sizeBytes: 3,
  extractedText: '',
}

function userRow() {
  return {
    id: 'user-node',
    session_id: 'chat',
    parent_id: null,
    pi_entry_type: 'message',
    kind: 'user_message',
    role: 'user',
    timestamp_ms: 1,
    content_json: JSON.stringify({
      parts: [
        { type: 'text', text: 'Total the March column' },
        { type: 'attachment', attachment: COPY_ONLY_FILE },
      ],
    }),
    metadata_json: '{}',
    branch_hint_id: null,
    path_depth: 1,
    created_order: 1,
  } satisfies SessionNodeRow
}

describe('user message hydration in a Chat', () => {
  it('keeps a file the reader refused, which the agent got only as its copy (ADR 0076)', () => {
    const message = hydrateSessionMessage(userRow())

    expect(message.parts).toContainEqual({ type: 'attachment', attachment: COPY_ONLY_FILE })
  })
})
