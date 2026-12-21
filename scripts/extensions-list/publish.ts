/**
 * Publishes the list through openwaggle.ai: `PUT /api/v1/extensions` with the job's bearer
 * token, as the usage-statistics snapshot posts to its endpoint (ADR 0045).
 */
import { isMatching, P } from '@diegogbrisa/ts-match'
import type { ExtensionDirectory } from '../../src/shared/extensions-directory/contract'
import { listUrl } from './build'
import { LIST_JOB_USER_AGENT, type ListJobOptions, parseJson, REQUEST_TIMEOUT_MS } from './job'

const ERROR_PREVIEW_LENGTH = 500
const isSkipped = isMatching({ skipped: P.string })

/**
 * Stores `list` at the endpoint. A `skipped` answer means the endpoint is not configured yet,
 * which warns; any other refusal throws.
 */
export async function publishExtensionList(
  options: ListJobOptions,
  token: string,
  list: ExtensionDirectory,
) {
  const url = listUrl(options)
  const response = await options.fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': LIST_JOB_USER_AGENT,
    },
    body: JSON.stringify(list),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  const text = await response.text()
  const body = parseJson(text)
  if (isSkipped(body)) {
    options.log(`::warning::The endpoint stored nothing: ${body.skipped}.`)
    return
  }
  if (!response.ok) {
    throw new Error(
      `${new URL(url).pathname} answered ${String(response.status)}: ${text.slice(0, ERROR_PREVIEW_LENGTH)}`,
    )
  }
  options.log(`Published ${String(list.entries.length)} extensions: ${text}`)
}
