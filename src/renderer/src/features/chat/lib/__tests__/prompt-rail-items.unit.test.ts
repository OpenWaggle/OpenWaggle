import { describe, expect, it } from 'vitest'
import { PROMPT_RAIL_HOST } from '../prompt-rail-host'
import { earlierPrompts, promptPreview, promptRailKeys } from '../prompt-rail-items'
import { remoteTranscriptHistory } from '../transcript-remote-history'
import { chatRowKeys } from '../transcript-row-keys'
import { hasPrompts } from '../transcript-rows'
import type { ChatRow } from '../types-chat-row'
import {
  fileOnlyPromptRow,
  fileOnlyTreePreview,
  hiveWakeRow,
  type PathNode,
  promptRow,
  RAIL_SESSION_ID,
  replyRow,
  windowedWorkspace,
} from './prompt-rail.fixtures'

const EMPTY_HISTORY = { hasEarlier: true, loadEarlier: () => {}, loadThrough: () => {} }

const PATH: readonly PathNode[] = [
  ['u1', 'user_message', 'first prompt'],
  ['a1', 'assistant_message', 'first working note'],
  ['t1', 'tool_result'],
  ['a1b', 'assistant_message', 'first **answer**'],
  ['wake', 'user_message', 'Worker updates arrived'],
  ['a-wake', 'assistant_message', 'after the wake'],
  ['u2', 'user_message', 'second prompt'],
  ['a2', 'assistant_message', 'second answer'],
  ['u3', 'user_message', 'third prompt'],
  ['a3', 'assistant_message', 'third answer'],
]

/** The Host's older history for the path with its Hive wake marked, read from `startIndex` on. */
function historyFrom(startIndex: number) {
  return remoteTranscriptHistory({
    workspace: windowedWorkspace(PATH, startIndex, ['wake']),
    sessionId: RAIL_SESSION_ID,
    loadEarlier: () => Promise.resolve(),
    loadThrough: () => Promise.resolve(),
  })
}

function previewOf(key: string, earlier: ReturnType<typeof earlierPrompts>, rows: ChatRow[]) {
  return promptPreview({ key, earlier, rows, keys: chatRowKeys(rows), host: PROMPT_RAIL_HOST })
}

describe('earlierPrompts', () => {
  it('names the prompts above the loaded window from the tree, with how each turn ended', () => {
    const earlier = earlierPrompts(historyFrom(8))

    // The Hive wake is a user node the user did not write; its answer still ends the first turn.
    expect(earlier).toEqual([
      { key: 'message:u1', label: 'first prompt', reply: 'after the wake' },
      { key: 'message:u2', label: 'second prompt', reply: 'second answer' },
    ])
  })

  it('names none for a workspace that holds its whole path', () => {
    expect(historyFrom(0)).toBeNull()
    expect(earlierPrompts(null)).toEqual([])
  })

  it('reads a workspace once', () => {
    const workspace = windowedWorkspace(PATH, 8, ['wake'])
    const read = () =>
      earlierPrompts({ ...EMPTY_HISTORY, workspace, earlierNodeIds: () => ['u1', 'a1'] })

    // A new history object is built on every render; the workspace is what was loaded.
    expect(read()).toBe(read())
  })
})

describe('promptRailKeys', () => {
  const rows = [promptRow('u3'), replyRow('a3'), hiveWakeRow('wake-2'), promptRow('u4')]

  it('lists the prompts the user wrote, not the Host’s Hive wake notices', () => {
    expect(promptRailKeys([], rows, chatRowKeys(rows), PROMPT_RAIL_HOST)).toEqual([
      'message:u3',
      'message:u4',
    ])
  })

  it('lists the prompts the Host still holds before the loaded ones, each once', () => {
    // The window grew to hold u3 while the tree read still named it as earlier.
    const earlier = earlierPrompts(historyFrom(9))

    expect(promptRailKeys(earlier, rows, chatRowKeys(rows), PROMPT_RAIL_HOST)).toEqual([
      'message:u1',
      'message:u2',
      'message:u3',
      'message:u4',
    ])
  })

  it('deduplicates an earlier prompt whose loaded row carries a reconciled optimistic id', () => {
    // Regression: a reconciled optimistic user row holds its persisted node id in metadata.
    const earlier = earlierPrompts(historyFrom(9))
    const optimisticRow: ChatRow = {
      type: 'message',
      message: {
        id: 'optimistic-user-3',
        role: 'user',
        parts: [{ type: 'text', content: 'third prompt' }],
        metadata: { sessionNodeId: 'u3' },
      },
      isStreaming: false,
      isRunActive: false,
      showTurnDivider: false,
    }
    const loadedRows = [optimisticRow, replyRow('a3'), promptRow('u4')]

    expect(promptRailKeys(earlier, loadedRows, chatRowKeys(loadedRows), PROMPT_RAIL_HOST)).toEqual([
      'message:u1',
      'message:u2',
      'message:optimistic-user-3',
      'message:u4',
    ])
  })
})

