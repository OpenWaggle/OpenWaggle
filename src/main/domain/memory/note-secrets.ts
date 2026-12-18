/**
 * Secrets are scrubbed from notes and from search words before they reach a Memory provider
 * (#622 decision 6). The rules are OpenWaggle's shared secret redaction (`@shared/utils/redact`)
 * plus formats that matter for text a person dictates: more provider token prefixes, JWTs,
 * credentials inside a URL, and long random tokens with no label at all. A scrubbed secret is
 * replaced by a marker such as `[REDACTED_API_KEY]`, so scrubbing twice changes nothing.
 *
 * Best effort: an unlabelled password in prose ("the Wi-Fi password is hunter2") or a lower-case
 * hex token is not recognised. The `save_note` description also tells the agent not to save
 * secrets.
 */
import type { NoteSecretKind } from '@shared/types/memory'
import {
  redactSecrets,
  SECRET_REDACTION_RULES,
  type SecretRedactionRule,
} from '@shared/utils/redact'

export type { NoteSecretKind }

/**
 * The shared rules, with formats they do not know run before them, so a JWT or a Slack token is
 * named as such and not as a bearer token or a labelled credential.
 */
const NOTE_SECRET_RULES = [
  {
    // `https://user:password@host`: the user name stays, the password goes.
    kind: 'url-credentials',
    pattern: /\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+):[^/\s@]+@/giu,
    replacement: '$1:[REDACTED]@',
  },
  {
    kind: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/gu,
    replacement: '[REDACTED_JWT]',
  },
  {
    kind: 'slack-token',
    pattern: /\bxox[abposre]-[A-Za-z0-9-]{10,}/gu,
    replacement: '[REDACTED_SLACK_TOKEN]',
  },
  {
    // GitHub OAuth, user, server and refresh tokens; `ghp_` and `github_pat_` are shared rules.
    kind: 'github-token',
    pattern: /\bgh[osur]_[A-Za-z0-9]{20,}/gu,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  {
    kind: 'api-key',
    // GitLab, Stripe secret and restricted keys, npm, Hugging Face.
    pattern:
      /\b(?:glpat-[A-Za-z0-9_-]{20,}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|npm_[A-Za-z0-9]{36,}|hf_[A-Za-z0-9]{30,})/gu,
    replacement: '[REDACTED_API_KEY]',
  },
  ...SECRET_REDACTION_RULES,
  {
    // A private key cut off before its END line: everything from BEGIN on.
    kind: 'private-key',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/gu,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
] as const satisfies readonly SecretRedactionRule<NoteSecretKind>[]

const RANDOM_TOKEN_KIND = 'random-token' satisfies NoteSecretKind

/** How a kind reads in a sentence the agent passes on; never the value. */
const SECRET_KIND_LABELS = {
  'url-credentials': 'a password in a web address',
  jwt: 'a JSON web token',
  'slack-token': 'a Slack token',
  'github-token': 'a GitHub token',
  'api-key': 'an API key',
  'private-key': 'a private key',
  'bearer-token': 'a bearer token',
  'basic-credentials': 'a user name and password',
  'access-key': 'an AWS access key',
  'labelled-credential': 'a password or other credential',
  'random-token': 'a long random token',
} as const satisfies Record<NoteSecretKind, string>

/*
 * A long run of letters and digits with no label: a key or token when it mixes upper case, lower
 * case and digits as random text does. CamelCase words with a year switch character class far less
 * often (about 0.3 of characters against 0.6 for random text), which is what the ratio tells apart;
 * about one random 32-character token in 200 falls under it. `/` is not part of a run, so a file
 * path is never one.
 */
const RANDOM_TOKEN_PATTERN = /(?<![A-Za-z0-9_+=-])[A-Za-z0-9_+=-]{32,}(?![A-Za-z0-9_+=-])/gu
const RANDOM_TOKEN_MIN_CLASS_CHANGES = 0.4
const RANDOM_TOKEN_MIN_BITS_PER_CHARACTER = 3.5
const RANDOM_TOKEN_REPLACEMENT = '[REDACTED_TOKEN]'

function characterClass(character: string) {
  if (/[A-Z]/u.test(character)) return 'upper'
  if (/[a-z]/u.test(character)) return 'lower'
  if (/[0-9]/u.test(character)) return 'digit'
  return 'other'
}

function classChangeRatio(token: string) {
  let changes = 0
  for (let index = 1; index < token.length; index += 1) {
    if (characterClass(token[index] ?? '') !== characterClass(token[index - 1] ?? '')) changes += 1
  }
  return changes / (token.length - 1)
}

function bitsPerCharacter(token: string) {
  const counts = new Map<string, number>()
  for (const character of token) counts.set(character, (counts.get(character) ?? 0) + 1)
  let bits = 0
  for (const count of counts.values()) {
    const share = count / token.length
    bits -= share * Math.log2(share)
  }
  return bits
}

function looksRandom(token: string) {
  return (
    /[A-Z]/u.test(token) &&
    /[a-z]/u.test(token) &&
    /[0-9]/u.test(token) &&
    classChangeRatio(token) >= RANDOM_TOKEN_MIN_CLASS_CHANGES &&
    bitsPerCharacter(token) >= RANDOM_TOKEN_MIN_BITS_PER_CHARACTER
  )
}

export interface ScrubbedText {
  readonly text: string
  /** The kinds of secret removed, each once; empty when the text held none. */
  readonly removed: readonly NoteSecretKind[]
}

/** `text` with every secret it holds replaced by a marker, and what kinds were removed. */
export function scrubSecrets(text: string) {
  const labelled = redactSecrets<NoteSecretKind>(text, NOTE_SECRET_RULES)
  let foundRandomToken = false
  const scrubbed = labelled.text.replace(RANDOM_TOKEN_PATTERN, (token) => {
    if (!looksRandom(token)) return token
    foundRandomToken = true
    return RANDOM_TOKEN_REPLACEMENT
  })
  const result: ScrubbedText = {
    text: scrubbed,
    removed: foundRandomToken ? [...labelled.kinds, RANDOM_TOKEN_KIND] : labelled.kinds,
  }
  return result
}

export interface NoteContent {
  readonly text: string
  readonly details?: string
}

/** A note's text and details with their secrets removed, and every kind removed from either. */
export function scrubNoteSecrets<Content extends NoteContent>(content: Content) {
  const text = scrubSecrets(content.text)
  const details = content.details === undefined ? undefined : scrubSecrets(content.details)
  const removed = [...new Set([...text.removed, ...(details?.removed ?? [])])]
  return {
    content: {
      ...content,
      text: text.text,
      ...(details === undefined ? {} : { details: details.text }),
    },
    removed,
  }
}

/**
 * A note as it reaches the model: a page the user wrote, such as one pinned in their vault, with
 * its secrets scrubbed as a search result's are, since no save scrubbed it (#622 decision 24). The
 * agent's own notes were scrubbed when they were saved and come back as they are.
 */
export function scrubbedUserPage<Content extends NoteContent & { readonly readOnly?: true }>(
  note: Content,
) {
  return note.readOnly === true ? scrubNoteSecrets(note).content : note
}

const REDACTION_MARKER = /\[REDACTED(?:_[A-Z_]+)?\]/gu

/** Whether scrubbed text says anything besides the markers that replaced its secrets. */
function hasTextBesidesSecrets(scrubbed: string) {
  return /[\p{L}\p{N}]/u.test(scrubbed.replace(REDACTION_MARKER, ''))
}

/** "an API key and a password or other credential": the kinds removed, for the agent to relay. */
export function describeRemovedSecrets(kinds: readonly NoteSecretKind[]) {
  const labels = kinds.map((kind) => SECRET_KIND_LABELS[kind])
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1) ?? ''}`
}

/** For a save's result: what was removed before saving, by kind; undefined when nothing was. */
export function removedSecretsNotice(kinds: readonly NoteSecretKind[]) {
  if (kinds.length === 0) return undefined
  return `Removed before saving: ${describeRemovedSecrets(kinds)}. Notes never keep secrets, so a REDACTED marker stands in its place; tell the user.`
}

type NoteForSaving<Content extends NoteContent> =
  | { readonly ok: false; readonly reason: string }
  | {
      readonly ok: true
      readonly content: Content
      /** The kinds of secret removed from the text or details; empty when none were. */
      readonly removed: readonly NoteSecretKind[]
      /** For the save's result: what was removed, by kind; absent when nothing was. */
      readonly notice?: string
    }

/**
 * A note the agent asked to save, scrubbed. The scrubbed text is what is saved, and the agent is
 * told which kinds of secret were removed (never their values) so the user hears it and the saved
 * row shows the text as stored. A note whose text was nothing but secrets is not saved.
 */
export function scrubNoteForSaving<Content extends NoteContent>(content: Content) {
  const scrubbed = scrubNoteSecrets(content)
  const notice = removedSecretsNotice(scrubbed.removed)
  let result: NoteForSaving<Content> = {
    ok: true,
    content: scrubbed.content,
    removed: scrubbed.removed,
    ...(notice === undefined ? {} : { notice }),
  }
  const refusal = onlySecretsRefusal(scrubbed.content.text, scrubbed.removed)
  if (refusal !== undefined) result = { ok: false, reason: refusal }
  return result
}

/**
 * Why scrubbed text cannot be a note: it said nothing but the secrets of `kinds` that were removed
 * from it. Undefined when it says something else too.
 */
export function onlySecretsRefusal(scrubbedText: string, kinds: readonly NoteSecretKind[]) {
  if (hasTextBesidesSecrets(scrubbedText)) return undefined
  return `The note text was only ${describeRemovedSecrets(kinds)}, and notes never keep secrets.`
}
