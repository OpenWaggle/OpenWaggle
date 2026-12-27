import { redactSensitiveText } from '@shared/utils/redact'

/*
 * GitLab's own text in a failure: glab's stderr, a REST body's `message` or `error`, a GraphQL
 * error, a mutation's `errors`, a rebase's `merge_error`. It reaches the page and the tools as the
 * failure's sentence, so it is redacted and cut here, where it enters, as the GitHub and TanStack
 * Source drivers do theirs (github-api-failure.ts, source-api-failure.ts): 400 characters, five
 * messages at most.
 */

/** The longest piece of GitLab's text a failure repeats, as GitHub's and Source's. */
const MAX_GITLAB_TEXT = 400
/** The most GraphQL errors a failure repeats. */
const MAX_GITLAB_MESSAGES = 5

/** `scheme://user:secret@`; a username alone can be a token. */
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/giu
/** A URL's query or fragment, since a signed artifact or job URL carries its credential there. */
const URL_QUERY = /\b(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/giu
/** GitLab's token prefixes (personal, OAuth, deploy, runner, trigger, CI job, feed and kin). */
const GITLAB_TOKENS =
  /\b(?:gl(?:pat|oas|dt|rt|ptt|cbt|imt|ft|soat|agent|ffct)-[A-Za-z0-9_-]{20,}|GR1348941[A-Za-z0-9_-]{20,})/gu

/** GitLab's text as one line with every credential it might carry removed, cut to 400. */
export function gitlabText(text: string) {
  const line = redactSensitiveText(
    text
      .replace(/\s+/gu, ' ')
      .trim()
      .replace(URL_USERINFO, '$1')
      .replace(URL_QUERY, '$1?[REDACTED]')
      .replace(GITLAB_TOKENS, '[REDACTED_TOKEN]'),
  )
  return line.length > MAX_GITLAB_TEXT ? `${line.slice(0, MAX_GITLAB_TEXT - 1)}…` : line
}

/** At most five of GitLab's messages, each through `gitlabText`, blank ones left out. */
export function gitlabMessages(messages: readonly string[]) {
  return messages
    .map(gitlabText)
    .filter((message) => message !== '')
    .slice(0, MAX_GITLAB_MESSAGES)
}

function sentences(value: readonly unknown[]) {
  return value.filter((entry) => typeof entry === 'string')
}

/**
 * A REST body's `message` that is not a sentence: a list of sentences, as `conflict!` sends
 * (`["Another open merge request already exists for this source branch: !5"]`), or GitLab's
 * validation errors, `{ "title": ["is too long"] }`, as "title is too long". Any other shape is no
 * sentence.
 */
export function validationText(value: unknown) {
  if (typeof value !== 'object' || value === null) return null
  const parts = Array.isArray(value)
    ? sentences(value)
    : Object.entries(value).flatMap(([field, said]: [string, unknown]) =>
        Array.isArray(said) ? sentences(said).map((entry) => `${field} ${entry}`) : [],
      )
  return parts.length === 0 ? null : gitlabText(parts.join('; '))
}
