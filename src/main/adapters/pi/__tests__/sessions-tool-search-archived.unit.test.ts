import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import type { SessionCapability } from '@shared/types/session-capability'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { buildSessionsToolPayload, createSessionsToolExtension } from '../sessions-tool-extension'
import { hiveHelpText } from './hive-help.test-utils'

const source = { sessionId: 'session-queen', runId: 'run-current', workingDirectory: '/project' }
const chatSource = { ...source, workingDirectory: '/chats/chat-a', chat: true }

async function registeredHiveTool(sessionCapabilities?: readonly SessionCapability[]) {
  const registerTool = vi.fn()
  createSessionsToolExtension({
    ...source,
    ...(sessionCapabilities ? { sessionCapabilities } : {}),
  })(fromPartial<ExtensionAPI>({ registerTool }))
  return registerTool.mock.calls[0]?.[0]
}

function searchQuery(payload: ReturnType<typeof buildSessionsToolPayload>) {
  if (payload.contract !== 'session-query-v2') throw new Error('Not a Session query.')
  return payload.request.query
}

// Stage 0 of #622 found hive search too narrow to stand in for history: a Chat searched only its
// own folder, archived Sessions (77% of them) and transcripts were left out unless asked for, and
// the options were only in help (decision 1, amended after stage 0).
describe('Hive tool search works as history', () => {
  it('searches archived Sessions and full transcripts by default', () => {
    expect(
      searchQuery(buildSessionsToolPayload({ action: 'search', query: 'queen' }, source)),
    ).toMatchObject({
      operation: 'search',
      searchScope: 'full-transcript',
      includeArchived: true,
      workingPath: '/project',
    })
  })

  it('leaves archived Sessions and transcripts out only when told to', () => {
    const query = searchQuery(
      buildSessionsToolPayload(
        { action: 'search', query: 'queen', includeArchived: false, fullTranscript: false },
        source,
      ),
    )
    expect(query).not.toHaveProperty('includeArchived')
    expect(query).not.toHaveProperty('searchScope')
  })

  it('does not search transcripts for a Session that cannot read them', () => {
    const query = searchQuery(
      buildSessionsToolPayload(
        { action: 'search', query: 'queen' },
        { ...source, sessionCapabilities: ['sessions:discover'] },
      ),
    )
    expect(query).not.toHaveProperty('searchScope')
    expect(query).toMatchObject({ includeArchived: true })
  })

  it('searches every Chat from a Chat, its own folder with current, and everything with all', () => {
    const chats = searchQuery(
      buildSessionsToolPayload({ action: 'search', query: 'x' }, chatSource),
    )
    expect(chats).toMatchObject({ chats: true })
    expect(chats).not.toHaveProperty('workingPath')
    expect(
      searchQuery(
        buildSessionsToolPayload(
          { action: 'search', query: 'x', catalogScope: 'current' },
          chatSource,
        ),
      ),
    ).toMatchObject({ workingPath: '/chats/chat-a' })
    const all = searchQuery(
      buildSessionsToolPayload({ action: 'search', query: 'x', catalogScope: 'all' }, chatSource),
    )
    expect(all).not.toHaveProperty('chats')
    expect(all).not.toHaveProperty('workingPath')
  })

  it('keeps list on the current folder and without archived Sessions in a Chat', () => {
    const payload = buildSessionsToolPayload({ action: 'list' }, chatSource)
    expect(payload).toMatchObject({
      request: { query: { operation: 'list', workingPath: '/chats/chat-a', archived: false } },
    })
  })

  it('names the defaults in the search schema and its help rules', async () => {
    const help = JSON.parse(await hiveHelpText(await registeredHiveTool(), 'search'))
    expect(Object.keys(help.parameters.properties)).toEqual(
      expect.arrayContaining(['includeArchived', 'fullTranscript', 'catalogScope']),
    )
    const rules = help.rules.join('\n')
    expect(rules).toMatch(
      /includes archived Sessions, marked archived: true, unless includeArchived is false/,
    )
    expect(rules).toMatch(/searches full transcripts unless fullTranscript is false/)
    expect(rules).toMatch(/search from a Chat looks at every Chat/)
    expect(rules).toMatch(/A later page's cursor needs the same options/)
  })

  it('tells a discover-only grant nothing about transcripts', async () => {
    const tool = await registeredHiveTool(['sessions:discover'])
    const rules = JSON.parse(await hiveHelpText(tool, 'search')).rules.join('\n')
    expect(rules).toMatch(/includes archived Sessions/)
    expect(rules).not.toContain('fullTranscript')
    expect(tool.promptGuidelines.join('\n')).not.toMatch(/transcript/)
  })

  it('puts the search options in the rules the model always sees', async () => {
    const guidelines: string = (await registeredHiveTool()).promptGuidelines.join('\n')
    expect(guidelines).toMatch(
      /search finds past Sessions by words, archived ones and full transcripts included \(every Chat from a Chat, else your project; catalogScope all for both\)/,
    )
    expect(guidelines).toMatch(/snippet and transcriptMatch of its best message/)
  })
})