describe('hasPrompts', () => {
  it('counts prompts the user wrote', () => {
    const rows = [promptRow('u1'), hiveWakeRow('wake'), replyRow('a1'), promptRow('u2')]

    expect(hasPrompts(rows, 2)).toBe(true)
    expect(hasPrompts(rows, 3)).toBe(false)
  })
})

describe('promptPreview', () => {
  it('shows a loaded prompt and the last answer before the next prompt, as plain text', () => {
    const rows = [
      promptRow('u1', 'fix the **login** bug'),
      replyRow('a1', 'Looking at it.'),
      hiveWakeRow('wake'),
      replyRow('a2', '## Done\n\nThe `token` check was inverted.'),
      promptRow('u2', 'thanks'),
      replyRow('a3', 'Welcome.'),
    ]

    expect(previewOf('message:u1', [], rows)).toEqual({
      label: 'fix the login bug',
      reply: 'Done The token check was inverted.',
    })
  })

  it('shows no reply for a prompt nothing answered yet', () => {
    const rows = [promptRow('u1', 'first'), promptRow('u2', 'second')]

    expect(previewOf('message:u1', [], rows)).toEqual({ label: 'first', reply: '' })
    expect(previewOf('message:u2', [], rows)).toEqual({ label: 'second', reply: '' })
  })

  it('names the attachments of a prompt sent without text', () => {
    const row = promptRow('u1', '[Attachment] notes.pdf\nextracted text')

    expect(previewOf('message:u1', [], [row]).label).toBe('notes.pdf')
  })

  it('names the file of a prompt sent as a file alone, loaded or still held by the Host (issue 590)', () => {
    const path: PathNode[] = [
      ['u1', 'user_message', fileOnlyTreePreview('u1', 'notes.txt')],
      ['a1', 'assistant_message', 'read it'],
      ['u2', 'user_message', 'second prompt'],
    ]
    const held = earlierPrompts(
      remoteTranscriptHistory({
        workspace: windowedWorkspace(path, 2),
        sessionId: RAIL_SESSION_ID,
        loadEarlier: () => Promise.resolve(),
        loadThrough: () => Promise.resolve(),
      }),
    )

    const whileHeld = previewOf('message:u1', held, [promptRow('u2', 'second prompt')])
    const onceLoaded = previewOf('message:u1', [], [fileOnlyPromptRow('u1', 'notes.txt')])

    expect(whileHeld.label).toBe('notes.txt')
    expect(onceLoaded.label).toBe(whileHeld.label)
  })

  it('shows a prompt the Host still holds from the tree', () => {
    const earlier = earlierPrompts(historyFrom(8))
    const rows = [promptRow('u3', 'third prompt'), replyRow('a3', 'third answer')]

    expect(previewOf('message:u1', earlier, rows)).toEqual({
      label: 'first prompt',
      reply: 'after the wake',
    })
  })

  it('ends the newest earlier prompt’s turn in the loaded rows it runs on into', () => {
    // The window starts inside u2's turn: its last answer is a loaded row, not the tree's.
    const earlier = earlierPrompts(historyFrom(7))
    const rows = [replyRow('a2', 'second answer, in full'), promptRow('u3'), replyRow('a3')]

    expect(previewOf('message:u2', earlier, rows)).toEqual({
      label: 'second prompt',
      reply: 'second answer, in full',
    })
  })
})
