/**
 * The Session embedding child's contract (session-embedding-entry.ts): the job
 * session-embedding-process.ts starts it with, and the messages each side sends over IPC.
 */
import { hasStringFields } from '../child-script-job.ts'

/** The file the main build emits the embedding entry to, beside the main bundle. */
export const SESSION_EMBEDDING_FILE_NAME = 'session-embedding-entry.js'

export interface SessionEmbeddingJob {
  readonly modelId: string
  readonly revision: string
  readonly dtype: string
  readonly localModelPath?: string
  readonly allowRemoteModels?: boolean
  /** The transformers.js module the child loads, the Host's own copy. */
  readonly transformersPath: string
}

/** The one request the Host sends: embed `texts`, answered with the same `id`. */
export interface SessionEmbeddingRequest {
  readonly type: 'embed'
  readonly id: number
  readonly texts: readonly string[]
}

function optionalOfType(value: object, key: string, type: 'string' | 'boolean') {
  const field: unknown = Reflect.get(value, key)
  return field === undefined || typeof field === type
}

export function isSessionEmbeddingJob(value: unknown): value is SessionEmbeddingJob {
  return (
    hasStringFields(value, ['modelId', 'revision', 'dtype', 'transformersPath']) &&
    optionalOfType(value, 'localModelPath', 'string') &&
    optionalOfType(value, 'allowRemoteModels', 'boolean')
  )
}

export function isSessionEmbeddingRequest(value: unknown): value is SessionEmbeddingRequest {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === 'embed' &&
    'id' in value &&
    typeof value.id === 'number' &&
    'texts' in value &&
    Array.isArray(value.texts) &&
    value.texts.every((text) => typeof text === 'string')
  )
}
