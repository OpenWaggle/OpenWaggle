/**
 * Probes a local Ollama server on its default port for the first-run checklist. Ollama answers
 * `GET /api/tags` with the models it has pulled; anything else, or no answer in time, is "not
 * running". Only the model names leave this module.
 */
import { safeDecodeUnknown, Schema } from '@shared/schema'
import type { OllamaDetection } from '@shared/types/first-run'

export const OLLAMA_DEFAULT_ORIGIN = 'http://127.0.0.1:11434'
/** An Ollama on this machine answers in milliseconds; the checklist must not wait for a missing one. */
const OLLAMA_PROBE_TIMEOUT_MS = 1_500
/** More models than anyone pulls; the rest are left out of `models.json`. */
const MAX_OLLAMA_MODELS = 64
const MAX_MODEL_NAME_LENGTH = 200

const NOT_RUNNING = { running: false, models: [] } as const satisfies OllamaDetection

/** Ollama's `/api/tags` answer: only what the checklist reads of it. */
const ollamaTagsSchema = Schema.Struct({ models: Schema.Array(Schema.Unknown) })
const ollamaModelSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(Schema.String),
  capabilities: Schema.optionalKey(Schema.Array(Schema.Unknown)),
})

/**
 * The name of a model that can chat. One Ollama says cannot (an embedding model reports only
 * `embedding`) is left out: Pi would offer it and every Run on it would fail. An Ollama too old to
 * report capabilities keeps every model.
 */
function chatModelName(entry: unknown) {
  const decoded = safeDecodeUnknown(ollamaModelSchema, entry)
  if (!decoded.success) return null
  const { capabilities } = decoded.data
  if (capabilities !== undefined && !capabilities.includes('completion')) return null
  const trimmed = (decoded.data.name ?? decoded.data.model ?? '').trim()
  return trimmed.length > 0 && trimmed.length <= MAX_MODEL_NAME_LENGTH ? trimmed : null
}

/** The chat model names of an `/api/tags` answer, without duplicates; `null` when it is not one. */
export function ollamaModelNames(body: unknown) {
  const decoded = safeDecodeUnknown(ollamaTagsSchema, body)
  if (!decoded.success) return null
  const names = new Set<string>()
  for (const entry of decoded.data.models) {
    const name = chatModelName(entry)
    if (name !== null) names.add(name)
    if (names.size >= MAX_OLLAMA_MODELS) break
  }
  return [...names]
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export async function detectOllama(fetchImpl: Fetch, timeoutMs = OLLAMA_PROBE_TIMEOUT_MS) {
  try {
    const response = await fetchImpl(`${OLLAMA_DEFAULT_ORIGIN}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return NOT_RUNNING
    const models = ollamaModelNames(await response.json())
    return models === null ? NOT_RUNNING : ({ running: true, models } satisfies OllamaDetection)
  } catch {
    // Connection refused or timed out: no Ollama here, which is the common case, not an error.
    return NOT_RUNNING
  }
}
