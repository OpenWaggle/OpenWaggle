/**
 * "Open where it is kept" on the Memory page (Q53, ADR 0097): the Session Host reads the note and
 * decides whether its link opens. An `https:` link opens. A link with another scheme opens only
 * when the scheme is on the SDK's allow list, the note's extension declares it in
 * `openUrlSchemes`, and the person allowed that scheme for that extension once; until then the
 * page asks. The question carries a one-time token (`note-link-approvals.ts`), and an Allow saves
 * only with it, for the same note, extension and scheme the note's link still has. The page names
 * the note, never the link, so it can open nothing a provider did not give. The window opens the
 * link's normalised form itself, after checking it again.
 *
 * Only this module writes `extensionOpenUrlSchemesAllowed`: an Allow, Take back of one scheme, and
 * forgetting a removed package. A settings update from the renderer cannot. Allows are kept per
 * package, by scope and ID (`noteLinkAllowKey`).
 *
 * Trust boundary: the token proves the Host asked about this note, extension and scheme, and that
 * the link still has them; it does not prove a person clicked Allow. Code running in the app's own
 * renderer document holds all of `window.api` and is trusted like the app. Extension frames
 * (opaque origin), inline visualizations and MCP Apps (their own custom-protocol origins) never
 * reach `window.api`, so they cannot ask or answer.
 */
import type {
  MemoryNoteLinkDecision,
  MemoryNoteLinkRequest,
  MemoryNoteLinkRevokeRequest,
  MemoryNotesScope,
} from '@shared/types/memory-notes-page'
import type { Settings } from '@shared/types/settings'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Semaphore from 'effect/Semaphore'
import { noteLinkAllowKey } from '@shared/domain/note-link-allow-key'
import type { ExtensionInstallScope } from '@shared/types/extension-install'
import { noteLinkVerdict } from '../../domain/memory/note-link'
import { COMB_PROVIDER_KEY, noteProviderOf } from '../../domain/memory/note-provider-ids'
import { createLogger } from '../../logger'
import { MemoryProvider } from '../../ports/memory-provider'
import { MemoryProviderDirectory } from '../../ports/memory-providers'
import { SettingsService } from '../../services/settings-service'
import { createNoteLinkApprovals, type NoteLinkApprovals } from './note-link-approvals'
import { NOTE_GONE_MESSAGE } from './notes-management-messages'

const logger = createLogger('memory')

export const NO_NOTE_LINK_MESSAGE = 'This note has no link to open.'
export const NOTE_LINK_REFUSED_MESSAGE =
  'OpenWaggle does not open this note’s link: its extension does not declare that kind of link.'
const NOTES_UNREADABLE_MESSAGE = 'The note could not be read, so its link was not opened.'
const ALLOW_NOT_SAVED_MESSAGE = 'Your answer could not be saved, so the link was not opened.'

type AllowedSchemes = Settings['extensionOpenUrlSchemesAllowed']

/** The Host's open questions; one per process, so a restart asks again. */
const hostApprovals = createNoteLinkApprovals()

/**
 * One writer of `extensionOpenUrlSchemesAllowed` at a time. An Allow, a Take back and the forget of
 * a removed package each read the whole map, change one key and write the map back, so two at once
 * would lose one of them; each reads the map again once it holds the permit.
 */
const allowsWriter = Semaphore.makeUnsafe(1)

/** Applies `change` to the saved Allows; null leaves them as they are. True when it wrote. */
function updateAllowed(change: (allowed: AllowedSchemes) => AllowedSchemes | null) {
  return allowsWriter.withPermits(1)(
    Effect.gen(function* () {
      const settings = yield* SettingsService
      const next = change((yield* settings.get()).extensionOpenUrlSchemesAllowed)
      if (next === null) return false
      yield* settings.update({ extensionOpenUrlSchemesAllowed: next })
      return true
    }),
  )
}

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

/** The scope of the package that registered a provider: a project's when it names one. */
function scopeOf(projectPath: string | undefined) {
  const scope: ExtensionInstallScope =
    projectPath === undefined ? { kind: 'global' } : { kind: 'project', projectPath }
  return scope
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
      allowKey: noteLinkAllowKey(provider.extensionId, scopeOf(provider.projectPath)),
      schemes: provider.openUrlSchemes ?? [],
    }
  })
}

/** Saves the person's Allow of `scheme` for the package, keeping every other one. */
function saveAllowed(allowKey: string, scheme: string) {
  return updateAllowed((allowed) => {
    const current = allowed[allowKey] ?? []
    return current.includes(scheme) ? null : { ...allowed, [allowKey]: [...current, scheme] }
  })
}

interface DeclaredLink {
  readonly noteId: string
  readonly href: string
  readonly scheme: string
  readonly extension: { readonly id: string; readonly name: string; readonly allowKey: string }
}

/** The question for a declared scheme the person has not allowed, with a fresh one-time token. */
function askForApproval(link: DeclaredLink, approvals: NoteLinkApprovals) {
  return Effect.map(Clock.currentTimeMillis, (now) => {
    const approvalToken = approvals.mint(
      { noteId: link.noteId, allowKey: link.extension.allowKey, scheme: link.scheme },
      now,
    )
    return {
      kind: 'needs-approval',
      extensionId: link.extension.id,
      extensionName: link.extension.name,
      scheme: link.scheme,
      approvalToken,
    } satisfies MemoryNoteLinkDecision
  })
}

/**
 * Whether a declared scheme opens: allowed before, allowed now with the token of the question the
 * person answered, or to be asked. A token for another note, extension or scheme, a spent or an
 * expired one, saves nothing and asks again.
 */
