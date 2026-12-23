/**
 * "Open where it is kept" on the Memory page (Q53, ADR 0097): the Session Host reads the note and
 * decides whether its link opens. An `https:` link opens. A link with another scheme opens only
 * when the note's extension declares the scheme in `openUrlSchemes`, the SDK's rule does not
 * refuse it, and the person allowed that scheme for that extension once; until then the page asks.
 * The page names the note, never the link, so it can open nothing a provider did not give. The
 * window opens the link itself, after checking the scheme again.
 */
import type {
  MemoryNoteLinkDecision,
  MemoryNoteLinkRequest,
  MemoryNotesScope,
} from '@shared/types/memory-notes-page'
import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { noteLinkVerdict } from '../../domain/memory/note-link'
import { COMB_PROVIDER_KEY, noteProviderOf } from '../../domain/memory/note-provider-ids'
import { createLogger } from '../../logger'
import { MemoryProvider } from '../../ports/memory-provider'
import { MemoryProviderDirectory } from '../../ports/memory-providers'
import { SettingsService } from '../../services/settings-service'
import { NOTE_GONE_MESSAGE } from './notes-management-messages'

const logger = createLogger('memory')

export const NO_NOTE_LINK_MESSAGE = 'This note has no link to open.'
export const NOTE_LINK_REFUSED_MESSAGE =
  'OpenWaggle does not open this note’s link: its extension does not declare that kind of link.'
const NOTES_UNREADABLE_MESSAGE = 'The note could not be read, so its link was not opened.'
const ALLOW_NOT_SAVED_MESSAGE = 'Your answer could not be saved, so the link was not opened.'

type AllowedSchemes = Settings['extensionOpenUrlSchemesAllowed']

function refused(message: string) {
  return { kind: 'refused', message } satisfies MemoryNoteLinkDecision
}

/** The note's link as its provider gives it now, or why there is none to open. */
function currentLink(scope: MemoryNotesScope, noteId: string, providerKey: string) {
  return Effect.gen(function* () {
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider)) {
      return { kind: 'refused', message: NOTES_UNREADABLE_MESSAGE } as const
    }
    const listed = yield* provider.value
      .list({ scope, expiry: 'all', providerKey })
      .pipe(Effect.result)
    if (listed._tag === 'Failure') {
      return { kind: 'refused', message: NOTES_UNREADABLE_MESSAGE } as const
    }
    const note = listed.success.notes.find((candidate) => candidate.id === noteId)
    if (note === undefined) return { kind: 'refused', message: NOTE_GONE_MESSAGE } as const
    if (note.openUrl === undefined) {
      return { kind: 'refused', message: NO_NOTE_LINK_MESSAGE } as const
    }
    return { kind: 'link', url: note.openUrl } as const
  })
}

/** The extension that registered the provider, with the schemes its manifest declares. */
function extensionOf(providerKey: string) {
  return Effect.gen(function* () {
    const directory = yield* Effect.serviceOption(MemoryProviderDirectory)
    if (Option.isNone(directory)) return null
    const registered = yield* directory.value.registered()
    const provider = registered.find((candidate) => candidate.key === providerKey)
    if (provider?.extensionId === undefined) return null
    return {
      id: provider.extensionId,
      name: provider.extensionName ?? provider.extensionId,
      schemes: provider.openUrlSchemes ?? [],
    }
  })
}

/** Saves the person's Allow of `scheme` for the extension, keeping every other one. */
function saveAllowed(allowed: AllowedSchemes, extensionId: string, scheme: string) {
  return Effect.gen(function* () {
    const current = allowed[extensionId] ?? []
    if (current.includes(scheme)) return
    yield* (yield* SettingsService).update({
      extensionOpenUrlSchemesAllowed: { ...allowed, [extensionId]: [...current, scheme] },
    })
  })
}

/** Whether a declared, not refused scheme opens: allowed before, allowed now, or to be asked. */
function declaredLinkDecision(
  request: MemoryNoteLinkRequest,
  url: string,
  scheme: string,
  extension: { readonly id: string; readonly name: string },
) {
  return Effect.gen(function* () {
    const settings = yield* SettingsService
    const allowed = (yield* settings.get()).extensionOpenUrlSchemesAllowed
    if (allowed[extension.id]?.includes(scheme) === true) {
      return { kind: 'open', url } satisfies MemoryNoteLinkDecision
    }
    if (request.allowScheme !== true) {
      return {
        kind: 'needs-approval',
        extensionName: extension.name,
        scheme,
      } satisfies MemoryNoteLinkDecision
    }
    const saved = yield* saveAllowed(allowed, extension.id, scheme).pipe(Effect.result)
    if (saved._tag === 'Failure') {
      logger.warn('The Allow of a note link scheme could not be saved', {
        extensionId: extension.id,
        scheme,
        error: saved.failure.message,
      })
      return refused(ALLOW_NOT_SAVED_MESSAGE)
    }
    logger.info('A note link scheme was allowed', { extensionId: extension.id, scheme })
    return { kind: 'open', url, allowed: true } satisfies MemoryNoteLinkDecision
  })
}

/** The Host's decision on a note's link: open it, ask the person once, or say why not. */
export function resolveMemoryNoteLink(request: MemoryNoteLinkRequest) {
  return Effect.gen(function* () {
    const providerKey = noteProviderOf(request.noteId)?.providerKey
    if (providerKey === undefined) return refused(NO_NOTE_LINK_MESSAGE)
    const link = yield* currentLink(request.scope, request.noteId, providerKey)
    if (link.kind === 'refused') return refused(link.message)
    const extension = providerKey === COMB_PROVIDER_KEY ? null : yield* extensionOf(providerKey)
    const verdict = noteLinkVerdict(link.url, extension?.schemes ?? [])
    if (verdict.kind === 'web') {
      return { kind: 'open', url: link.url } satisfies MemoryNoteLinkDecision
    }
    if (verdict.kind === 'refused' || extension === null) {
      logger.warn('A note link was not opened', {
        providerKey,
        scheme: verdict.kind === 'refused' ? (verdict.scheme ?? 'not a URL') : verdict.scheme,
        reason: verdict.kind === 'refused' ? verdict.reason : 'no extension registered it',
      })
      return refused(NOTE_LINK_REFUSED_MESSAGE)
    }
    return yield* declaredLinkDecision(request, link.url, verdict.scheme, extension)
  })
}
