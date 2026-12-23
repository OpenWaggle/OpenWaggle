import { describe, expect, it } from 'vitest'
import {
  forgetExtensionNoteLinkAllows,
  NO_NOTE_LINK_MESSAGE,
  NOTE_LINK_REFUSED_MESSAGE,
  revokeMemoryNoteLinkScheme,
} from '../note-links'
import {
  EXTENSION_ID,
  extensionNote,
  GLOBAL_KEY,
  harness,
  OBSIDIAN_URL,
  PROVIDER_KEY,
} from './note-links.test-support'

describe('the Host decides whether a note’s link opens (Q53)', () => {
  it('opens an https link without asking, reading the note from its own provider', async () => {
    const note = extensionNote('web', 'https://vault.example/a')
    const host = harness({ notes: [note] })

    await expect(host.resolve({ noteId: note.id })).resolves.toEqual({
      kind: 'open',
      url: 'https://vault.example/a',
    })
    expect(host.listed).toEqual([
      { scope: { kind: 'personal' }, expiry: 'all', providerKey: PROVIDER_KEY },
    ])
  })

  it('asks once before a declared scheme opens, and opens nothing until the person allows it', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: ['obsidian'] })

    await expect(host.resolve({ noteId: note.id })).resolves.toEqual({
      kind: 'needs-approval',
      extensionId: EXTENSION_ID,
      extensionName: 'Memory Notebook',
      scheme: 'obsidian',
      approvalToken: expect.any(String),
    })
    expect(host.allowed()).toEqual({})
  })

  it('saves Allow by package (scope and ID) and scheme, then opens without asking again', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({
      notes: [note],
      schemes: ['obsidian'],
      allowed: { 'global:other': ['zotero'] },
    })
    const approvalToken = await host.allow(note.id)

    await expect(host.resolve({ noteId: note.id, approvalToken })).resolves.toEqual({
      kind: 'open',
      url: OBSIDIAN_URL,
      allowed: true,
    })
    expect(host.allowed()).toEqual({ 'global:other': ['zotero'], [GLOBAL_KEY]: ['obsidian'] })
    await expect(host.resolve({ noteId: note.id })).resolves.toEqual({
      kind: 'open',
      url: OBSIDIAN_URL,
    })
  })

  it('opens nothing when the Allow cannot be saved', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: ['obsidian'], failSave: true })
    const approvalToken = await host.allow(note.id)

    await expect(host.resolve({ noteId: note.id, approvalToken })).resolves.toMatchObject({
      kind: 'refused',
    })
  })

  it('saves nothing for an Allow without a token the Host minted, and asks again', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: ['obsidian'] })

    await expect(host.resolve({ noteId: note.id, approvalToken: 'forged' })).resolves.toMatchObject(
      { kind: 'needs-approval', scheme: 'obsidian' },
    )
    expect(host.allowed()).toEqual({})
  })

  it('spends a token once: a second Allow with it asks again', async () => {
    const first = extensionNote('team', OBSIDIAN_URL)
    const second = extensionNote('other', 'obsidian://open?vault=Handbook&file=Other')
    const host = harness({ notes: [first, second], schemes: ['obsidian'] })
    const approvalToken = await host.allow(second.id)

    // A token for another note is refused, and spent.
    await expect(host.resolve({ noteId: first.id, approvalToken })).resolves.toMatchObject({
      kind: 'needs-approval',
    })
    await expect(host.resolve({ noteId: second.id, approvalToken })).resolves.toMatchObject({
      kind: 'needs-approval',
    })
    expect(host.allowed()).toEqual({})
  })

  // Review P1: the Allow must save only what the person was shown.
  it('saves nothing when the provider changed the note’s link between the question and Allow', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: ['obsidian', 'zotero'] })
    const approvalToken = await host.allow(note.id)
    host.relink([extensionNote('team', 'zotero://select/items/1')])

    await expect(host.resolve({ noteId: note.id, approvalToken })).resolves.toMatchObject({
      kind: 'needs-approval',
      scheme: 'zotero',
    })
    expect(host.allowed()).toEqual({})
  })

  // Review round 3: the Allow covers the scheme, so a new link of the same kind still opens.
  it('opens the note’s new link when the provider relinked it with the same scheme', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: ['obsidian'] })
    const approvalToken = await host.allow(note.id)
    const relinked = 'obsidian://open?vault=Handbook&file=Moved'
    host.relink([extensionNote('team', relinked)])

    await expect(host.resolve({ noteId: note.id, approvalToken })).resolves.toEqual({
      kind: 'open',
      url: relinked,
      allowed: true,
    })
    expect(host.allowed()).toEqual({ [GLOBAL_KEY]: ['obsidian'] })
  })

  it('opens the link as `new URL` normalises it', async () => {
    const note = extensionNote('web', 'HTTPS://Vault.Example/a')
    const host = harness({ notes: [note] })

    await expect(host.resolve({ noteId: note.id })).resolves.toEqual({
      kind: 'open',
      url: 'https://vault.example/a',
    })
  })

  it('takes back one scheme of one extension, and forgets an uninstalled one', async () => {
    const host = harness({
      notes: [],
      allowed: { [GLOBAL_KEY]: ['obsidian', 'zotero'], 'global:other': ['logseq'] },
    })

    await expect(
      host.run(
        revokeMemoryNoteLinkScheme({
          extensionId: EXTENSION_ID,
          scope: { kind: 'global' },
          scheme: 'obsidian',
        }),
      ),
    ).resolves.toEqual({ kind: 'revoked' })
    expect(host.allowed()).toEqual({ [GLOBAL_KEY]: ['zotero'], 'global:other': ['logseq'] })
    await expect(
      host.run(
        revokeMemoryNoteLinkScheme({
          extensionId: EXTENSION_ID,
          scope: { kind: 'global' },
          scheme: 'obsidian',
        }),
      ),
    ).resolves.toEqual({ kind: 'unchanged' })

    await host.run(forgetExtensionNoteLinkAllows(EXTENSION_ID, { kind: 'global' }))
    expect(host.allowed()).toEqual({ 'global:other': ['logseq'] })
  })

  it('refuses a scheme the manifest no longer declares, even one the person allowed before', async () => {
    const note = extensionNote('team', OBSIDIAN_URL)
    const host = harness({ notes: [note], schemes: [], allowed: { [GLOBAL_KEY]: ['obsidian'] } })

    await expect(host.resolve({ noteId: note.id, approvalToken: 'any' })).resolves.toEqual({
      kind: 'refused',
      message: NOTE_LINK_REFUSED_MESSAGE,
    })
    expect(host.allowed()).toEqual({ [GLOBAL_KEY]: ['obsidian'] })
  })

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,hi',
    'http://vault.example',
    // Declared and allowed, but no longer on the SDK's allow list.
    'craft://open?id=1',
  ])('refuses %s even when declared, allowed and asked to allow', async (url) => {
    const scheme = url.slice(0, url.indexOf(':'))
    const note = extensionNote('bad', url)
    const host = harness({
      notes: [note],
      schemes: [scheme],
      allowed: { [GLOBAL_KEY]: [scheme] },
    })

    await expect(host.resolve({ noteId: note.id, approvalToken: 'any' })).resolves.toEqual({
      kind: 'refused',
      message: NOTE_LINK_REFUSED_MESSAGE,
    })
  })

  it('opens only the link the provider gives the note, and says when there is none', async () => {
    const withoutLink = extensionNote('plain')
    const host = harness({ notes: [withoutLink], schemes: ['obsidian'] })

    await expect(host.resolve({ noteId: withoutLink.id })).resolves.toEqual({
      kind: 'refused',
      message: NO_NOTE_LINK_MESSAGE,
    })
    await expect(host.resolve({ noteId: `${PROVIDER_KEY}:gone` })).resolves.toMatchObject({
      kind: 'refused',
    })
    await expect(host.resolve({ noteId: 'not a note id' })).resolves.toEqual({
      kind: 'refused',
      message: NO_NOTE_LINK_MESSAGE,
    })
  })
})