function declaredLinkDecision(
  approvalToken: string | undefined,
  link: DeclaredLink,
  approvals: NoteLinkApprovals,
) {
  return Effect.gen(function* () {
    const settings = yield* SettingsService
    const allowed = (yield* settings.get()).extensionOpenUrlSchemesAllowed
    if (allowed[link.extension.allowKey]?.includes(link.scheme) === true) {
      return { kind: 'open', url: link.href } satisfies MemoryNoteLinkDecision
    }
    if (approvalToken === undefined) return yield* askForApproval(link, approvals)
    const now = yield* Clock.currentTimeMillis
    const subject = { noteId: link.noteId, allowKey: link.extension.allowKey, scheme: link.scheme }
    if (!approvals.redeem(approvalToken, subject, now)) {
      logger.warn('An Allow did not match the question it answered; nothing was saved', {
        extensionId: link.extension.id,
        scheme: link.scheme,
      })
      return yield* askForApproval(link, approvals)
    }
    const saved = yield* saveAllowed(link.extension.allowKey, link.scheme).pipe(Effect.result)
    if (saved._tag === 'Failure') {
      logger.warn('The Allow of a note link scheme could not be saved', {
        extensionId: link.extension.id,
        scheme: link.scheme,
        error: saved.failure.message,
      })
      return refused(ALLOW_NOT_SAVED_MESSAGE)
    }
    logger.info('A note link scheme was allowed', {
      extensionId: link.extension.id,
      scheme: link.scheme,
    })
    return { kind: 'open', url: link.href, allowed: true } satisfies MemoryNoteLinkDecision
  })
}

/** The Host's decision on a note's link: open it, ask the person once, or say why not. */
export function resolveMemoryNoteLink(
  request: MemoryNoteLinkRequest,
  approvals: NoteLinkApprovals = hostApprovals,
) {
  return Effect.gen(function* () {
    const providerKey = noteProviderOf(request.noteId)?.providerKey
    if (providerKey === undefined) return refused(NO_NOTE_LINK_MESSAGE)
    const link = yield* currentLink(request.scope, request.noteId, providerKey)
    if (link.kind === 'refused') return refused(link.message)
    const extension = providerKey === COMB_PROVIDER_KEY ? null : yield* extensionOf(providerKey)
    const verdict = noteLinkVerdict(link.url, extension?.schemes ?? [])
    if (verdict.kind === 'web') {
      return { kind: 'open', url: verdict.href } satisfies MemoryNoteLinkDecision
    }
    if (verdict.kind === 'refused' || extension === null) {
      logger.warn('A note link was not opened', {
        providerKey,
        scheme: verdict.kind === 'refused' ? (verdict.scheme ?? 'not a URL') : verdict.scheme,
        reason: verdict.kind === 'refused' ? verdict.reason : 'no extension registered it',
      })
      return refused(NOTE_LINK_REFUSED_MESSAGE)
    }
    return yield* declaredLinkDecision(
      request.approvalToken,
      { noteId: request.noteId, href: verdict.href, scheme: verdict.scheme, extension },
      approvals,
    )
  })
}

/** The allowed schemes without the package's `scheme`, or without the package at all. */
function withoutAllowed(allowed: AllowedSchemes, allowKey: string, scheme: string | null) {
  const kept = scheme === null ? [] : (allowed[allowKey] ?? []).filter((s) => s !== scheme)
  const { [allowKey]: _removed, ...others } = allowed
  const next: AllowedSchemes = kept.length === 0 ? others : { ...others, [allowKey]: kept }
  return next
}

/** Removes `scheme` (or every scheme) from the package's Allows, when it has any. */
function forgetAllowed(allowKey: string, scheme: string | null) {
  return updateAllowed((allowed) => {
    const current = allowed[allowKey]
    if (current === undefined || (scheme !== null && !current.includes(scheme))) return null
    return withoutAllowed(allowed, allowKey, scheme)
  })
}

/** Take back in Settings > Extensions: the next link of that scheme from that package asks again. */
export function revokeMemoryNoteLinkScheme(request: MemoryNoteLinkRevokeRequest) {
  return Effect.gen(function* () {
    const allowKey = noteLinkAllowKey(request.extensionId, request.scope)
    const removed = yield* forgetAllowed(allowKey, request.scheme)
    if (removed) {
      logger.info('A note link scheme was taken back', {
        extensionId: request.extensionId,
        scope: request.scope.kind,
        scheme: request.scheme,
      })
    }
    return { kind: removed ? 'revoked' : 'unchanged' } as const
  })
}

/**
 * Uninstalling or removing a package forgets its Allows, so a reinstall asks again. A package of
 * the same ID in the other scope keeps its own. A failure is logged and never fails the removal; a
 * Host with no Settings has nothing to forget.
 */
export function forgetExtensionNoteLinkAllows(extensionId: string, scope: ExtensionInstallScope) {
  return Effect.gen(function* () {
    const settings = yield* Effect.serviceOption(SettingsService)
    if (Option.isNone(settings)) return
    const forgotten = yield* forgetAllowed(noteLinkAllowKey(extensionId, scope), null).pipe(
      Effect.provideService(SettingsService, settings.value),
      Effect.result,
    )
    if (forgotten._tag === 'Failure') {
      logger.warn('The note link Allows of a removed extension could not be forgotten', {
        extensionId,
        scope: scope.kind,
        error: forgotten.failure.message,
      })
    }
  })
}
