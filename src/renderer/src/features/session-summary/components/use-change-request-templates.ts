import type { ChangeRequestTemplate, SourceControlProviderId } from '@shared/types/git'
import {
  buildHostedChangeRequestUrl,
  repositoryUrlFromChangeRequestUrl,
} from '@shared/utils/change-request-browser-url'
import { useState } from 'react'
import { changeRequestPreflightPayload } from './change-request-composer-model'
import type { ChangeRequestComposerProps } from './use-change-request-composer-controller'

/** Past this an address risks being refused by the host or the browser, so the text is left out. */
const MAX_BROWSER_URL_CHARS = 8_000
const EMPTY_TEMPLATES: readonly ChangeRequestTemplate[] = []

/** The template a blank description starts from: the only one, or the one marked default. */
function defaultTemplateOf(templates: readonly ChangeRequestTemplate[]) {
  const [only] = templates
  return templates.length === 1
    ? (only ?? null)
    : (templates.find((item) => item.isDefault) ?? null)
}

export function resolveTemplateBrowserUrl(input: {
  readonly baseBrowserUrl: string | null
  readonly providerId: SourceControlProviderId | null | undefined
  readonly props: ChangeRequestComposerProps
  readonly title: string
  readonly description: string
  readonly branchName: string
  readonly commitAndPush: boolean
  readonly createFeatureBranch: boolean
}) {
  const { baseBrowserUrl, providerId } = input
  if (input.description.trim().length === 0 || !baseBrowserUrl || !providerId) {
    return baseBrowserUrl
  }
  const repositoryUrl = repositoryUrlFromChangeRequestUrl(providerId, baseBrowserUrl)
  if (!repositoryUrl) return baseBrowserUrl
  const url = buildHostedChangeRequestUrl(
    providerId,
    repositoryUrl,
    changeRequestPreflightPayload({
      ...input.props,
      title: input.title,
      description: input.description,
      branchName: input.branchName,
      commitAndPush: input.commitAndPush,
      createFeatureBranch: input.createFeatureBranch,
      draft: false,
    }),
    false,
  )
  return url !== null && url.length > MAX_BROWSER_URL_CHARS ? baseBrowserUrl : url
}

/** What the replace prompt names: the chosen template, or a blank description. */
function pendingLabel(templates: readonly ChangeRequestTemplate[], pending: string | null) {
  if (pending === null) return null
  const name = templates.find((item) => item.path === pending)?.name
  return name === undefined ? 'a blank description' : `"${name}"`
}

interface KnownTemplates {
  readonly scope: string
  readonly templates: readonly ChangeRequestTemplate[] | undefined
}

/**
 * The templates of the latest answer, held while a re-check (`checking`) carries none, and only
 * for the scope (Session, working path, provider) that answered: another repository's templates
 * are never shown or prefilled for this one.
 */
function useLastKnownTemplates(
  templates: readonly ChangeRequestTemplate[] | undefined,
  status: 'checking' | 'ready' | 'blocked',
  scope: string,
) {
  const [known, setKnown] = useState<KnownTemplates>({ scope, templates })
  if (status !== 'checking' && (known.scope !== scope || known.templates !== templates)) {
    setKnown({ scope, templates })
  }
  const held = known.scope === scope ? known.templates : undefined
  return (status === 'checking' ? held : templates) ?? EMPTY_TEMPLATES
}

interface UseChangeRequestTemplatesInput {
  readonly templates: readonly ChangeRequestTemplate[] | undefined
  /** The preflight's status: `checking` carries no templates, so the last answer stays. */
  readonly status: 'checking' | 'ready' | 'blocked'
  /** What the answer is for (Session, working path, provider); held templates never cross it. */
  readonly scope: string
  readonly locked: boolean
  readonly onMutate: () => void
}

interface UserTemplateState {
  readonly scope: string
  readonly edited: string | null
  readonly choice: string | null
  readonly pending: string | null
}

/**
 * Template prefill, the menu's choice, and the confirmation before a choice replaces typed text.
 * `choice` is null until the user picks (or types), and then the default template applies; `''`
 * is None (blank). `edited` is the user's own text, which a template never overwrites unasked.
 * Choice, text and prompt belong to one scope: a new Session, working path or provider starts
 * from its own default template, with nothing carried over.
 */
export function useChangeRequestTemplates(input: UseChangeRequestTemplatesInput) {
  const [stored, setStored] = useState<UserTemplateState>({
    scope: input.scope,
    edited: null,
    choice: null,
    pending: null,
  })
  const user =
    stored.scope === input.scope
      ? stored
      : { scope: input.scope, edited: null, choice: null, pending: null }
  if (user !== stored) setStored(user)
  const { edited, choice, pending } = user
  const templates = useLastKnownTemplates(input.templates, input.status, input.scope)
  const active =
    choice === null
      ? defaultTemplateOf(templates)
      : (templates.find((item) => item.path === choice) ?? null)
  const selectedTemplatePath = choice ?? active?.path ?? ''
  const hasManualEdits = edited !== null && edited.trim() !== '' && edited !== active?.body

  function apply(path: string | null, text: string | null) {
    input.onMutate()
    setStored({ ...user, pending: null, choice: path, edited: text })
  }

  return {
    description: edited ?? active?.body ?? '',
    setDescription: (value: string) => {
      if (!input.locked) apply(selectedTemplatePath, value)
    },
    /** The picker's part of the Fields model: the menu, its choice and the replace prompt. */
    picker: {
      templates,
      selectedTemplatePath,
      pendingTemplateReplaceLabel: pendingLabel(templates, pending),
      onSelectTemplate: (path: string) => {
        if (input.locked || path === selectedTemplatePath) return
        if (hasManualEdits) setStored({ ...user, pending: path })
        else apply(path, null)
      },
      onConfirmTemplateReplace: () => {
        if (!input.locked && pending !== null) apply(pending, null)
      },
      onCancelTemplateReplace: () => setStored({ ...user, pending: null }),
    },
  }
}
