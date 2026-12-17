import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { DEFAULT_MEMORY_VAULT_SETTINGS } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
  withSearchResultScrubbing,
  withSecretScrubbing,
} from '../../../application/memory/secret-scrubbing-memory-provider'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { lazyVaultOperations } from '../../memory/memory-vault'
import { createVaultMemoryProvider } from '../../memory/vault-memory-provider'
import { conversationOf, createHarness, memorySection } from './memory-extension.test-support'

/* Joined at run time so secret scanners never see a whole fake secret in the source. */
const API_KEY = ['sk-', 'proj-', 'A1b2C3d4E5f6G7h8I9j0'].join('')

/** A vault with the user's pages, behind the Vault provider as the Host composes it. */
async function vaultHarness() {
  const root = await temporaryTestDirectory('memory-vault-')
  const vault = path.join(root, 'Vault')
  await mkdir(path.join(vault, 'Areas'), { recursive: true })
  await writeFile(
    path.join(vault, 'About me.md'),
    '---\nopenwaggle: always\ntags: [me]\n---\nI live in Lisbon.\nI answer email in the morning.\n',
  )
  await writeFile(
    path.join(vault, 'Areas', 'Finance.md'),
    `# Finance\n\nBank: Millennium.\n\n## Taxes\n\nThe 2026 tax spreadsheet is in Documents/Finance. Key ${API_KEY}.\n`,
  )
  // The provider as the Host composes it: its code loaded, and its index opened, on first use.
  const opened = lazyVaultOperations({ folder: path.join(root, 'data') })
  onTestFinished(() => opened.close())
  const provider = withSecretScrubbing(
    withSearchResultScrubbing(
      createVaultMemoryProvider({
        settings: () => Effect.succeed({ ...DEFAULT_MEMORY_VAULT_SETTINGS, folder: vault }),
        operations: opened.operations,
      }),
    ),
  )
  return { vault, harness: await createHarness({ provider }) }
}

function toolResultsOf(messages: readonly string[]) {
  return messages.filter((message) => message.includes('"role":"toolResult"'))
}

describe('Memory over an Obsidian vault in a Pi Chat Run (#622 decision 24)', () => {
  it("opens with the pages marked always in full, finds the user's pages by passage, and saves its own page", async () => {
    const { vault, harness } = await vaultHarness()
    try {
      await harness.run('chat-a', 'Where is my tax spreadsheet? And remember I prefer tea.', [
        fauxAssistantMessage(fauxToolCall('search_notes', { query: 'tax spreadsheet' })),
        fauxAssistantMessage(fauxToolCall('save_note', { text: 'Prefers tea.' })),
        fauxAssistantMessage('In Documents/Finance. Noted the tea.'),
      ])

      const opening = memorySection(harness.requests[0])
      expect(opening).toMatch(
        /- \[p_\w+\] About me \(the user's own page, read-only\):\n {2}I live in Lisbon\.\n {2}I answer email/,
      )
      const [searched, saved] = toolResultsOf(conversationOf(harness.requests[2]))
      expect(searched).toContain('Finance (on demand; the user')
      expect(searched).toContain(
        'The 2026 tax spreadsheet is in Documents/Finance. Key [REDACTED_API_KEY].',
      )
      expect(searched).not.toContain(API_KEY)
      expect(saved).toContain('Saved')
      expect(await readdir(path.join(vault, 'OpenWaggle'))).toEqual(['Prefers tea.md'])
    } finally {
      await harness.dispose()
    }
  })

  it("refuses to change the user's page, telling the agent to keep its own note instead", async () => {
    const { vault, harness } = await vaultHarness()
    try {
      const memory = await harness.prepare('chat-a')
      const pageId = memory.opening.kind === 'loaded' ? memory.opening.notes[0]?.noteId : undefined
      if (!pageId) throw new Error('Expected the pinned page in the opening')

      await harness.runWith(
        'chat-a',
        'I moved to Porto.',
        [
          fauxAssistantMessage(
            fauxToolCall('save_note', { text: 'Lives in Porto.', replaces: [pageId] }),
          ),
          fauxAssistantMessage('Your page still says Lisbon.'),
        ],
        memory,
      )

      const [refused] = toolResultsOf(conversationOf(harness.requests[1]))
      expect(refused).toContain('is a page the user wrote')
      expect(refused).toContain('save your own note without')
      expect(await readFile(path.join(vault, 'About me.md'), 'utf8')).toContain('I live in Lisbon.')
      expect(await readdir(vault)).not.toContain('OpenWaggle')
    } finally {
      await harness.dispose()
    }
  })
})
